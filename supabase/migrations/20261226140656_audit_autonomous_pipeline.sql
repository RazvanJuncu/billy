-- A0.4: resumable, service-only admission controller. No legacy records changed.
create table public.billy_audit_pipelines (
  batch_id uuid primary key references public.billy_audit_batches(id),
  organization_id uuid not null references public.organizations(id),
  manifest jsonb not null check(jsonb_typeof(manifest)='object'),
  manifest_sha256 text not null,
  created_at timestamptz not null default now(),
  token_limit integer not null default 500000 check(token_limit between 100000 and 2000000),
  verification_limit integer not null default 30 check(verification_limit between 0 and 100)
);
create table public.billy_audit_work_items (
  batch_id uuid not null references public.billy_audit_pipelines(batch_id),
  organization_id uuid not null references public.organizations(id),
  source_sha256 text not null check(source_sha256 ~ '^[0-9a-f]{64}$'),
  source_id text not null check(source_id ~ '^[A-Za-z0-9_-]{1,128}$'),
  source_bytes integer not null check(source_bytes between 1 and 10485760),
  source_mime text not null check(source_mime in ('image/jpeg','image/png','image/webp','application/pdf')),
  priority integer not null,
  state text not null default 'pending' check(state in ('pending','leased','staged','held','failed')),
  attempts integer not null default 0 check(attempts between 0 and 3),
  retry_generation integer not null default 0 check(retry_generation between 0 and 1),
  lease_id uuid, lease_until timestamptz, retry_after timestamptz not null default now(),
  last_reason text, job_id uuid references public.billy_intake_jobs(id) on delete set null,
  updated_at timestamptz not null default now(),
  primary key(batch_id,source_sha256)
);
create index billy_audit_work_next on public.billy_audit_work_items(batch_id,state,priority);
create table public.billy_audit_verifications (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id),
  batch_id uuid not null references public.billy_audit_pipelines(batch_id),
  record_id uuid not null, source_id text not null,
  evidence_key text not null check(evidence_key ~ '^[a-f0-9]{64}$'),
  state text not null check(state in ('running','complete','failed')),
  targets jsonb not null, result jsonb, created_at timestamptz not null default now(),
  completed_at timestamptz, unique(batch_id,record_id,evidence_key)
);
alter table public.billy_audit_pipelines enable row level security;
alter table public.billy_audit_work_items enable row level security;
alter table public.billy_audit_verifications enable row level security;
revoke all on public.billy_audit_pipelines,public.billy_audit_work_items,public.billy_audit_verifications from public,anon,authenticated;
grant select,insert,update on public.billy_audit_pipelines,public.billy_audit_work_items,public.billy_audit_verifications to service_role;
-- Do not allow old browser staging to bypass a configured pipeline.
-- The old RPC is service-only; the current edge endpoint requires a pipeline lease.
create or replace function public.billy_audit_batch_stage(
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
  if exists(select 1 from public.billy_audit_pipelines where batch_id=p_batch) then return jsonb_build_object('state','pipeline_lease_required');end if;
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


create function public.billy_audit_pipeline(p_org uuid,p_user uuid,p_batch uuid,p_action text,
  p_manifest jsonb default null,p_groups jsonb default null,p_hash text default null,
  p_lease uuid default null,p_reason text default null,p_budget integer default null)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare b public.billy_audit_batches%rowtype; p public.billy_audit_pipelines%rowtype;
 w public.billy_audit_work_items%rowtype; g jsonb; s jsonb; n int; roots int; busy int; broken int; tokens bigint;
begin
 if not exists(select 1 from public.organization_memberships m where m.organization_id=p_org and m.user_id=p_user and m.role in ('owner','reviewer'))
 then return jsonb_build_object('state','forbidden');end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('billy-audit:'||p_org::text,0));
 select * into b from public.billy_audit_batches where id=p_batch and organization_id=p_org and rolled_back_at is null for update;
 if not found then return jsonb_build_object('state','batch_unavailable');end if;
 select * into p from public.billy_audit_pipelines where batch_id=b.id and organization_id=p_org for update;
 if p_action='configure' then
   if found then
     if p.manifest is distinct from p_manifest then return jsonb_build_object('state','manifest_changed');end if;
   else
     if b.paused or jsonb_typeof(p_manifest) is distinct from 'object' or p_manifest->>'month' is distinct from b.month
       or jsonb_typeof(p_groups) is distinct from 'array' or jsonb_array_length(p_groups) not between 1 and 500
       or p_budget is null or p_budget not between 100000 and 2000000 then return jsonb_build_object('state','invalid_plan');end if;
     insert into public.billy_audit_pipelines(batch_id,organization_id,manifest,manifest_sha256,token_limit)
       values(b.id,p_org,p_manifest,encode(sha256(convert_to(p_manifest::text,'UTF8')),'hex'),p_budget) returning * into p;
     n:=0;
     for g in select value from jsonb_array_elements(p_groups) loop
       select value into s from jsonb_array_elements(p_manifest->'records')
       where value->'source'->>'sha256'=g->>'sha256' and value->'record'->>'id'=g->>'source_id'
         and value->'source'->>'state'='retrieved';
       if not found or s->'source'->>'mime' is distinct from g->>'mime' or s->'source'->>'bytes' is distinct from g->>'bytes'
       then raise exception 'INVALID_PIPELINE_SOURCE';end if;
       n:=n+1;
       insert into public.billy_audit_work_items(batch_id,organization_id,source_sha256,source_id,source_bytes,source_mime,priority)
         values(b.id,p_org,g->>'sha256',g->>'source_id',(g->>'bytes')::integer,g->>'mime',n);
     end loop;
   end if;
 elsif not found then return jsonb_build_object('state','not_configured');end if;
 if p_action in ('claim','fail','hold','retry_failed','budget') and b.paused and p_action not in ('fail','hold','budget','retry_failed')
 then return jsonb_build_object('state','paused');end if;
 if p_action='budget' then
   if p_budget is null or p_budget<=p.token_limit or p_budget>2000000 then return jsonb_build_object('state','invalid_budget');end if;
   update public.billy_audit_pipelines set token_limit=p_budget where batch_id=b.id returning * into p;
 end if;
 if p_action in ('fail','hold') then
   if p_reason is null or p_reason not in ('network','source_unavailable','integrity','receipt_unknown','identity_hold','source_changed','auth','invalid_response','canary_limit','batch_unavailable')
    then return jsonb_build_object('state','invalid_reason');end if;
   update public.billy_audit_work_items set state=case when p_action='hold' then 'held' when attempts>=3 then 'failed' else 'pending' end,
     last_reason=p_reason,lease_id=null,lease_until=null,retry_after=now()+make_interval(secs=>least(30,3*attempts)),updated_at=now()
     where batch_id=b.id and source_sha256=p_hash and state='leased' and lease_id=p_lease;
   if not found then return jsonb_build_object('state','lease_changed');end if;
 elsif p_action='retry_failed' then
   update public.billy_audit_work_items set state='pending',attempts=0,retry_generation=1,retry_after=now(),updated_at=now()
      where batch_id=b.id and state='failed' and retry_generation=0;
 elsif p_action='claim' then
   -- Lost HTTP responses and page reloads converge on the durable source receipt.
   update public.billy_audit_work_items i set state='staged',job_id=a.job_id,lease_id=null,lease_until=null,last_reason=null,updated_at=now()
     from public.billy_audit_sources a where i.batch_id=b.id and a.migration_batch_id=b.id and a.organization_id=p_org
       and a.source_sha256=i.source_sha256 and a.job_id is not null and i.state<>'staged';
   update public.billy_audit_work_items set state=case when attempts>=3 then 'failed' else 'pending' end,
      last_reason='receipt_unknown',lease_id=null,lease_until=null,retry_after=now(),updated_at=now()
     where batch_id=b.id and state='leased' and lease_until<=now();
   if exists(select 1 from public.billy_audit_work_items where batch_id=b.id and state='leased')
     then return jsonb_build_object('state','transfer_busy');end if;
   select count(*) into roots from public.billy_audit_sources where migration_batch_id=b.id;
   if not b.bulk_enabled and roots>=3 then return jsonb_build_object('state','canary_limit');end if;
   select count(distinct f.root_id) into busy from public.billy_audit_batch_family(p_org,b.id) f join public.billy_intake_jobs j on j.id=f.id
     where j.status in ('queued','running');
   select count(distinct f.root_id) into broken from public.billy_audit_batch_family(p_org,b.id) f join public.billy_intake_jobs j on j.id=f.id
     where j.status in ('failed','needs_type');
   select coalesce(sum(case when r.token_usage->>'total_tokens' ~ '^[0-9]{1,12}$' then (r.token_usage->>'total_tokens')::bigint else 0 end),0)
     into tokens from public.document_records r where r.id in(select id from public.billy_audit_batch_family(p_org,b.id));
   if tokens>=p.token_limit or broken>=3 or (select count(*) from public.billy_audit_work_items where batch_id=b.id and state='failed')>=3 then
     update public.billy_audit_batches set paused=true where id=b.id;
     return jsonb_build_object('state','circuit_breaker','reason',case when tokens>=p.token_limit then 'recorded_token_limit' when broken>=3 then 'three_processing_families_need_attention' else 'three_transfer_failures' end);
   end if;
   if busy>=5 then return jsonb_build_object('state','backpressure','active_families',busy);end if;
   select * into w from public.billy_audit_work_items where batch_id=b.id and state='pending' and retry_after<=now() order by priority limit 1 for update;
   if not found then
     return jsonb_build_object('state',case when exists(select 1 from public.billy_audit_work_items where batch_id=b.id and state='pending') then 'retry_wait' else 'complete' end);
   end if;
   update public.billy_audit_work_items set state='leased',attempts=attempts+1,lease_id=gen_random_uuid(),lease_until=now()+interval '4 minutes',updated_at=now()
     where batch_id=b.id and source_sha256=w.source_sha256 returning * into w;
   return jsonb_build_object('state','claimed','work',to_jsonb(w));
 elsif p_action not in ('configure','status','budget') then return jsonb_build_object('state','invalid_action');end if;
 return jsonb_build_object('state','configured','batch_id',b.id,'manifest_sha256',p.manifest_sha256,'token_limit',p.token_limit,
   'counts',(select coalesce(jsonb_object_agg(q.state,q.n),'{}') from (select state,count(*) n from public.billy_audit_work_items where batch_id=b.id group by state) q),
   'items',(select coalesce(jsonb_agg(to_jsonb(wi) order by wi.priority),'[]') from public.billy_audit_work_items wi where wi.batch_id=b.id));
