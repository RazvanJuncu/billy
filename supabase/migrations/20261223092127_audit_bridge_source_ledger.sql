-- A0.2: preserve the JetRead snapshot independently of native OCR and approval.
-- Only the service-role edge handler may stage this evidence. No historical updates.
create table public.billy_audit_sources (
  organization_id uuid not null references public.organizations(id),
  source_sha256 text not null check(source_sha256 ~ '^[0-9a-f]{64}$'),
  job_id uuid references public.billy_intake_jobs(id) on delete set null,
  created_by uuid not null references auth.users(id),
  source_ids text[] not null check(cardinality(source_ids) between 1 and 10),
  source_mime text not null check(source_mime in ('application/pdf','image/jpeg','image/png','image/webp')),
  source_bytes integer not null check(source_bytes between 1 and 10485760),
  month text not null check(month ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  records jsonb not null check(jsonb_typeof(records)='array' and jsonb_array_length(records) between 1 and 10),
  created_at timestamptz not null default now(),
  primary key(organization_id,source_sha256),
  unique(job_id)
);
alter table public.billy_audit_sources enable row level security;
revoke all on public.billy_audit_sources from public,anon,authenticated;
grant select,insert,update on public.billy_audit_sources to service_role;

-- Serialize root intake inserts with audit admission. Ordinary root uploads
-- remain unchanged unless they collide with a previously staged audit source.
create function public.billy_audit_root_guard() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
  if new.batch_id is null and new.nested_parent_id is null then
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('billy-audit:'||new.organization_id::text,0));
    if exists(select 1 from public.billy_audit_sources a where a.organization_id=new.organization_id
      and a.source_sha256=new.source_sha256 and a.job_id is distinct from new.id) then
      raise exception 'AUDIT_SOURCE_ALREADY_STAGED';
    end if;
  end if;
  return new;
end;
$$;
revoke all on function public.billy_audit_root_guard() from public,anon,authenticated;
grant execute on function public.billy_audit_root_guard() to service_role;
create trigger billy_audit_root_guard before insert on public.billy_intake_jobs
for each row execute function public.billy_audit_root_guard();

create function public.billy_audit_stage_source(
  p_org uuid,p_user uuid,p_hash text,p_mime text,p_bytes integer,p_b64 text,
  p_filename text,p_month text,p_records jsonb
) returns jsonb language plpgsql security invoker set search_path='' as $$
declare ids text[]; existing public.billy_audit_sources%rowtype; new_id uuid;
begin
  if not exists(select 1 from public.organization_memberships m where m.organization_id=p_org
    and m.user_id=p_user and m.role in ('owner','reviewer')) then return jsonb_build_object('state','forbidden'); end if;
  if p_hash is null or p_hash !~ '^[0-9a-f]{64}$' or p_mime is null or p_mime not in ('application/pdf','image/jpeg','image/png','image/webp')
     or p_bytes is null or p_bytes not between 1 and 10485760 or p_b64 is null or length(p_b64)>13981016
     or p_month is null or p_month !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' or jsonb_typeof(p_records) is distinct from 'array'
     or jsonb_array_length(p_records) not between 1 and 10 then return jsonb_build_object('state','invalid'); end if;
  select array_agg(r->>'id' order by r->>'id') into ids from jsonb_array_elements(p_records) r;
  if (select count(distinct x) from unnest(ids) x)<>cardinality(ids)
     or exists(select 1 from unnest(ids) x where x !~ '^[A-Za-z0-9_-]{1,128}$')
     or exists(select 1 from jsonb_array_elements(p_records) r where r->>'status' is distinct from 'reviewed'
       or left(coalesce(r->>'document_date',''),7)<>p_month
       or r->>'attached_to' is not null or r->>'duplicate_of' is not null or r->>'duplicate_state'='confirmed'
       or r->>'record_kind' is null or r->>'record_kind' not in ('line_item','payment')) then return jsonb_build_object('state','invalid'); end if;
  if octet_length(decode(p_b64,'base64'))<>p_bytes or encode(sha256(decode(p_b64,'base64')),'hex')<>p_hash
    then return jsonb_build_object('state','invalid'); end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('billy-audit:'||p_org::text,0));
  select * into existing from public.billy_audit_sources where organization_id=p_org and source_sha256=p_hash;
  if found then
    if existing.source_ids=ids and existing.job_id is not null then
      return jsonb_build_object('state','already_staged','job_id',existing.job_id);
    end if;
    return jsonb_build_object('state','identity_conflict');
  end if;
  if exists(select 1 from public.billy_audit_sources where organization_id=p_org and source_ids && ids) then
    return jsonb_build_object('state','identity_conflict');
  end if;
  if exists(select 1 from public.billy_intake_jobs where organization_id=p_org and source_sha256=p_hash)
     or exists(select 1 from public.document_records where organization_id=p_org and source_sha256=p_hash)
     or exists(select 1 from public.billy_background_jobs where organization_id=p_org and source_sha256=p_hash) then
    return jsonb_build_object('state','existing_source');
  end if;
  insert into public.billy_intake_jobs(organization_id,created_by,filename,source_mime,source_sha256,source_bytes,source_b64)
    values(p_org,p_user,p_filename,p_mime,p_hash,p_bytes,p_b64) returning id into new_id;
  insert into public.billy_audit_sources(organization_id,source_sha256,job_id,created_by,source_ids,source_mime,source_bytes,month,records)
    values(p_org,p_hash,new_id,p_user,ids,p_mime,p_bytes,p_month,p_records);
  return jsonb_build_object('state','queued','job_id',new_id);
end;
$$;
revoke all on function public.billy_audit_stage_source(uuid,uuid,text,text,integer,text,text,text,jsonb) from public,anon,authenticated;
grant execute on function public.billy_audit_stage_source(uuid,uuid,text,text,integer,text,text,text,jsonb) to service_role;
