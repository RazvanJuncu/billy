-- Private pre-pilot record snapshot. Never expose payloads through a public API.
create table private.billy_pilot_snapshot (
  snapshot_id uuid not null,
  captured_at timestamptz not null,
  snapshot_label text not null,
  relation_name text not null,
  row_count bigint not null check(row_count>=0),
  row_digest text not null,
  payload jsonb not null check(jsonb_typeof(payload)='array'),
  primary key(snapshot_id,relation_name)
);
alter table private.billy_pilot_snapshot enable row level security;
revoke all on private.billy_pilot_snapshot from public,anon,authenticated,service_role;
