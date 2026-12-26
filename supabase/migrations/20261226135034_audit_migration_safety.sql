-- A0.3. Service-only batch admission, bounded canary and transactional cleanup.
create table public.billy_audit_batches (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id),
  created_by uuid not null references auth.users(id),
  month text not null check(month ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  cutoff date not null,
  paused boolean not null default false,
  bulk_enabled boolean not null default false,
  created_at timestamptz not null default now(),
  unlocked_at timestamptz, unlocked_by uuid,
  rolled_back_at timestamptz, rolled_back_by uuid,
  cleanup_receipt jsonb
);
create unique index billy_audit_active_batch on public.billy_audit_batches(organization_id,month) where rolled_back_at is null;
alter table public.billy_audit_batches enable row level security;
revoke all on public.billy_audit_batches from public,anon,authenticated;
grant select,insert,update on public.billy_audit_batches to service_role;
alter table public.billy_audit_sources add column migration_batch_id uuid references public.billy_audit_batches(id);
create index billy_audit_sources_migration_batch on public.billy_audit_sources(migration_batch_id);
grant delete on public.billy_audit_sources to service_role;

-- A late intake worker cannot recreate a deleted extraction. The locked
-- parent job also serializes insert with rollback; ordinary intake writes
-- already require this exact live job identity.
create function public.billy_audit_intake_record_guard() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
  if new.review_metadata->>'intake_submission_id' is not null then
    if new.review_metadata->>'intake_submission_id' <> new.id::text then raise exception 'INVALID_INTAKE_IDENTITY'; end if;
    perform 1 from public.billy_intake_jobs j where j.id=new.id and j.organization_id=new.organization_id
      and j.created_by=new.created_by and j.source_sha256=new.source_sha256 for key share;
    if not found then raise exception 'INTAKE_JOB_GONE'; end if;
  end if;
  return new;
end $$;
revoke all on function public.billy_audit_intake_record_guard() from public,anon,authenticated;
grant execute on function public.billy_audit_intake_record_guard() to service_role;
create trigger billy_audit_intake_record_guard before insert on public.document_records
for each row execute function public.billy_audit_intake_record_guard();

create function public.billy_audit_batch_family(p_org uuid,p_batch uuid)
returns table(id uuid,root_id uuid) language sql stable security invoker set search_path='' as $$
  with recursive family(id,root_id) as (
    select a.job_id,a.job_id from public.billy_audit_sources a
      where a.organization_id=p_org and a.migration_batch_id=p_batch and a.job_id is not null
    union
    select j.id,f.root_id from public.billy_intake_jobs j join family f
      on j.batch_id=f.id or j.nested_parent_id=f.id where j.organization_id=p_org
  ) select family.id,family.root_id from family;
$$;
revoke all on function public.billy_audit_batch_family(uuid,uuid) from public,anon,authenticated;
grant execute on function public.billy_audit_batch_family(uuid,uuid) to service_role;

create function public.billy_audit_batch_stage(
  p_org uuid,p_user uuid,p_batch uuid,p_hash text,p_mime text,p_bytes integer,p_b64 text,
  p_filename text,p_month text,p_cutoff date,p_records jsonb
) returns jsonb language plpgsql security invoker set search_path='' as $$
declare b public.billy_audit_batches%rowtype; result jsonb;
begin
  if not exists(select 1 from public.organization_memberships m where m.organization_id=p_org and m.user_id=p_user and m.role in ('owner','reviewer'))
    then return jsonb_build_object('state','forbidden'); end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('billy-audit:'||p_org::text,0));
  select * into b from public.billy_audit_batches where id=p_batch and organization_id=p_org for update;
  if not found or b.rolled_back_at is not null or b.paused or b.month<>p_month or b.cutoff is distinct from p_cutoff
    then return jsonb_build_object('state','batch_unavailable'); end if;
  -- Retry of a committed source is safe even if the canary cap was reached.
  if exists(select 1 from public.billy_audit_sources a where a.organization_id=p_org and a.source_sha256=p_hash and a.migration_batch_id=p_batch) then
    return public.billy_audit_stage_source(p_org,p_user,p_hash,p_mime,p_bytes,p_b64,p_filename,p_month,p_records);
  end if;
  if not b.bulk_enabled and (select count(*) from public.billy_audit_sources a where a.migration_batch_id=p_batch)>=3
    then return jsonb_build_object('state','canary_limit'); end if;
  if exists(select 1 from jsonb_array_elements(p_records) r where coalesce(r->>'document_date','')<=b.cutoff::text)
    then return jsonb_build_object('state','cutoff_hold'); end if;
  result:=public.billy_audit_stage_source(p_org,p_user,p_hash,p_mime,p_bytes,p_b64,p_filename,p_month,p_records);
  if result->>'state'='queued' then
    update public.billy_audit_sources set migration_batch_id=p_batch where organization_id=p_org and source_sha256=p_hash and job_id=(result->>'job_id')::uuid;
  end if;
  return result;