end $$;
revoke all on function public.billy_audit_pipeline(uuid,uuid,uuid,text,jsonb,jsonb,text,uuid,text,integer) from public,anon,authenticated;
grant execute on function public.billy_audit_pipeline(uuid,uuid,uuid,text,jsonb,jsonb,text,uuid,text,integer) to service_role;

create function public.billy_audit_pipeline_stage(p_org uuid,p_user uuid,p_batch uuid,p_hash text,p_lease uuid,
 p_mime text,p_bytes integer,p_b64 text,p_filename text)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare b public.billy_audit_batches%rowtype; p public.billy_audit_pipelines%rowtype; w public.billy_audit_work_items%rowtype;
 refs jsonb; result jsonb;
begin
 if not exists(select 1 from public.organization_memberships m where m.organization_id=p_org and m.user_id=p_user and m.role in ('owner','reviewer'))
 then return jsonb_build_object('state','forbidden');end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('billy-audit:'||p_org::text,0));
 select * into b from public.billy_audit_batches where id=p_batch and organization_id=p_org and rolled_back_at is null for update;
 if not found or b.paused then return jsonb_build_object('state','batch_unavailable');end if;
 select * into p from public.billy_audit_pipelines where batch_id=b.id and organization_id=p_org;
 if not found then return jsonb_build_object('state','batch_unavailable');end if;
 select * into w from public.billy_audit_work_items where batch_id=b.id and source_sha256=p_hash for update;
 if not found then return jsonb_build_object('state','unknown_source');end if;
 if w.state='staged' and w.job_id is not null then return jsonb_build_object('state','already_staged','job_id',w.job_id);end if;
 if w.state<>'leased' or w.lease_id is distinct from p_lease or w.lease_until<=now() then return jsonb_build_object('state','lease_changed');end if;
 if w.source_mime is distinct from p_mime or w.source_bytes is distinct from p_bytes then return jsonb_build_object('state','invalid');end if;
 if not b.bulk_enabled and (select count(*) from public.billy_audit_sources where migration_batch_id=b.id)>=3
 then return jsonb_build_object('state','canary_limit');end if;
 select jsonb_agg(value->'record') into refs from jsonb_array_elements(p.manifest->'records') where value->'source'->>'sha256'=p_hash;
 if refs is null or exists(select 1 from jsonb_array_elements(refs) r where coalesce(r->>'document_date','')<=b.cutoff::text)
 then return jsonb_build_object('state','cutoff_hold');end if;
 result:=public.billy_audit_stage_source(p_org,p_user,p_hash,p_mime,p_bytes,p_b64,p_filename,b.month,refs);
 if result->>'state'='queued' then
   update public.billy_audit_sources set migration_batch_id=b.id where organization_id=p_org and source_sha256=p_hash and job_id=(result->>'job_id')::uuid;
 elsif result->>'state'='already_staged' and not exists(select 1 from public.billy_audit_sources where organization_id=p_org and source_sha256=p_hash and migration_batch_id=b.id) then
   return jsonb_build_object('state','identity_conflict');
 end if;
 if result->>'state' in ('queued','already_staged') then
   update public.billy_audit_work_items set state='staged',job_id=(result->>'job_id')::uuid,lease_id=null,lease_until=null,last_reason=null,updated_at=now()
     where batch_id=b.id and source_sha256=p_hash;
 end if;
 return result;
