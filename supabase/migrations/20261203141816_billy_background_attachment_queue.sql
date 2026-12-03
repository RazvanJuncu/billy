-- Durable, tenant-scoped attachment work. No client role can read payloads.
create table public.billy_background_jobs (
 id uuid primary key default gen_random_uuid(),
 parent_id uuid not null references public.document_records(id) on delete cascade,
 organization_id uuid not null,
 created_by uuid not null,
 slot smallint not null check(slot between 1 and 3),
 source_sha256 text not null check(source_sha256 ~ '^[0-9a-f]{64}$'),
 source_b64 text check(length(source_b64)<=13981016),
 status text not null default 'queued' check(status in ('queued','running','ready','needs_type','failed','done')),
 profile_override text,
 attempts integer not null default 0 check(attempts between 0 and 3),
 run_after timestamptz not null default now(),
 lease_until timestamptz,
 lease_token uuid,
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 unique(parent_id,slot),
 check(status='done' or source_b64 is not null)
);
alter table public.billy_background_jobs enable row level security;
revoke all on public.billy_background_jobs from public, anon, authenticated;
grant select,insert,update,delete on public.billy_background_jobs to service_role;
create index billy_background_jobs_owner_idx on public.billy_background_jobs(organization_id,created_by,created_at desc);
create index billy_background_jobs_due_idx on public.billy_background_jobs(run_after,lease_until) where status in ('queued','running');
create table public.billy_background_worker_auth (token_hash text primary key check(token_hash ~ '^[0-9a-f]{64}$'));
alter table public.billy_background_worker_auth enable row level security;
revoke all on public.billy_background_worker_auth from public,anon,authenticated;
grant select on public.billy_background_worker_auth to service_role;
create function public.billy_claim_attachment() returns setof public.billy_background_jobs
language plpgsql security invoker set search_path='' as $$
begin
 update public.billy_background_jobs j set status='failed',lease_token=null,lease_until=null,updated_at=now()
 where j.status='running' and j.lease_until<=now() and j.attempts>=3;
 return query
 with picked as (
   select j.id from public.billy_background_jobs j
   join public.document_records p on p.id=j.parent_id and p.organization_id=j.organization_id and p.created_by=j.created_by
   where p.state='approved' and p.original_storage_key is not null and p.parent_document_id is null
     and j.attempts<3 and ((j.status='queued' and j.run_after<=now()) or (j.status='running' and j.lease_until<=now()))
   order by j.created_at,j.slot limit 1 for update of j skip locked
 )
 update public.billy_background_jobs j set status='running',attempts=j.attempts+1,
 lease_until=now()+interval '5 minutes',lease_token=gen_random_uuid(),updated_at=now()
 from picked where j.id=picked.id returning j.*;
end;
$$;
revoke all on function public.billy_claim_attachment() from public,anon,authenticated;
grant execute on function public.billy_claim_attachment() to service_role;

