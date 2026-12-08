-- DRAFT ONLY: generate and validate a migration in a development database before deployment.
-- This file is intentionally outside supabase/migrations.
-- Root uploads are durable independently of document_records and attachment jobs.
create table public.billy_intake_jobs (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id),
  created_by uuid not null references auth.users(id),
  filename text not null check(length(filename) between 1 and 180),
  source_mime text not null check(source_mime in ('application/pdf','image/jpeg','image/png','image/webp')),
  source_sha256 text not null check(source_sha256 ~ '^[0-9a-f]{64}$'),
  source_bytes integer not null check(source_bytes between 1 and 10485760),
  source_b64 text check(length(source_b64)<=13981016),
  status text not null default 'queued' check(status in ('queued','running','ready','needs_type','failed','done','split')),
  attention_reason text,
  attention_kind text check(attention_kind in ('layout','classification')),
  profile_override text,
  category_override text,
  classified_by uuid references auth.users(id),
  batch_id uuid references public.billy_intake_jobs(id),
  nested_parent_id uuid references public.billy_intake_jobs(id),
  nested_slot integer check(nested_slot between 1 and 3),
  nested_boxes jsonb,
  unique(nested_parent_id,nested_slot),
  check((nested_parent_id is null)=(nested_slot is null)),
  page_from integer,
  page_to integer,
  unique(batch_id,page_from),
  check((batch_id is null and page_from is null and page_to is null) or (batch_id is not null and page_from between 1 and 30 and page_to between page_from and 30)),
  classification jsonb,
  attempts integer not null default 0 check(attempts between 0 and 3),
  run_after timestamptz not null default now(),
  lease_until timestamptz,
  lease_token uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check(status='done' or source_b64 is not null)
);
alter table public.billy_intake_jobs enable row level security;
revoke all on public.billy_intake_jobs from public, anon, authenticated;
grant select,insert,update,delete on public.billy_intake_jobs to service_role;
create index billy_intake_jobs_org_idx on public.billy_intake_jobs(organization_id,created_at,id);
create index billy_intake_jobs_due_idx on public.billy_intake_jobs(run_after,lease_until)
  where status in ('queued','running');
-- Root worker claims one job at a time; existing attachment scheduler is independent.
create function public.billy_claim_intake() returns setof public.billy_intake_jobs
language plpgsql security invoker set search_path='' as $$
begin
  if not pg_catalog.pg_try_advisory_xact_lock(684221,1) then return; end if;
  update public.billy_intake_jobs j set status='failed',lease_token=null,lease_until=null,
    attention_reason='Automatic processing timed out. HQ must inspect.',updated_at=now()
    where j.status='running' and j.lease_until<=now() and j.attempts>=3;
  if exists(select 1 from public.billy_intake_jobs where status='running' and lease_until>now()) then return; end if;
  return query with picked as (
    select j.id from public.billy_intake_jobs j where j.attempts<3 and
      (j.nested_parent_id is null or exists(select 1 from public.billy_intake_jobs p where p.id=j.nested_parent_id and p.status='done' and p.organization_id=j.organization_id and p.created_by=j.created_by)) and
      ((j.status='queued' and j.run_after<=now()) or (j.status='running' and j.lease_until<=now()))
    order by j.created_at,j.id limit 1 for update of j skip locked
  ) update public.billy_intake_jobs j set status='running',attempts=j.attempts+1,
    lease_until=now()+interval '10 minutes',lease_token=gen_random_uuid(),updated_at=now()
    from picked where j.id=picked.id returning j.*;
end;
$$;
revoke all on function public.billy_claim_intake() from public,anon,authenticated;
grant execute on function public.billy_claim_intake() to service_role;
-- Do not clear staged source until the original has been linked to the approved record.
-- Scheduler reuses the already-provisioned worker credentials, not browser tokens.
select cron.schedule('billy-background-intake','30 seconds',$job$
 select net.http_post(
   url := (select decrypted_secret from vault.decrypted_secrets where name='billy_background_project_url') || '/functions/v1/billy-vision/api/vision/intake-run',
   headers := jsonb_build_object('Content-Type','application/json',
     'Authorization','Bearer '||(select decrypted_secret from vault.decrypted_secrets where name='billy_background_anon'),
     'apikey',(select decrypted_secret from vault.decrypted_secrets where name='billy_background_anon'),
     'X-Billy-Worker',(select decrypted_secret from vault.decrypted_secrets where name='billy_background_worker')),
   body := '{}'::jsonb, timeout_milliseconds := 145000
 ) where exists(select 1 from public.billy_intake_jobs j where
   ((j.status='queued' and j.run_after<=now() and j.attempts<3) or
   (j.status='running' and j.lease_until<=now())) and (j.nested_parent_id is null or exists(select 1 from public.billy_intake_jobs p where p.id=j.nested_parent_id and p.status='done' and p.organization_id=j.organization_id and p.created_by=j.created_by)))
 and not exists(select 1 from public.billy_intake_jobs j where j.status='running' and j.lease_until>now())
 and (select count(*) from vault.decrypted_secrets where name in
   ('billy_background_project_url','billy_background_anon','billy_background_worker'))=3
 and exists(select 1 from public.billy_background_worker_auth);
$job$);