end $$;
revoke all on function public.billy_audit_pipeline_stage(uuid,uuid,uuid,text,uuid,text,integer,text,text) from public,anon,authenticated;
grant execute on function public.billy_audit_pipeline_stage(uuid,uuid,uuid,text,uuid,text,integer,text,text) to service_role;

-- Reserve one bounded independent reading per evidence revision. A crash
-- leaves a visible running attempt, never an automatic repeated paid call.
create function public.billy_audit_verify_reserve(p_org uuid,p_user uuid,p_batch uuid,p_record uuid,p_source text,p_evidence text,p_targets jsonb)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare v public.billy_audit_verifications%rowtype; lim integer;
begin
 if not exists(select 1 from public.organization_memberships m where m.organization_id=p_org and m.user_id=p_user and m.role in ('owner','reviewer'))
 then return jsonb_build_object('state','forbidden');end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('billy-audit:'||p_org::text,0));
 select p.verification_limit into lim from public.billy_audit_pipelines p join public.billy_audit_batches b on p.batch_id=b.id
   where p.batch_id=p_batch and p.organization_id=p_org and b.rolled_back_at is null and not b.paused;
 if not found then return jsonb_build_object('state','batch_unavailable');end if;
 if not exists(select 1 from public.document_records r join public.billy_intake_jobs j on j.id=r.id
   where r.id=p_record and r.organization_id=p_org and r.review_metadata->>'intake_submission_id'=r.id::text
    and j.organization_id=p_org and j.id in(select id from public.billy_audit_batch_family(p_org,p_batch)) and j.status in ('ready','done'))
 then return jsonb_build_object('state','record_unavailable');end if;
 select * into v from public.billy_audit_verifications where batch_id=p_batch and record_id=p_record and evidence_key=p_evidence;
 if found then return jsonb_build_object('state',v.state,'id',v.id,'result',v.result);end if;
 if (select count(*) from public.billy_audit_verifications where batch_id=p_batch)>=lim then return jsonb_build_object('state','verification_limit');end if;
 if exists(select 1 from public.billy_audit_verifications where batch_id=p_batch and state='running' and created_at>now()-interval '2 minutes')
 then return jsonb_build_object('state','verification_busy');end if;
 insert into public.billy_audit_verifications(organization_id,batch_id,record_id,source_id,evidence_key,state,targets)
  values(p_org,p_batch,p_record,p_source,p_evidence,'running',p_targets) returning * into v;
 return jsonb_build_object('state','reserved','id',v.id);
end $$;
revoke all on function public.billy_audit_verify_reserve(uuid,uuid,uuid,uuid,text,text,jsonb) from public,anon,authenticated;
grant execute on function public.billy_audit_verify_reserve(uuid,uuid,uuid,uuid,text,text,jsonb) to service_role;
