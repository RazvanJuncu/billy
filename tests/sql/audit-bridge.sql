\set ON_ERROR_STOP on
-- Isolated synthetic schema. Never run this fixture against production.
create schema auth;
create role anon;
create role authenticated;
create role service_role bypassrls;
create table auth.users(id uuid primary key);
create table public.organizations(id uuid primary key);
create table public.organization_memberships(organization_id uuid,user_id uuid,role text);
create table public.document_records(id uuid primary key,organization_id uuid,source_sha256 text,
 created_by uuid,state text default 'extracted',approved_at timestamptz,approved_by uuid,reviewed_data jsonb,
 review_metadata jsonb,token_usage jsonb,original_storage_key text,parent_document_id uuid references public.document_records(id) on delete restrict);
create table public.billy_background_jobs(id uuid primary key,organization_id uuid,source_sha256 text,parent_id uuid references public.document_records(id));
create table public.billy_financial_links(expense_document_id uuid references public.document_records(id) on delete cascade,payment_document_id uuid references public.document_records(id) on delete cascade);
create table public.billy_financial_allocations(expense_document_id uuid references public.document_records(id) on delete cascade);
create table public.billy_financial_review_events(document_id uuid references public.document_records(id) on delete cascade);
create table public.billy_invoice_request_events(document_id uuid references public.document_records(id) on delete cascade);
create table public.billy_intelligence_examples(source_record_id uuid references public.document_records(id) on delete cascade);
create table public.billy_intake_jobs(id uuid primary key default gen_random_uuid(),organization_id uuid not null,created_by uuid not null,
 filename text,source_mime text,source_sha256 text,source_bytes integer,source_b64 text,status text default 'queued',batch_id uuid references public.billy_intake_jobs(id),nested_parent_id uuid references public.billy_intake_jobs(id),lease_token uuid,updated_at timestamptz default now());
grant usage on schema public,auth to service_role;
grant select on public.organizations,auth.users,public.organization_memberships,public.document_records,public.billy_background_jobs to service_role;
grant select,insert,delete,update on public.billy_intake_jobs to service_role;
grant select,insert,delete,update on public.document_records to service_role;
grant select,insert,delete on public.billy_financial_links,public.billy_financial_allocations,public.billy_financial_review_events,public.billy_invoice_request_events,public.billy_intelligence_examples to service_role;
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

\ir ../../supabase/migrations/20261226135034_audit_migration_safety.sql
create function public.test_batch_stage(org uuid,usr uuid,batch uuid, raw text, name text) returns jsonb language sql as $$
 select public.billy_audit_batch_stage(org,usr,batch,encode(sha256(convert_to(raw,'UTF8')),'hex'),'application/pdf',
  octet_length(convert_to(raw,'UTF8')),encode(convert_to(raw,'UTF8'),'base64'),'test.pdf','2026-12','2026-12-09',
  jsonb_build_array(jsonb_build_object('id',name,'status','reviewed','document_date','2026-12-20','record_kind','line_item')));
$$;
grant execute on function public.test_batch_stage(uuid,uuid,uuid,text,text) to service_role;
set role service_role;
do $$
declare org uuid:='20000000-0000-0000-0000-000000000001'; org2 uuid:='20000000-0000-0000-0000-000000000002';
 usr uuid:='10000000-0000-0000-0000-000000000001'; op uuid:='10000000-0000-0000-0000-000000000002';
 b uuid; j uuid; second uuid; third uuid; child uuid; result jsonb; preview jsonb; n integer; old_count integer;
