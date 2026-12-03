-- Service-role-only cross-check reports; intentionally no browser read policy.
create table if not exists public.document_cross_check_audit (
  document_id uuid not null references public.document_records(id) on delete cascade,
  organization_id uuid not null references public.organizations(id) on delete cascade,
  phase text not null check (phase in ('extracted','approved')),
  evidence jsonb not null default '[]'::jsonb check (jsonb_typeof(evidence)='array'),
  report jsonb not null check (jsonb_typeof(report)='object'),
  created_at timestamptz not null default now(),
  primary key(document_id,phase)
);
alter table public.document_cross_check_audit enable row level security;
revoke all on public.document_cross_check_audit from public, anon, authenticated;
grant select, insert, update, delete on public.document_cross_check_audit to service_role;
comment on table public.document_cross_check_audit is 'Private backend-only deterministic check evidence and results. Never returned to the browser.';
