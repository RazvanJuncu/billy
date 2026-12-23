\set ON_ERROR_STOP on
-- Isolated synthetic schema. Never run this fixture against production.
create schema auth;
create role anon;
create role authenticated;
create role service_role bypassrls;
create table auth.users(id uuid primary key);
create table public.organizations(id uuid primary key);
create table public.organization_memberships(organization_id uuid,user_id uuid,role text);
create table public.document_records(id uuid primary key,organization_id uuid,source_sha256 text);
create table public.billy_background_jobs(id uuid primary key,organization_id uuid,source_sha256 text);
create table public.billy_intake_jobs(id uuid primary key default gen_random_uuid(),organization_id uuid not null,created_by uuid not null,
 filename text,source_mime text,source_sha256 text,source_bytes integer,source_b64 text,status text default 'queued',batch_id uuid,nested_parent_id uuid);
grant usage on schema public,auth to service_role;
grant select on public.organizations,auth.users,public.organization_memberships,public.document_records,public.billy_background_jobs to service_role;
grant select,insert,delete on public.billy_intake_jobs to service_role;
\ir ../../supabase/migrations/20261223092127_audit_bridge_source_ledger.sql
insert into auth.users values ('10000000-0000-0000-0000-000000000001'),('10000000-0000-0000-0000-000000000002');
insert into public.organizations values ('20000000-0000-0000-0000-000000000001'),('20000000-0000-0000-0000-000000000002');
insert into public.organization_memberships values
 ('20000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000001','owner'),
 ('20000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000002','operator'),
 ('20000000-0000-0000-0000-000000000002','10000000-0000-0000-0000-000000000001','reviewer');
create function public.test_audit_stage(org uuid,usr uuid,raw text,ids jsonb) returns jsonb language sql as $$
 select public.billy_audit_stage_source(org,usr,encode(sha256(convert_to(raw,'UTF8')),'hex'),'application/pdf',
  octet_length(convert_to(raw,'UTF8')),encode(convert_to(raw,'UTF8'),'base64'),'test.pdf','2026-12',ids);
$$;
grant execute on function public.test_audit_stage(uuid,uuid,text,jsonb) to service_role;
set role service_role;
do $$
declare org uuid:='20000000-0000-0000-0000-000000000001'; org2 uuid:='20000000-0000-0000-0000-000000000002';
 usr uuid:='10000000-0000-0000-0000-000000000001'; op uuid:='10000000-0000-0000-0000-000000000002';
 refs jsonb:='[{"id":"test1","status":"reviewed","document_date":"2026-12-20","record_kind":"line_item"},{"id":"test2","status":"reviewed","document_date":"2026-12-20","record_kind":"payment"}]';
 ref2 jsonb:='[{"id":"test3","status":"reviewed","document_date":"2026-12-20","record_kind":"line_item"}]';
 first jsonb; retry jsonb;
begin
 if public.test_audit_stage(org,op,'%PDF-1.7',refs)->>'state'<>'forbidden' then raise exception 'operator allowed';end if;
 first:=public.test_audit_stage(org,usr,'%PDF-1.7',refs);
 if first->>'state'<>'queued' then raise exception 'first stage failed: %',first;end if;
 retry:=public.test_audit_stage(org,usr,'%PDF-1.7',refs);
 if retry->>'state'<>'already_staged' or retry->>'job_id'<>first->>'job_id' then raise exception 'retry duplicate';end if;
 if public.test_audit_stage(org,usr,'%PDF-2.0',refs)->>'state'<>'identity_conflict' then raise exception 'changed hash for same source IDs allowed';end if;
 if public.test_audit_stage(org,usr,'%PDF-1.7',ref2)->>'state'<>'identity_conflict' then raise exception 'changed family allowed';end if;
 if public.test_audit_stage(org2,usr,'%PDF-1.7',refs)->>'state'<>'queued' then raise exception 'tenant isolation failed';end if;
 if (select count(*) from public.billy_audit_sources)<>2 or (select count(*) from public.billy_intake_jobs)<>2 then raise exception 'incorrect queue count';end if;
 begin
  insert into public.billy_intake_jobs(organization_id,created_by,source_sha256) values(org,usr,encode(sha256(convert_to('%PDF-1.7','UTF8')),'hex'));
  raise exception 'manual duplicate allowed';
 exception when raise_exception then
  if sqlerrm<>'AUDIT_SOURCE_ALREADY_STAGED' then raise;end if;
 end;
 insert into public.billy_intake_jobs(organization_id,created_by,source_sha256) values(org,usr,encode(sha256(convert_to('%PDF-old','UTF8')),'hex'));
 if public.test_audit_stage(org,usr,'%PDF-old',ref2)->>'state'<>'existing_source' then raise exception 'existing root incorrectly queued';end if;
 if public.test_audit_stage(org,usr,'%PDF-new','[{"id":"test3","status":"pending","document_date":"2026-12-20","record_kind":"line_item"}]')->>'state'<>'invalid' then raise exception 'pending status accepted';end if;
 if public.billy_audit_stage_source(org,usr,repeat('a',64),'application/pdf',8,encode(convert_to('%PDF-1.7','UTF8'),'base64'),'test.pdf','2026-12',ref2)->>'state'<>'invalid'
  then raise exception 'hash mismatch accepted';end if;
 delete from public.billy_intake_jobs where id=(first->>'job_id')::uuid;
 if public.test_audit_stage(org,usr,'%PDF-1.7',refs)->>'state'<>'identity_conflict' then raise exception 'deleted source silently recreated';end if;
end $$;
reset role;
do $$ begin
 if has_table_privilege('authenticated','public.billy_audit_sources','SELECT') or has_function_privilege('authenticated','public.billy_audit_stage_source(uuid,uuid,text,text,integer,text,text,text,jsonb)','EXECUTE') then
 raise exception 'unauthorized public access';end if;
end $$;
