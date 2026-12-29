-- Recurring manual feed: preview and confirm under the same org lock.
-- An absent leg is NOT a cancellation. Never delete or downgrade a completed leg.
create table public.billy_flight_schedule_revisions (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  registry_id uuid not null references public.billy_flight_registry(id),
  import_id uuid not null references public.billy_flight_import_batches(id),
  previous_key text not null,
  previous_data jsonb not null,
  replacement_key text not null,
  recorded_at timestamptz not null default now(),
  unique(organization_id,previous_key)
);
alter table public.billy_flight_schedule_revisions enable row level security;
revoke all on public.billy_flight_schedule_revisions from public,anon,authenticated;
grant select,insert on public.billy_flight_schedule_revisions to service_role;

create function public.billy_sync_manual_flights(p_org uuid,p_actor uuid,p_rows jsonb,p_preview_token text default null)
returns jsonb language plpgsql security invoker set search_path='' as $fn$
declare
  n integer; batch uuid; added integer:=0; changed integer:=0; unchanged integer:=0;
  r jsonb; k text; fam text; incoming jsonb; old public.billy_flight_registry%rowtype;
  keys text[]:=array[]::text[]; families text[]:=array[]::text[];
  assignments jsonb:='{}'; revisions jsonb:='[]'; absent jsonb:='[]';
  used_ids uuid[]:=array[]::uuid[]; candidates uuid[]; new_family_count integer;
  token text; snapshot jsonb; history jsonb; date_min date; date_max date; label text;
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
  for r in select value from jsonb_array_elements(p_rows) loop
    if jsonb_typeof(r)<>'object' or
      coalesce(r->>'mission_number','') !~ '^[A-Za-z0-9-]{1,32}$' or
      coalesce(r->>'flight_number','') !~ '^[A-Z0-9]{2,12}$' or
      coalesce(r->>'aircraft_registration','') !~ '^[A-Z0-9-]{2,12}$' or
      coalesce(r->>'departure_icao','') !~ '^[A-Z]{4}$' or
      coalesce(r->>'arrival_icao','') !~ '^[A-Z]{4}$' or
      coalesce(r->>'scheduled_date','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' or
      coalesce(r->>'scheduled_obt','') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' or
      coalesce(r->>'status','') not in ('READY','OPEN','DELAYED','ACTIVE','TERMINATED','COMPLETED','CANCELLED','CHANGED') then
      raise exception 'Invalid flight identity';
    end if;
    k:=jsonb_build_array(r->>'mission_number',r->>'flight_number',r->>'aircraft_registration',r->>'departure_icao',r->>'arrival_icao',r->>'scheduled_date',r->>'scheduled_obt')::text;
    fam:=jsonb_build_array(r->>'mission_number',r->>'departure_icao',r->>'arrival_icao')::text;
    if k=any(keys) then return jsonb_build_object('status','conflict','reason','Duplicate leg identity in export.'); end if;
    keys:=array_append(keys,k); families:=array_append(families,fam);
    date_min:=least(date_min,(r->>'scheduled_date')::date);date_max:=greatest(date_max,(r->>'scheduled_date')::date);
  end loop;
  for r in select value from jsonb_array_elements(p_rows) loop
    k:=jsonb_build_array(r->>'mission_number',r->>'flight_number',r->>'aircraft_registration',r->>'departure_icao',r->>'arrival_icao',r->>'scheduled_date',r->>'scheduled_obt')::text;
    fam:=jsonb_build_array(r->>'mission_number',r->>'departure_icao',r->>'arrival_icao')::text;
    select * into old from public.billy_flight_registry f where f.organization_id=p_org and f.provisional_key=k;
    if not found then
      if exists(select 1 from public.billy_flight_schedule_revisions h where h.organization_id=p_org and h.previous_key=k) then
        return jsonb_build_object('status','conflict','reason','Export contains a superseded schedule identity. Obtain fresh data.');
      end if;
      select array_agg(f.id order by f.id) into candidates from public.billy_flight_registry f
        where f.organization_id=p_org and f.family_key=fam and not(f.provisional_key=any(keys));
      if coalesce(cardinality(candidates),0)>0 then
        select count(*) into new_family_count from unnest(keys,families) x(key,family)
          where x.family=fam and not exists(select 1 from public.billy_flight_registry f where f.organization_id=p_org and f.provisional_key=x.key);
        if cardinality(candidates)<>1 or new_family_count<>1 then
          return jsonb_build_object('status','conflict','reason','Ambiguous schedule revision; one-to-one evidence required.');
        end if;
        select * into old from public.billy_flight_registry f where f.organization_id=p_org and f.id=candidates[1];
        if old.flight_number<>r->>'flight_number' or old.aircraft_registration<>r->>'aircraft_registration' or
          coalesce(old.operational_data->>'status','') not in ('READY','OPEN','DELAYED','CHANGED') or
          r->>'status'<>'COMPLETED' or old.operational_data->>'actual_obt' is not null or
          abs(extract(epoch from ((r->>'scheduled_date')::date+(r->>'scheduled_obt')::time)-(old.scheduled_date+old.scheduled_obt)))>172800 then
          return jsonb_build_object('status','conflict','reason','Possible revision lacks safe completion evidence; manual review required.');
        end if;
        label:=format('%s %s %s–%s: %s %s → %s %s UTC',old.flight_number,old.aircraft_registration,old.departure_icao,old.arrival_icao,old.scheduled_date,left(old.scheduled_obt::text,5),r->>'scheduled_date',r->>'scheduled_obt');
        revisions:=revisions||jsonb_build_array(jsonb_build_object('registry_id',old.id,'old_key',old.provisional_key,'new_key',k,'label',label));
      else
        added:=added+1;continue;
      end if;
    end if;
    if old.skylegs_flight_id is not null or (old.operational_data->>'status'='COMPLETED' and r->>'status'<>'COMPLETED') or
      (old.operational_data->>'atl_number' is not null and r->>'atl_number' is not null and old.operational_data->>'atl_number'<>r->>'atl_number') or old.id=any(used_ids) then
      return jsonb_build_object('status','conflict','reason','Existing identity is API-linked, reused, has conflicting ATL, or would downgrade completion.');
    end if;
    used_ids:=array_append(used_ids,old.id);assignments:=assignments||jsonb_build_object(k,old.id);
    incoming:=old.operational_data||jsonb_strip_nulls(r);
    if incoming=old.operational_data and old.provisional_key=k then unchanged:=unchanged+1;else changed:=changed+1;end if;
  end loop;
  select coalesce(jsonb_agg(jsonb_build_object('registry_id',f.id,'label',format('%s %s %s–%s %s %s UTC · %s · retained',f.flight_number,f.aircraft_registration,f.departure_icao,f.arrival_icao,f.scheduled_date,left(f.scheduled_obt::text,5),f.operational_data->>'status')) order by f.scheduled_date,f.scheduled_obt,f.id),'[]') into absent
    from public.billy_flight_registry f where f.organization_id=p_org and f.scheduled_date between date_min and date_max and not(f.id=any(used_ids));
  select coalesce(jsonb_agg(to_jsonb(f) order by f.id),'[]') into snapshot from public.billy_flight_registry f where f.organization_id=p_org;
  select coalesce(jsonb_agg(to_jsonb(h) order by h.id),'[]') into history from public.billy_flight_schedule_revisions h where h.organization_id=p_org;
  token:=md5(jsonb_build_array(p_org,p_actor,p_rows,snapshot,history)::text);
  if p_preview_token is null then
    return jsonb_build_object('status','preview','preview_token',token,'inserted',added,'updated',changed,'unchanged',unchanged,'revisions',revisions,'absent',absent);
  end if;
  if token<>p_preview_token then return jsonb_build_object('status','conflict','reason','Preview has changed. Preview the export again.');end if;
  insert into public.billy_flight_import_batches(organization_id,imported_by,source,row_count,inserted_count,updated_count,unchanged_count)
    values(p_org,p_actor,'skylegs_manual',n,added,changed,unchanged) returning id into batch;
  for r in select value from jsonb_array_elements(p_rows) loop
    k:=jsonb_build_array(r->>'mission_number',r->>'flight_number',r->>'aircraft_registration',r->>'departure_icao',r->>'arrival_icao',r->>'scheduled_date',r->>'scheduled_obt')::text;
    fam:=jsonb_build_array(r->>'mission_number',r->>'departure_icao',r->>'arrival_icao')::text;
    if assignments ? k then
      select * into strict old from public.billy_flight_registry f where f.organization_id=p_org and f.id=(assignments->>k)::uuid;
      if old.provisional_key<>k then
        insert into public.billy_flight_schedule_revisions(organization_id,registry_id,import_id,previous_key,previous_data,replacement_key)
          values(p_org,old.id,batch,old.provisional_key,old.operational_data,k);
      end if;
      incoming:=old.operational_data||jsonb_strip_nulls(r);
      update public.billy_flight_registry f set provisional_key=k,scheduled_date=(r->>'scheduled_date')::date,scheduled_obt=(r->>'scheduled_obt')::time,
        operational_data=incoming,last_import_id=batch,last_seen_at=now(),updated_at=case when incoming is distinct from old.operational_data or old.provisional_key<>k then now() else old.updated_at end
        where f.organization_id=p_org and f.id=old.id;
    else
      insert into public.billy_flight_registry(organization_id,provisional_key,family_key,mission_number,flight_number,aircraft_registration,departure_icao,arrival_icao,scheduled_date,scheduled_obt,operational_data,first_import_id,last_import_id)
        values(p_org,k,fam,r->>'mission_number',r->>'flight_number',r->>'aircraft_registration',r->>'departure_icao',r->>'arrival_icao',(r->>'scheduled_date')::date,(r->>'scheduled_obt')::time,jsonb_strip_nulls(r),batch,batch);
    end if;
  end loop;
  return jsonb_build_object('status','imported','batch_id',batch,'inserted',added,'updated',changed,'unchanged',unchanged,'revisions',revisions,'absent',absent,
    'registry_count',(select count(*) from public.billy_flight_registry f where f.organization_id=p_org));
end;
$fn$;
revoke all on function public.billy_sync_manual_flights(uuid,uuid,jsonb,text) from public,anon,authenticated;
grant execute on function public.billy_sync_manual_flights(uuid,uuid,jsonb,text) to service_role;
