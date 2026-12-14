-- Invoice collection is independent of payment matching and expense totals.
create table if not exists public.billy_invoice_request_events (
  id bigint generated always as identity primary key,
  organization_id uuid not null,
  document_id uuid not null,
  state text not null check (state in ('to_request','requested','received','not_required')),
  actor_id uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  foreign key (organization_id,document_id)
    references public.document_records(organization_id,id) on delete cascade
);
create index if not exists billy_invoice_request_events_lookup
  on public.billy_invoice_request_events(organization_id,document_id,id desc);
alter table public.billy_invoice_request_events enable row level security;
revoke all on public.billy_invoice_request_events from public,anon,authenticated;
grant select,insert on public.billy_invoice_request_events to service_role;
grant usage,select on sequence public.billy_invoice_request_events_id_seq to service_role;
create or replace view public.billy_invoice_request_current with (security_invoker=true) as
  select distinct on (organization_id,document_id)
    organization_id,document_id,state,actor_id,created_at,id
  from public.billy_invoice_request_events
  order by organization_id,document_id,id desc;
revoke all on public.billy_invoice_request_current from public,anon,authenticated;
grant select on public.billy_invoice_request_current to service_role;
