-- DRAFT ONLY: generate and validate a migration in a development database before deployment.
-- This file is intentionally outside supabase/migrations.
-- Root uploads are durable independently of document_records and attachment jobs.
create table public.billy_intake_jobs (
  id uuid primary key,
  organization_id uuid not null references public.organizations(id),
  created_by uuid not null references auth.users(id),
  filename text not null check(length(filename) between 1 and 180),
  source_mime text not null check(source_mime in ('application/pdf','image/jpeg','image/png','image/webp')),
  source_sha256 text not null check(source_sha256 ~ '^[0-9a-f]{64}$'),
  source_bytes integer not null check(source_bytes between 1 and 10485760),
  source_b64 text check(length(source_b64)<=13981016),
  status text not null default 'queued' check(status in ('queued','running','ready','needs_type','failed','done')),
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
-- Worker claim, source archive transfer, and completion must be implemented and
-- verified before enabling intake. Do not clear the staged source until the
-- exact original is securely archived and linked to its approved record.