-- Only the worker can create a server-generated PDF partition. The original
-- is retained in the split parent; all page groups are inserted atomically.
create function public.billy_split_intake_pdf(p_job uuid,p_lease uuid,p_count integer,p_children jsonb)
returns boolean language plpgsql security invoker set search_path='' as $$
declare parent public.billy_intake_jobs%rowtype;
  child jsonb; first_page integer; last_page integer; expected integer:=1; total bigint:=0;
begin
  select * into parent from public.billy_intake_jobs
    where id=p_job and status='running' and lease_token=p_lease and source_mime='application/pdf' and batch_id is null
    for update;
  if not found then return false; end if;
  if p_count not between 2 and 30 or jsonb_typeof(p_children)<>'array' or jsonb_array_length(p_children) not between 2 and 30
    then raise exception 'Invalid PDF batch'; end if;
  for child in select value from jsonb_array_elements(p_children) loop
    first_page:=(child->>'page_from')::integer; last_page:=(child->>'page_to')::integer;
    if first_page is null or last_page is null or first_page<>expected or last_page<first_page or last_page>p_count
      then raise exception 'Invalid PDF partition'; end if;
    total:=total+(child->>'source_bytes')::integer;
    if total>20971520 then raise exception 'PDF batch too large'; end if;
    insert into public.billy_intake_jobs(organization_id,created_by,filename,source_mime,source_sha256,source_bytes,source_b64,batch_id,page_from,page_to)
      values(parent.organization_id,parent.created_by,child->>'filename','application/pdf',child->>'source_sha256',
      (child->>'source_bytes')::integer,child->>'source_b64',parent.id,first_page,last_page);
    expected:=last_page+1;
  end loop;
  if expected<>p_count+1 then raise exception 'Incomplete PDF partition'; end if;
  update public.billy_intake_jobs set status='split',lease_token=null,lease_until=null,updated_at=now()
    where id=parent.id;
  return true;
end;
$$;
revoke all on function public.billy_split_intake_pdf(uuid,uuid,integer,jsonb) from public,anon,authenticated;
grant execute on function public.billy_split_intake_pdf(uuid,uuid,integer,jsonb) to service_role;

-- Stage the nested layout before extracting the primary. A crash cannot
-- leave an approved parent without its already-staged child source files.
create function public.billy_stage_intake_nested(p_job uuid,p_lease uuid,p_profile text,p_category text,p_boxes jsonb,p_children jsonb)
returns boolean language plpgsql security invoker set search_path='' as $$
declare parent public.billy_intake_jobs%rowtype;
  child jsonb; expected integer:=1; total bigint:=0;
begin
  select * into parent from public.billy_intake_jobs
    where id=p_job and status='running' and lease_token=p_lease and nested_parent_id is null and nested_boxes is null
    for update;
  if not found then return false; end if;
  if jsonb_typeof(p_boxes)<>'array' or jsonb_typeof(p_children)<>'array'
    or jsonb_array_length(p_children) not between 1 and 3
    or jsonb_array_length(p_boxes)<>jsonb_array_length(p_children)
    or p_profile is null or p_category is null then raise exception 'Invalid nested plan'; end if;
  for child in select value from jsonb_array_elements(p_children) loop
    if (child->>'slot')::integer is distinct from expected then raise exception 'Invalid nested slot'; end if;
    total:=total+(child->>'source_bytes')::integer;
    if total>20971520 then raise exception 'Nested batch too large'; end if;
    insert into public.billy_intake_jobs(organization_id,created_by,filename,source_mime,source_sha256,source_bytes,source_b64,nested_parent_id,nested_slot)
      values(parent.organization_id,parent.created_by,child->>'filename','image/jpeg',child->>'source_sha256',
      (child->>'source_bytes')::integer,child->>'source_b64',parent.id,expected);
    expected:=expected+1;
  end loop;
  update public.billy_intake_jobs set status='queued',attempts=0,run_after=now(),lease_token=null,lease_until=null,
    profile_override=p_profile,category_override=p_category,nested_boxes=p_boxes,updated_at=now() where id=parent.id;
  return true;
end;
$$;
revoke all on function public.billy_stage_intake_nested(uuid,uuid,text,text,jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.billy_stage_intake_nested(uuid,uuid,text,text,jsonb,jsonb) to service_role;

-- Owner-only verification stage, fail closed. No client role can alter rollout.
create table public.billy_intake_rollout (
  id integer primary key check(id=1),
  mode text not null default 'off' check(mode in ('off','owners','all'))
);
alter table public.billy_intake_rollout enable row level security;
revoke all on public.billy_intake_rollout from public,anon,authenticated;
grant select,update on public.billy_intake_rollout to service_role;
insert into public.billy_intake_rollout(id,mode) values(1,'off');
-- The existing member policy continues to scope rows to their organization.
-- Restrict pending intake extraction data, even through the direct Data API.
create policy intake_pending_hq_only on public.document_records as restrictive
for select to authenticated using (
  state='approved' or not coalesce(review_metadata ? 'intake_submission_id',false)
  or exists(select 1 from public.organization_memberships m
    where m.organization_id=document_records.organization_id
      and m.user_id=(select auth.uid()) and m.role in ('owner','reviewer'))
);
