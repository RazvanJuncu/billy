-- Permanent operational registry; manual Skylegs feed is an adapter, not identity.
-- Service-only writes and reads. Browser authentication is checked by the edge.
create table public.billy_flight_import_settings (
  organization_id uuid primary key references public.organizations(id) on delete cascade,
  manual_enabled boolean not null default true
);
create table public.billy_flight_import_batches (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  imported_by uuid not null references auth.users(id),
  source text not null check(source in ('skylegs_manual','skylegs_api')),
  imported_at timestamptz not null default now(),
  row_count integer not null check(row_count between 1 and 2000),
  inserted_count integer not null check(inserted_count>=0),
  updated_count integer not null check(updated_count>=0),
  unchanged_count integer not null check(unchanged_count>=0),
  check(inserted_count+updated_count+unchanged_count=row_count)
);
create table public.billy_flight_registry (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  provisional_key text not null,
  family_key text not null,
  skylegs_flight_id text,
  mission_number text not null,
  flight_number text not null,
  aircraft_registration text not null,
  departure_icao text not null,
  arrival_icao text not null,
  scheduled_date date not null,
  scheduled_obt time not null,
  operational_data jsonb not null check(jsonb_typeof(operational_data)='object'),
  first_import_id uuid not null references public.billy_flight_import_batches(id),
  last_import_id uuid not null references public.billy_flight_import_batches(id),
  last_seen_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(organization_id,provisional_key),
  unique(organization_id,skylegs_flight_id)
);
create index billy_flight_registry_lookup on public.billy_flight_registry(organization_id,aircraft_registration,scheduled_date);
create index billy_flight_registry_family on public.billy_flight_registry(organization_id,family_key);
create index billy_flight_import_history on public.billy_flight_import_batches(organization_id,imported_at desc);
alter table public.billy_flight_registry enable row level security;
alter table public.billy_flight_import_batches enable row level security;
alter table public.billy_flight_import_settings enable row level security;
revoke all on public.billy_flight_registry,public.billy_flight_import_batches,public.billy_flight_import_settings from public,anon,authenticated;
grant select,insert,update,delete on public.billy_flight_registry,public.billy_flight_import_batches,public.billy_flight_import_settings to service_role;

-- Atomic import with a lock per organization; no missing-row deletions.
-- No automatic identity merge based on a mission, callsign, ATL or route alone.
create function public.billy_ingest_manual_flights(p_org uuid,p_actor uuid,p_rows jsonb)
returns jsonb language plpgsql security invoker set search_path='' as $fn$
declare
  n integer; batch uuid; added integer:=0; changed integer:=0; unchanged integer:=0;
  row_data jsonb; k text; family text; incoming jsonb; old public.billy_flight_registry%rowtype;
  keys text[]:=array[]::text[]; families text[]:=array[]::text[];
  collision_count integer;
