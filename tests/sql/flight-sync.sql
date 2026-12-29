\set ON_ERROR_STOP on
create schema auth;
create role anon;
create role authenticated;
create role service_role;
create table auth.users(id uuid primary key);
create table public.organizations(id uuid primary key);
create table public.organization_memberships(organization_id uuid,user_id uuid,role text);
\ir ../../supabase/migrations/20261217120000_flight_registry.sql
\ir ../../supabase/migrations/20261229120000_flight_registry_recurring_sync.sql
insert into public.organizations values ('00000000-0000-0000-0000-000000000001');
insert into auth.users values ('00000000-0000-0000-0000-000000000002');
insert into public.organization_memberships values ('00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000002','reviewer');
create function fixture_leg(m text,d text,t text,s text,dep text default 'AAAA',arr text default 'BBBB') returns jsonb language sql as $$
 select jsonb_build_object('mission_number',m,'flight_number','TST001','aircraft_registration','YR-ABC','departure_icao',dep,'arrival_icao',arr,'scheduled_date',d,'scheduled_obt',t,'status',s)
$$;
do $$
declare org uuid:='00000000-0000-0000-0000-000000000001'; actor uuid:='00000000-0000-0000-0000-000000000002';
 first_rows jsonb; next_rows jsonb; p jsonb; done jsonb; leg_id uuid; batch_id uuid;
begin
 first_rows:=jsonb_build_array(fixture_leg('1','2026-12-10','10:00','READY'),fixture_leg('2','2026-12-10','10:00','COMPLETED'),fixture_leg('3','2026-12-10','10:00','READY'));
 p:=public.billy_sync_manual_flights(org,actor,first_rows,null);
 if p->>'status'<>'preview' or (p->>'inserted')::int<>3 or exists(select 1 from public.billy_flight_registry) then raise exception 'Initial preview mutated or incorrect: %',p; end if;
 done:=public.billy_sync_manual_flights(org,actor,first_rows,p->>'preview_token');
 if done->>'status'<>'imported' then raise exception 'Initial import failed: %',done;end if;
 select id,first_import_id into leg_id,batch_id from public.billy_flight_registry where mission_number='1';
 next_rows:=jsonb_build_array(fixture_leg('1','2026-12-11','09:00','COMPLETED'),fixture_leg('2','2026-12-10','10:00','COMPLETED'),fixture_leg('4','2026-12-11','15:00','CANCELLED'),fixture_leg('5','2026-12-11','15:30','CHANGED'));
 p:=public.billy_sync_manual_flights(org,actor,next_rows,null);
 if p->>'status'<>'preview' or jsonb_array_length(p->'revisions')<>1 or jsonb_array_length(p->'absent')<>1 or (p->>'inserted')::int<>2 or (p->>'updated')::int<>1 then raise exception 'Revision preview incorrect: %',p;end if;
 if exists(select 1 from public.billy_flight_schedule_revisions) then raise exception 'Preview recorded a revision';end if;
 done:=public.billy_sync_manual_flights(org,actor,next_rows,'00000000000000000000000000000000');
 if done->>'status'<>'conflict' then raise exception 'Stale preview accepted';end if;
 done:=public.billy_sync_manual_flights(org,actor,next_rows,p->>'preview_token');
 if done->>'status'<>'imported' or (done->>'registry_count')::int<>5 then raise exception 'Revision import incorrect: %',done;end if;
 if not exists(select 1 from public.billy_flight_registry where id=leg_id and first_import_id=batch_id and scheduled_date='2026-12-11' and operational_data->>'status'='COMPLETED') then raise exception 'Leg UUID/history lost';end if;
 if not exists(select 1 from public.billy_flight_schedule_revisions where registry_id=leg_id and previous_data->>'status'='READY') then raise exception 'Revision evidence missing';end if;
 if not exists(select 1 from public.billy_flight_registry where mission_number='3' and operational_data->>'status'='READY') then raise exception 'Absent leg mutated';end if;
 p:=public.billy_sync_manual_flights(org,actor,next_rows,null);
 if p->>'status'<>'preview' or (p->>'unchanged')::int<>4 or jsonb_array_length(p->'revisions')<>0 then raise exception 'Re-import not idempotent: %',p;end if;
 p:=public.billy_sync_manual_flights(org,actor,first_rows,null);
 if p->>'status'<>'conflict' then raise exception 'Superseded identity reappeared';end if;
 p:=public.billy_sync_manual_flights(org,actor,jsonb_build_array(fixture_leg('2','2026-12-10','10:00','READY')),null);
 if p->>'status'<>'conflict' then raise exception 'Completed downgrade accepted';end if;
 p:=public.billy_sync_manual_flights(org,actor,jsonb_build_array(fixture_leg('3','2026-12-10','11:00','COMPLETED'),fixture_leg('3','2026-12-10','12:00','COMPLETED')),null);
 if p->>'status'<>'conflict' then raise exception 'Ambiguous reschedules accepted';end if;
 if has_function_privilege('authenticated','public.billy_sync_manual_flights(uuid,uuid,jsonb,text)','EXECUTE') then raise exception 'Authenticated gained RPC access';end if;
end $$;