end $$;
revoke all on function public.billy_audit_batch_stage(uuid,uuid,uuid,text,text,integer,text,text,text,date,jsonb) from public,anon,authenticated;
grant execute on function public.billy_audit_batch_stage(uuid,uuid,uuid,text,text,integer,text,text,text,date,jsonb) to service_role;

create function public.billy_audit_batch_control(p_org uuid,p_user uuid,p_month text,p_cutoff date,p_action text,p_batch uuid default null,p_token text default null)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare b public.billy_audit_batches%rowtype; ids uuid[]; roots integer; jobs_count integer; docs_count integer;
  blockers text[]:='{}'; snapshot jsonb; token text; ready boolean; receipt jsonb;
begin
  if not exists(select 1 from public.organization_memberships m where m.organization_id=p_org and m.user_id=p_user and m.role in ('owner','reviewer'))
    then return jsonb_build_object('state','forbidden'); end if;
  if p_month is null or p_month !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' or p_cutoff is null or left(p_cutoff::text,7)<>p_month or p_action not in ('status','start','pause','resume','unlock','preview','rollback')
    then return jsonb_build_object('state','invalid'); end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('billy-audit:'||p_org::text,0));
  select * into b from public.billy_audit_batches where organization_id=p_org and month=p_month and rolled_back_at is null for update;
  if not found then
    if p_action='start' and p_batch is null then
      insert into public.billy_audit_batches(organization_id,created_by,month,cutoff) values(p_org,p_user,p_month,p_cutoff) returning * into b;
    else return jsonb_build_object('state','no_active_batch'); end if;
  end if;
  if p_action not in ('status','start') and p_batch is distinct from b.id then return jsonb_build_object('state','batch_changed'); end if;
  if p_action in ('start','resume','unlock') and b.cutoff is distinct from p_cutoff then return jsonb_build_object('state','cutoff_changed','cutoff',b.cutoff); end if;
  if p_action='pause' then update public.billy_audit_batches set paused=true where id=b.id returning * into b; end if;
  if p_action='resume' then update public.billy_audit_batches set paused=false where id=b.id returning * into b; end if;

  select coalesce(array_agg(distinct f.id order by f.id),'{}') into ids from public.billy_audit_batch_family(p_org,b.id) f;
  if p_action in ('preview','rollback','unlock') then
    -- Lock jobs before their records. FK checks and the intake insert guard
    -- prevent new descendants or late extractions from crossing cleanup.
    perform 1 from public.billy_intake_jobs j where j.id=any(ids) order by j.id for update;
    if ids is distinct from (select coalesce(array_agg(distinct f.id order by f.id),'{}') from public.billy_audit_batch_family(p_org,b.id) f)
      then return jsonb_build_object('state','family_changed'); end if;
    perform 1 from public.document_records r where r.id=any(ids) order by r.id for update;
  end if;
  select count(*) into roots from public.billy_audit_sources a where a.migration_batch_id=b.id;
  select count(*) into jobs_count from public.billy_intake_jobs where id=any(ids);
  select count(*) into docs_count from public.document_records where id=any(ids);
  ready:=roots=3 and not exists(select 1 from public.billy_audit_sources a where a.migration_batch_id=b.id and a.job_id is null)
    and not exists(select 1 from public.billy_intake_jobs j where j.id=any(ids) and j.status not in ('ready','done','split'))
    and not exists(select 1 from public.billy_intake_jobs j left join public.document_records r on r.id=j.id where j.id=any(ids) and j.status in ('ready','done') and
      (r.id is null or r.organization_id<>p_org or r.created_by<>j.created_by or r.source_sha256 is distinct from j.source_sha256 or
       r.review_metadata->>'intake_submission_id' is distinct from j.id::text or r.state not in ('approved','extracted')))
    and not exists(select 1 from public.billy_audit_sources a where a.migration_batch_id=b.id and
      cardinality(a.source_ids)<>(select count(*) from public.billy_audit_batch_family(p_org,b.id) f join public.document_records r on r.id=f.id where f.root_id=a.job_id));
  if p_action='unlock' then
    if not ready or b.paused then return jsonb_build_object('state','canary_not_ready'); end if;
    update public.billy_audit_batches set bulk_enabled=true,unlocked_at=now(),unlocked_by=p_user where id=b.id returning * into b;
  end if;
  if p_action in ('preview','rollback') then
    if not b.paused then blockers:=array_append(blockers,'pause_admission_first'); end if;
    if exists(select 1 from public.billy_audit_sources a where a.migration_batch_id=b.id and (a.job_id is null or a.organization_id<>p_org))
      then blockers:=array_append(blockers,'missing_or_foreign_root'); end if;
    if exists(select 1 from public.billy_intake_jobs j where j.id=any(ids) and (j.status='running' or j.lease_token is not null or j.status='done'))
      then blockers:=array_append(blockers,'running_or_archived_job'); end if;
    if exists(select 1 from public.billy_intake_jobs j where j.id=any(ids) and (j.organization_id<>p_org or
      (j.batch_id is not null and not j.batch_id=any(ids)) or (j.nested_parent_id is not null and not j.nested_parent_id=any(ids))))
      or exists(select 1 from public.billy_intake_jobs j where not j.id=any(ids) and (j.batch_id=any(ids) or j.nested_parent_id=any(ids)))
      then blockers:=array_append(blockers,'external_intake_family'); end if;
    if exists(select 1 from public.document_records r join public.billy_intake_jobs j on j.id=r.id where r.id=any(ids) and
      (r.organization_id<>p_org or r.created_by<>j.created_by or r.source_sha256 is distinct from j.source_sha256 or
       r.review_metadata->>'intake_submission_id' is distinct from r.id::text or r.state<>'extracted' or r.approved_at is not null or
       r.approved_by is not null or r.reviewed_data is not null or r.original_storage_key is not null or
       (r.parent_document_id is not null and not r.parent_document_id=any(ids))))
      then blockers:=array_append(blockers,'approved_archived_or_unproven_record'); end if;
    if exists(select 1 from public.document_records r where r.parent_document_id=any(ids) and not r.id=any(ids))
      or exists(select 1 from public.billy_background_jobs j where j.parent_id=any(ids) or j.id=any(ids))
      or exists(select 1 from public.billy_financial_links l where l.expense_document_id=any(ids) or l.payment_document_id=any(ids))
      or exists(select 1 from public.billy_financial_allocations l where l.expense_document_id=any(ids))
      or exists(select 1 from public.billy_financial_review_events l where l.document_id=any(ids))
      or exists(select 1 from public.billy_invoice_request_events l where l.document_id=any(ids))
      or exists(select 1 from public.billy_intelligence_examples l where l.source_record_id=any(ids))
      then blockers:=array_append(blockers,'external_or_financial_dependency'); end if;
    snapshot:=jsonb_build_object('batch',b.id,'sources',roots,'jobs',
      (select coalesce(jsonb_agg(jsonb_build_array(j.id,j.status,j.updated_at) order by j.id),'[]') from public.billy_intake_jobs j where j.id=any(ids)),
      'records',(select coalesce(jsonb_agg(jsonb_build_array(r.id,r.state,r.source_sha256) order by r.id),'[]') from public.document_records r where r.id=any(ids)),
      'blockers',blockers);
    token:=encode(sha256(convert_to(snapshot::text,'UTF8')),'hex');
    if p_action='rollback' then
      if cardinality(blockers)>0 or p_token is distinct from token then return jsonb_build_object('state','cleanup_blocked','blockers',blockers,'preview_token',token); end if;
      -- Preserve a complete source provenance receipt even after freeing the
      -- admission ledger. A new explicit batch is needed to retry.
      receipt:=jsonb_build_object('snapshot',snapshot,'sources',(select coalesce(jsonb_agg(to_jsonb(a) order by a.source_sha256),'[]') from public.billy_audit_sources a where a.migration_batch_id=b.id));
      -- Delete only leaves first (parent FK is RESTRICT). Any unexpected FK
      -- aborts the transaction; no partial cleanup can commit.
      while exists(select 1 from public.document_records where id=any(ids)) loop
        delete from public.document_records r where r.id=any(ids) and not exists(select 1 from public.document_records c where c.parent_document_id=r.id);
        if not found then raise exception 'CLEANUP_RECORD_CYCLE'; end if;
      end loop;
      delete from public.billy_audit_sources where migration_batch_id=b.id and organization_id=p_org;
      -- Self-reference FKs are checked at statement end.
      delete from public.billy_intake_jobs where id=any(ids) and organization_id=p_org;
      update public.billy_audit_batches set rolled_back_at=now(),rolled_back_by=p_user,cleanup_receipt=receipt where id=b.id;
      return jsonb_build_object('state','rolled_back','batch_id',b.id,'sources',roots,'jobs',jobs_count,'records',docs_count);
    end if;
  end if;
  return jsonb_build_object('state','active','batch_id',b.id,'cutoff',b.cutoff,'paused',b.paused,'bulk_enabled',b.bulk_enabled,
    'sources',roots,'jobs',jobs_count,'records',docs_count,'canary_ready',ready,'blockers',blockers,'preview_token',token,
    'expected_records',(select coalesce(sum(cardinality(a.source_ids)),0) from public.billy_audit_sources a where a.migration_batch_id=b.id),
    'job_statuses',(select coalesce(jsonb_object_agg(status,n),'{}') from (select status,count(*) n from public.billy_intake_jobs where id=any(ids) group by status) q),
    'recorded_extraction_tokens',(select coalesce(sum(case when r.token_usage->>'total_tokens' ~ '^[0-9]{1,12}$' then (r.token_usage->>'total_tokens')::bigint else 0 end),0)
       from public.document_records r where r.id=any(ids)));
end $$;
revoke all on function public.billy_audit_batch_control(uuid,uuid,text,date,text,uuid,text) from public,anon,authenticated;
grant execute on function public.billy_audit_batch_control(uuid,uuid,text,date,text,uuid,text) to service_role;