begin
 select count(*) into old_count from public.billy_intake_jobs;
 result:=public.billy_audit_batch_control(org,usr,'2026-12','2026-12-09','start');
 b:=(result->>'batch_id')::uuid;
 if b is null then raise exception 'start failed: %',result;end if;
 if public.billy_audit_batch_control(org,op,'2026-12','2026-12-09','status')->>'state'<>'forbidden' then raise exception 'operator allowed';end if;
 if public.test_batch_stage(org2,usr,b,'%PDF-other','other')->>'state'<>'batch_unavailable' then raise exception 'foreign batch allowed';end if;
 result:=public.test_batch_stage(org,usr,b,'%PDF-canary1','canary1');j:=(result->>'job_id')::uuid;
 if result->>'state'<>'queued' then raise exception 'stage failed: %',result;end if;
 second:=(public.test_batch_stage(org,usr,b,'%PDF-canary2','canary2')->>'job_id')::uuid;
 third:=(public.test_batch_stage(org,usr,b,'%PDF-canary3','canary3')->>'job_id')::uuid;
 if public.test_batch_stage(org,usr,b,'%PDF-canary4','canary4')->>'state'<>'canary_limit' then raise exception 'cap failed';end if;
 if public.test_batch_stage(org,usr,b,'%PDF-canary1','canary1')->>'state'<>'already_staged' then raise exception 'retry failed';end if;
 if public.billy_audit_batch_control(org,usr,'2026-12','2026-12-09','unlock',b)->>'state'<>'canary_not_ready' then raise exception 'premature unlock';end if;
 -- Split first source into a leaf, and persist evidence of all three.
 insert into public.billy_intake_jobs(organization_id,created_by,source_sha256,batch_id,status) values(org,usr,repeat('c',64),j,'ready') returning id into child;
 update public.billy_intake_jobs set status=case when id=j then 'split' else 'ready' end where id in (j,second,third);
 insert into public.document_records(id,organization_id,created_by,source_sha256,review_metadata)
 select id,organization_id,created_by,source_sha256,jsonb_build_object('intake_submission_id',id) from public.billy_intake_jobs where id in(child,second,third);
 result:=public.billy_audit_batch_control(org,usr,'2026-12','2026-12-09','unlock',b);
 if result->>'bulk_enabled'<>'true' then raise exception 'canary unlock failed: %',result;end if;
 result:=public.billy_audit_batch_control(org,usr,'2026-12','2026-12-09','pause',b);
 if public.test_batch_stage(org,usr,b,'%PDF-canary4','canary4')->>'state'<>'batch_unavailable' then raise exception 'paused stage allowed';end if;
 update public.billy_intake_jobs set status='running',lease_token=gen_random_uuid() where id=second;
 preview:=public.billy_audit_batch_control(org,usr,'2026-12','2026-12-09','preview',b);
 if not (preview->'blockers' ? 'running_or_archived_job') then raise exception 'running ignored: %',preview;end if;
 if public.billy_audit_batch_control(org,usr,'2026-12','2026-12-09','rollback',b,preview->>'preview_token')->>'state'<>'cleanup_blocked' then raise exception 'running job deleted';end if;
 update public.billy_intake_jobs set status='ready',lease_token=null where id=second;
 update public.document_records set state='approved',approved_at=now() where id=second;
 preview:=public.billy_audit_batch_control(org,usr,'2026-12','2026-12-09','preview',b);
 if not (preview->'blockers' ? 'approved_archived_or_unproven_record') then raise exception 'approved ignored';end if;
 update public.document_records set state='extracted',approved_at=null where id=second;
 insert into public.billy_financial_links values(second,third);
 preview:=public.billy_audit_batch_control(org,usr,'2026-12','2026-12-09','preview',b);
 if not (preview->'blockers' ? 'external_or_financial_dependency') then raise exception 'financial dependency ignored';end if;
 delete from public.billy_financial_links where expense_document_id=second;
 preview:=public.billy_audit_batch_control(org,usr,'2026-12','2026-12-09','preview',b);
 if jsonb_array_length(preview->'blockers')<>0 or preview->>'jobs'<>'4' or preview->>'records'<>'3' then raise exception 'preview failed: %',preview;end if;
 if public.billy_audit_batch_control(org,usr,'2026-12','2026-12-09','rollback',b,repeat('a',64))->>'state'<>'cleanup_blocked' then raise exception 'invalid token accepted';end if;
 result:=public.billy_audit_batch_control(org,usr,'2026-12','2026-12-09','rollback',b,preview->>'preview_token');
 if result->>'state'<>'rolled_back' then raise exception 'cleanup failed: %',result;end if;
 if (select count(*) from public.billy_intake_jobs)<>old_count then raise exception 'historical jobs modified';end if;
 if (select jsonb_array_length(cleanup_receipt->'sources') from public.billy_audit_batches where id=b)<>3 then raise exception 'receipt missing';end if;
 begin
   insert into public.document_records(id,organization_id,created_by,source_sha256,review_metadata) values(second,org,usr,repeat('a',64),jsonb_build_object('intake_submission_id',second));
   raise exception 'late worker allowed';
 exception when raise_exception then if sqlerrm<>'INTAKE_JOB_GONE' then raise;end if;end;
 if public.test_batch_stage(org,usr,b,'%PDF-canary1','canary1')->>'state'<>'batch_unavailable' then raise exception 'rolled back batch accepted';end if;
 b:=(public.billy_audit_batch_control(org,usr,'2026-12','2026-12-09','start')->>'batch_id')::uuid;
 if public.test_batch_stage(org,usr,b,'%PDF-canary1','canary1')->>'state'<>'queued' then raise exception 'explicit retry failed';end if;
end $$;
reset role;
do $$ begin
 if has_table_privilege('authenticated','public.billy_audit_batches','SELECT') or has_function_privilege('authenticated','public.billy_audit_batch_control(uuid,uuid,text,date,text,uuid,text)','EXECUTE') then raise exception 'public batch access';end if;
end $$;