begin
  if not exists(select 1 from public.organization_memberships m where m.organization_id=p_org and m.user_id=p_actor and m.role in ('owner','reviewer')) then
    raise exception 'Flight import requires HQ permission';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_org::text,0));
  if exists(select 1 from public.billy_flight_import_settings s where s.organization_id=p_org and not s.manual_enabled) then
    return jsonb_build_object('status','disabled');
  end if;
  if jsonb_typeof(p_rows) is distinct from 'array' then raise exception 'Invalid flight rows'; end if;
  n:=jsonb_array_length(p_rows);
  if n<1 or n>2000 then raise exception 'Invalid row count'; end if;
  for row_data in select value from jsonb_array_elements(p_rows) loop
    if jsonb_typeof(row_data)<>'object' or
      coalesce(row_data->>'mission_number','') !~ '^[A-Za-z0-9-]{1,32}$' or
      coalesce(row_data->>'flight_number','') !~ '^[A-Z0-9]{2,12}$' or
      coalesce(row_data->>'aircraft_registration','') !~ '^[A-Z0-9-]{2,12}$' or
      coalesce(row_data->>'departure_icao','') !~ '^[A-Z]{4}$' or
      coalesce(row_data->>'arrival_icao','') !~ '^[A-Z]{4}$' or
      coalesce(row_data->>'scheduled_date','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' or
      coalesce(row_data->>'scheduled_obt','') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' or
      coalesce(row_data->>'status','') not in ('READY','OPEN','DELAYED','ACTIVE','TERMINATED','COMPLETED','CANCELLED') then
      raise exception 'Invalid flight identity';
    end if;
    k:=jsonb_build_array(row_data->>'mission_number',row_data->>'flight_number',row_data->>'aircraft_registration',row_data->>'departure_icao',row_data->>'arrival_icao',row_data->>'scheduled_date',row_data->>'scheduled_obt')::text;
    family:=jsonb_build_array(row_data->>'mission_number',row_data->>'departure_icao',row_data->>'arrival_icao')::text;
    if k=any(keys) then return jsonb_build_object('status','conflict','reason','Duplicate leg identity in the export.'); end if;
    keys:=array_append(keys,k); families:=array_append(families,family);
  end loop;
  -- New provisional key plus a missing existing leg in the same family could
  -- be a schedule revision. Do not silently duplicate it or move its UUID.
  select count(*) into collision_count from public.billy_flight_registry f
    where f.organization_id=p_org and f.family_key=any(families) and not(f.provisional_key=any(keys))
      and exists(select 1 from unnest(keys,families) x(key,fam) where x.fam=f.family_key
        and not exists(select 1 from public.billy_flight_registry e where e.organization_id=p_org and e.provisional_key=x.key));
  if collision_count>0 then return jsonb_build_object('status','conflict','reason','A scheduled leg may have changed identity. Review the export before adding another leg.','conflicts',collision_count); end if;
  -- A completed flight must not be overwritten by an older planned snapshot.
  for row_data in select value from jsonb_array_elements(p_rows) loop
    k:=jsonb_build_array(row_data->>'mission_number',row_data->>'flight_number',row_data->>'aircraft_registration',row_data->>'departure_icao',row_data->>'arrival_icao',row_data->>'scheduled_date',row_data->>'scheduled_obt')::text;
    select * into old from public.billy_flight_registry where organization_id=p_org and provisional_key=k;
    if found then
      if old.skylegs_flight_id is not null then return jsonb_build_object('status','conflict','reason','This leg is already API-linked; manual updates are blocked.'); end if;
      if old.operational_data->>'status'='COMPLETED' and row_data->>'status'<>'COMPLETED' then return jsonb_build_object('status','conflict','reason','Import would downgrade a completed flight.'); end if;
      incoming:=old.operational_data||jsonb_strip_nulls(row_data);
      if incoming=old.operational_data then unchanged:=unchanged+1; else changed:=changed+1; end if;
    else added:=added+1;
    end if;
  end loop;
  insert into public.billy_flight_import_batches(organization_id,imported_by,source,row_count,inserted_count,updated_count,unchanged_count)
    values(p_org,p_actor,'skylegs_manual',n,added,changed,unchanged) returning id into batch;
  for row_data in select value from jsonb_array_elements(p_rows) loop
    k:=jsonb_build_array(row_data->>'mission_number',row_data->>'flight_number',row_data->>'aircraft_registration',row_data->>'departure_icao',row_data->>'arrival_icao',row_data->>'scheduled_date',row_data->>'scheduled_obt')::text;
    family:=jsonb_build_array(row_data->>'mission_number',row_data->>'departure_icao',row_data->>'arrival_icao')::text;
    insert into public.billy_flight_registry(organization_id,provisional_key,family_key,mission_number,flight_number,aircraft_registration,departure_icao,arrival_icao,scheduled_date,scheduled_obt,operational_data,first_import_id,last_import_id)
    values(p_org,k,family,row_data->>'mission_number',row_data->>'flight_number',row_data->>'aircraft_registration',row_data->>'departure_icao',row_data->>'arrival_icao',(row_data->>'scheduled_date')::date,(row_data->>'scheduled_obt')::time,jsonb_strip_nulls(row_data),batch,batch)
    on conflict(organization_id,provisional_key) do update set
      operational_data=public.billy_flight_registry.operational_data||excluded.operational_data,
      last_import_id=batch,last_seen_at=now(),
      updated_at=case when public.billy_flight_registry.operational_data||excluded.operational_data is distinct from public.billy_flight_registry.operational_data then now() else public.billy_flight_registry.updated_at end;
  end loop;
  return jsonb_build_object('status','imported','batch_id',batch,'inserted',added,'updated',changed,'unchanged',unchanged,
    'registry_count',(select count(*) from public.billy_flight_registry f where f.organization_id=p_org));
end;
$fn$;
revoke all on function public.billy_ingest_manual_flights(uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.billy_ingest_manual_flights(uuid,uuid,jsonb) to service_role;
