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
 created_by uuid,state text default 'extracted',approved_at timestamptz,approved_by uuid,reviewed_data jsonb,extracted_data jsonb,
 review_metadata jsonb,token_usage jsonb,original_storage_key text,parent_document_id uuid references public.document_records(id) on delete restrict);
create table public.billy_background_jobs(id uuid primary key,organization_id uuid,source_sha256 text,parent_id uuid references public.document_records(id));
create table public.billy_financial_links(expense_document_id uuid references public.document_records(id) on delete cascade,payment_document_id uuid references public.document_records(id) on delete cascade);
create table public.billy_financial_allocations(expense_document_id uuid references public.document_records(id) on delete cascade);
create table public.billy_financial_review_events(document_id uuid references public.document_records(id) on delete cascade);
create table public.billy_invoice_request_events(document_id uuid references public.document_records(id) on delete cascade);
create table public.billy_intelligence_examples(source_record_id uuid references public.document_records(id) on delete cascade);
create table public.billy_intake_jobs(id uuid primary key default gen_random_uuid(),organization_id uuid not null,created_by uuid not null,
 filename text,source_mime text,source_sha256 text,source_bytes integer,source_b64 text,status text default 'queued',batch_id uuid references public.billy_intake_jobs(id),nested_parent_id uuid references public.billy_intake_jobs(id),lease_token uuid,updated_at timestamptz default now(), attempts integer default 0,attention_reason text,attention_kind text);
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

\ir ../../supabase/migrations/20261226140656_audit_autonomous_pipeline.sql
\ir ../../supabase/migrations/20261226155020_audit_attention_quarantine.sql
set role service_role;
do $$
declare org uuid:='20000000-0000-0000-0000-000000000001'; org2 uuid:='20000000-0000-0000-0000-000000000002';
 usr uuid:='10000000-0000-0000-0000-000000000001'; b uuid; result jsonb; m jsonb; groups jsonb; work jsonb;
 h text; lease uuid; j uuid; token text; raw text; n int; verify_id uuid; retry jsonb;
begin
 -- Start from A0.3 fixture's active batch; the existing root remains protected.
 b:=(public.billy_audit_batch_control(org,usr,'2026-12','2026-12-09','status')->>'batch_id')::uuid;
 select jsonb_build_object('month','2026-12','records',jsonb_agg(jsonb_build_object(
   'record',jsonb_build_object('id','pipe'||i,'status','reviewed','document_date','2026-12-20','record_kind','line_item'),
   'source',jsonb_build_object('state','retrieved','sha256',encode(sha256(convert_to('%PDF-pipe'||i,'UTF8')),'hex'),'bytes',length('%PDF-pipe'||i),'mime','application/pdf')) order by i)),
   jsonb_agg(jsonb_build_object('sha256',encode(sha256(convert_to('%PDF-pipe'||i,'UTF8')),'hex'),'source_id','pipe'||i,'bytes',length('%PDF-pipe'||i),'mime','application/pdf') order by i)
 into m,groups from generate_series(1,5) i;
 result:=public.billy_audit_pipeline(org,usr,b,'configure',m,groups,p_budget=>500000);
 if result->>'state'<>'configured' or result->'counts'->>'pending'<>'5' then raise exception 'configure failed %',result;end if;
 if public.billy_audit_pipeline(org,usr,b,'configure',m||jsonb_build_object('changed',true),groups,p_budget=>500000)->>'state'<>'manifest_changed' then raise exception 'plan rewrite allowed';end if;
 if public.billy_audit_pipeline(org2,usr,b,'claim')->>'state'<>'batch_unavailable' then raise exception 'cross tenant claim';end if;
 if public.test_batch_stage(org,usr,b,'%PDF-old-client','old-client')->>'state'<>'pipeline_lease_required' then raise exception 'legacy bypass';end if;
 result:=public.billy_audit_pipeline(org,usr,b,'claim');work:=result->'work'; h:=work->>'source_sha256';lease:=(work->>'lease_id')::uuid;
 if result->>'state'<>'claimed' or work->>'source_id'<>'pipe1' then raise exception 'claim failed %',result;end if;
 if public.billy_audit_pipeline(org,usr,b,'claim')->>'state'<>'transfer_busy' then raise exception 'parallel claim allowed';end if;
 raw:='%PDF-pipe1';
 result:=public.billy_audit_pipeline_stage(org,usr,b,h,gen_random_uuid(),'application/pdf',length(raw),encode(convert_to(raw,'UTF8'),'base64'),'test.pdf');
 if result->>'state'<>'lease_changed' then raise exception 'wrong lease accepted';end if;
 result:=public.billy_audit_pipeline_stage(org,usr,b,h,lease,'application/pdf',length(raw),encode(convert_to(raw,'UTF8'),'base64'),'test.pdf');
 j:=(result->>'job_id')::uuid;
 if result->>'state'<>'queued' or j is null then raise exception 'stage failed %',result;end if;
 retry:=public.billy_audit_pipeline_stage(org,usr,b,h,lease,'application/pdf',length(raw),encode(convert_to(raw,'UTF8'),'base64'),'test.pdf');
 if retry->>'job_id'<>j::text or retry->>'state'<>'already_staged' then raise exception 'lost response created duplicate';end if;
 -- Failure retry, expired/stale leases and bounded attempts.
 result:=public.billy_audit_pipeline(org,usr,b,'claim');work:=result->'work';h:=work->>'source_sha256';lease:=(work->>'lease_id')::uuid;
 for n in 1..3 loop
   if public.billy_audit_pipeline(org,usr,b,'fail',p_hash=>h,p_lease=>gen_random_uuid(),p_reason=>'network')->>'state'<>'lease_changed' then raise exception 'foreign receipt accepted';end if;
   result:=public.billy_audit_pipeline(org,usr,b,'fail',p_hash=>h,p_lease=>lease,p_reason=>'network');
   if n<3 then
     update public.billy_audit_work_items set retry_after=now() where batch_id=b and source_sha256=h;
     result:=public.billy_audit_pipeline(org,usr,b,'claim');work:=result->'work';lease:=(work->>'lease_id')::uuid;
     if work->>'source_id'<>'pipe2' then raise exception 'wrong retry';end if;
   end if;
 end loop;
 if (select state from public.billy_audit_work_items where batch_id=b and source_sha256=h)<>'failed' then raise exception 'unbounded retries';end if;
 result:=public.billy_audit_pipeline(org,usr,b,'retry_failed');
 if (select retry_generation from public.billy_audit_work_items where batch_id=b and source_sha256=h)<>1 then raise exception 'retry reset';end if;
 result:=public.billy_audit_pipeline(org,usr,b,'claim');work:=result->'work';h:=work->>'source_sha256';lease:=(work->>'lease_id')::uuid;
 update public.billy_audit_work_items set lease_until=now()-interval '1 minute' where batch_id=b and source_sha256=h;
 result:=public.billy_audit_pipeline(org,usr,b,'claim');work:=result->'work';
 if result->>'state'<>'claimed' or work->>'lease_id'=lease::text or work->>'attempts'<>'2' then raise exception 'lease recovery failed %',result;end if;
 raw:='%PDF-pipe2';lease:=(work->>'lease_id')::uuid;
 result:=public.billy_audit_pipeline_stage(org,usr,b,h,lease,'application/pdf',length(raw),encode(convert_to(raw,'UTF8'),'base64'),'test.pdf');
 if result->>'state'<>'queued' then raise exception 'second admission failed %',result;end if;
 if public.billy_audit_pipeline(org,usr,b,'claim')->>'state'<>'canary_limit' then raise exception 'server canary cap bypass';end if;
 -- A blind-read reservation is bound to an exact batch-owned record.
 update public.billy_intake_jobs set status='ready' where id=j;
 insert into public.document_records(id,organization_id,created_by,source_sha256,review_metadata)
 select id,organization_id,created_by,source_sha256,jsonb_build_object('intake_submission_id',id) from public.billy_intake_jobs where id=j;
 result:=public.billy_audit_verify_reserve(org,usr,b,j,'pipe1',repeat('a',64),'["amount"]');
 if result->>'state'<>'reserved' then raise exception 'verification reserve failed %',result;end if;
 verify_id:=(result->>'id')::uuid;
 retry:=public.billy_audit_verify_reserve(org,usr,b,j,'pipe1',repeat('a',64),'["amount"]');
 if retry->>'state'<>'running' or retry->>'id'<>verify_id::text then raise exception 'duplicate paid request';end if;
 update public.billy_audit_verifications set state='complete',result='{"status":"test"}' where id=verify_id;
 retry:=public.billy_audit_verify_reserve(org,usr,b,j,'pipe1',repeat('a',64),'["amount"]');
 if retry->>'state'<>'complete' then raise exception 'cached result missing';end if;
 if public.billy_audit_verify_reserve(org,usr,b,gen_random_uuid(),'pipe1',repeat('b',64),'["amount"]')->>'state'<>'record_unavailable' then raise exception 'arbitrary verify target';end if;
 -- Finish all canary roots, unlock only after exact logical count.
 update public.billy_intake_jobs set status='ready' where id in(select job_id from public.billy_audit_sources where migration_batch_id=b);
 insert into public.document_records(id,organization_id,created_by,source_sha256,review_metadata)
 select q.id,q.organization_id,q.created_by,q.source_sha256,jsonb_build_object('intake_submission_id',q.id)
 from public.billy_intake_jobs q where q.id in(select job_id from public.billy_audit_sources where migration_batch_id=b)
 and not exists(select 1 from public.document_records r where r.id=q.id);
 result:=public.billy_audit_batch_control(org,usr,'2026-12','2026-12-09','unlock',b);
 if result->>'bulk_enabled'<>'true' then raise exception 'pipeline canary not unlockable: %',result;end if;
 update public.document_records set token_usage='{"total_tokens":500000}' where id=j;
 result:=public.billy_audit_pipeline(org,usr,b,'claim');
 if result->>'state'<>'circuit_breaker' or result->>'reason'<>'recorded_token_limit' then raise exception 'token breaker failed %',result;end if;
 if not (select paused from public.billy_audit_batches where id=b) then raise exception 'breaker not persisted';end if;
 result:=public.billy_audit_pipeline(org,usr,b,'budget',p_budget=>1000000);
 perform public.billy_audit_batch_control(org,usr,'2026-12','2026-12-09','resume',b);
 update public.billy_intake_jobs set status='queued' where id in(select job_id from public.billy_audit_sources where migration_batch_id=b);
 for n in 3..4 loop
   result:=public.billy_audit_pipeline(org,usr,b,'claim');work:=result->'work';h:=work->>'source_sha256';lease:=(work->>'lease_id')::uuid;raw:='%PDF-pipe'||n;
   if result->>'state'<>'claimed' then raise exception 'bulk claim failed %',result;end if;
   result:=public.billy_audit_pipeline_stage(org,usr,b,h,lease,'application/pdf',length(raw),encode(convert_to(raw,'UTF8'),'base64'),'test.pdf');
   if result->>'state'<>'queued' then raise exception 'bulk admission failed %',result;end if;
 end loop;
 if public.billy_audit_pipeline(org,usr,b,'claim')->>'state'<>'backpressure' then raise exception 'five-family backpressure bypass';end if;
 -- Five attention families are held, not resolved. Their blocked nested children do not occupy worker slots.
 update public.billy_intake_jobs set status='needs_type',attention_reason='layout test',attention_kind='layout'
   where id in(select job_id from public.billy_audit_sources where migration_batch_id=b);
 insert into public.billy_intake_jobs(organization_id,created_by,status,nested_parent_id)
   select org,usr,'queued',job_id from public.billy_audit_sources where migration_batch_id=b;
 result:=public.billy_audit_pipeline(org,usr,b,'claim');
 if result->>'state'<>'circuit_breaker' then raise exception 'unacknowledged attention must pause %',result;end if;
 result:=public.billy_audit_pipeline(org,usr,b,'status');token:=result->>'attention_snapshot';
 if jsonb_array_length(result->'attention')<>5 then raise exception 'attention snapshot missing %',result;end if;
 if public.billy_audit_pipeline(org2,usr,b,'acknowledge_attention',p_reason=>token)->>'state'<>'batch_unavailable' then raise exception 'cross tenant acknowledgement';end if;
 if public.billy_audit_pipeline(org,usr,b,'acknowledge_attention',p_reason=>repeat('0',64))->>'state'<>'attention_changed' then raise exception 'stale acknowledgement accepted';end if;
 result:=public.billy_audit_pipeline(org,usr,b,'acknowledge_attention',p_reason=>token);
 if result->>'state'<>'configured' or exists(select 1 from jsonb_array_elements(result->'attention') a where a->>'acknowledged_at' is null) then raise exception 'acknowledgement missing %',result;end if;
 if not (select paused from public.billy_audit_batches where id=b) then raise exception 'acknowledgement auto-resumed';end if;
 if (select count(*) from public.billy_intake_jobs where id in(select job_id from public.billy_audit_sources where migration_batch_id=b) and status='needs_type')<>5 then raise exception 'acknowledgement changed job states';end if;
 perform public.billy_audit_batch_control(org,usr,'2026-12','2026-12-09','resume',b);
 result:=public.billy_audit_pipeline(org,usr,b,'claim');
 if result->>'state'<>'claimed' or result->'work'->>'source_id'<>'pipe5' then raise exception 'acknowledged families stopped migration %',result;end if;
 work:=result->'work'; h:=work->>'source_sha256'; lease:=(work->>'lease_id')::uuid; raw:='%PDF-pipe5';
 result:=public.billy_audit_pipeline_stage(org,usr,b,h,lease,'application/pdf',length(raw),encode(convert_to(raw,'UTF8'),'base64'),'test.pdf');
 if result->>'state'<>'queued' then raise exception 'remaining source not staged %',result;end if;
 update public.billy_intake_jobs set attention_reason='changed evidence',attempts=attempts+1 where id in(select job_id from public.billy_audit_sources where migration_batch_id=b limit 3);
 result:=public.billy_audit_pipeline(org,usr,b,'claim');
 if result->>'state'<>'circuit_breaker' then raise exception 'changed attention did not trip breaker %',result;end if;
 if (select count(*) from public.billy_audit_attention_receipts where batch_id=b)<>5 then raise exception 'receipt history missing';end if;
 perform public.billy_audit_batch_control(org,usr,'2026-12','2026-12-09','pause',b);
 result:=public.billy_audit_batch_control(org,usr,'2026-12','2026-12-09','preview',b);token:=result->>'preview_token';
 if jsonb_array_length(result->'blockers')<>0 then raise exception 'pipeline rollback unexpectedly blocked %',result;end if;
 result:=public.billy_audit_batch_control(org,usr,'2026-12','2026-12-09','rollback',b,token);
 if result->>'state'<>'rolled_back' then raise exception 'pipeline cleanup failed %',result;end if;
 if exists(select 1 from public.billy_audit_work_items where batch_id=b and job_id is not null) then raise exception 'stale work job reference';end if;
 if not exists(select 1 from public.billy_audit_verifications where id=verify_id and state='complete') then raise exception 'verification history lost';end if;

end $$;
reset role;
do $$ begin
 if has_table_privilege('authenticated','public.billy_audit_pipelines','SELECT') or has_table_privilege('authenticated','public.billy_audit_attention_receipts','SELECT') or has_function_privilege('authenticated','public.billy_audit_attention(uuid,uuid)','EXECUTE') or has_function_privilege('authenticated','public.billy_audit_pipeline(uuid,uuid,uuid,text,jsonb,jsonb,text,uuid,text,integer)','EXECUTE') then raise exception 'pipeline public access';end if;
end $$;

\ir ../../supabase/migrations/20261228094000_audit_fuel_continuation.sql
set role service_role;
do $$
declare org uuid:='20000000-0000-0000-0000-000000000001'; usr uuid:='10000000-0000-0000-0000-000000000001';
 b uuid; h text:=repeat('a',64); h2 text:=repeat('b',64); m jsonb; groups jsonb; res jsonb; snap text; prior jsonb;
begin
 b:=(public.billy_audit_batch_control(org,usr,'2026-12','2026-12-09','start')->>'batch_id')::uuid;
 m:=jsonb_build_object('month','2026-12','records',jsonb_build_array(
 jsonb_build_object('record',jsonb_build_object('id','initial-wave','document_date','2026-12-20','status','reviewed','record_kind','line_item'),
 'source',jsonb_build_object('state','retrieved','sha256',h,'bytes',10,'mime','application/pdf')),
 jsonb_build_object('record',jsonb_build_object('id','fuel-wave','document_date','2026-12-20','service_date','2026-12-20','status','reviewed','record_kind','line_item','category','fuel','applied_profile','Fueling','vendor','Example','registration','YR-WHO','airport_icao','LOWW','invoice_number','REL123456'),
 'source',jsonb_build_object('state','retrieved','sha256',h2,'bytes',10,'mime','application/pdf'))));
 res:=public.billy_audit_pipeline(org,usr,b,'configure',m,jsonb_build_array(jsonb_build_object('sha256',h,'source_id','initial-wave','bytes',10,'mime','application/pdf')),p_budget=>500000);
 if res->>'state'<>'configured' then raise exception 'continuation fixture configure %',res;end if;
 groups:=jsonb_build_array(jsonb_build_object('sha256',h2,'source_id','fuel-wave','bytes',10,'mime','application/pdf'));
 if public.billy_audit_fuel_continuation(org,usr,b,'fuel_preview',groups)->>'state'<>'pause_required' then raise exception 'unpaused preview';end if;
 -- This fixture sets verified prerequisites without executing AI or transfers.
 update public.billy_audit_batches set paused=true,bulk_enabled=true where id=b;
 if public.billy_audit_fuel_continuation(org,usr,b,'fuel_preview',groups)->>'state'<>'prior_transfers_unfinished' then raise exception 'unfinished work allowed';end if;
 update public.billy_audit_work_items set state='held' where batch_id=b;
 select to_jsonb(w) into prior from public.billy_audit_work_items w where batch_id=b;
 res:=public.billy_audit_fuel_continuation(org,usr,b,'fuel_preview',groups);snap:=res->>'snapshot';
 if res->>'state'<>'fuel_preview' or (select count(*) from public.billy_audit_work_items where batch_id=b)<>1 then raise exception 'invalid preview %',res;end if;
 if public.billy_audit_fuel_continuation(org,usr,b,'fuel_extend',groups,repeat('0',64))->>'state'<>'snapshot_changed' then raise exception 'stale confirmation allowed';end if;
 res:=public.billy_audit_fuel_continuation(org,usr,b,'fuel_extend',groups,snap);
 if res->>'state'<>'fuel_extended' then raise exception 'append failed %',res;end if;
 if (select count(*) from public.billy_audit_work_items where batch_id=b)<>2 or
 (select to_jsonb(w) from public.billy_audit_work_items w where batch_id=b and source_sha256=h) is distinct from prior or
 (select manifest from public.billy_audit_pipelines where batch_id=b) is distinct from m or
 not (select paused from public.billy_audit_batches where id=b) or
 (select count(*) from public.billy_audit_continuation_receipts where batch_id=b)<>1
 then raise exception 'continuation modified prior state';end if;
 if public.billy_audit_fuel_continuation(org,usr,b,'fuel_extend',groups,snap)->>'state'='fuel_extended' then raise exception 'duplicate append';end if;
end $$;
reset role;
do $$ begin
 if has_table_privilege('authenticated','public.billy_audit_continuation_receipts','SELECT') or has_function_privilege('authenticated','public.billy_audit_fuel_continuation(uuid,uuid,uuid,text,jsonb,text)','EXECUTE') then raise exception 'continuation public access';end if;
end $$;

-- Dedicated isolated pipeline for concurrent CI claims (no real data).
set role service_role;
do $$
declare org uuid:='20000000-0000-0000-0000-000000000002'; usr uuid:='10000000-0000-0000-0000-000000000001'; b uuid; h text:=encode(sha256(convert_to('%PDF-claim','UTF8')),'hex'); result jsonb;
begin
 b:=(public.billy_audit_batch_control(org,usr,'2026-12','2026-12-09','start')->>'batch_id')::uuid;
 result:=public.billy_audit_pipeline(org,usr,b,'configure',
 jsonb_build_object('month','2026-12','records',jsonb_build_array(jsonb_build_object('record',jsonb_build_object('id','lease-race','status','reviewed','document_date','2026-12-20','record_kind','line_item'),'source',jsonb_build_object('state','retrieved','sha256',h,'bytes',10,'mime','application/pdf')))),
 jsonb_build_array(jsonb_build_object('sha256',h,'source_id','lease-race','bytes',10,'mime','application/pdf')),p_budget=>500000);
 if result->>'state'<>'configured' then raise exception 'concurrent claim fixture failed';end if;
end $$;
reset role;

-- Reviewed overlap continuation uses the same original manifest and cutoff.
\ir ../../supabase/pending-migrations/audit_reviewed_overlap.sql
insert into public.organizations values ('20000000-0000-0000-0000-000000000003');
insert into public.organization_memberships values
 ('20000000-0000-0000-0000-000000000003','10000000-0000-0000-0000-000000000001','owner'),
 ('20000000-0000-0000-0000-000000000003','10000000-0000-0000-0000-000000000002','reviewer');
set role service_role;
do $$
declare org uuid:='20000000-0000-0000-0000-000000000003'; usr uuid:='10000000-0000-0000-0000-000000000001'; usr2 uuid:='10000000-0000-0000-0000-000000000002';
 b uuid; h text:=encode(sha256(convert_to('%PDF-early','UTF8')),'hex'); h0 text:=repeat('d',64);
 raw text:='%PDF-early'; m jsonb; groups jsonb; res jsonb; snap text; tok text; lease uuid;
 begin
 b:=(public.billy_audit_batch_control(org,usr,'2026-12','2026-12-09','start')->>'batch_id')::uuid;
 m:=jsonb_build_object('month','2026-12','records',jsonb_build_array(
 jsonb_build_object('record',jsonb_build_object('id','init','document_date','2026-12-20','status','reviewed','record_kind','line_item'),'source',jsonb_build_object('state','retrieved','sha256',h0,'bytes',10,'mime','application/pdf')),
 jsonb_build_object('record',jsonb_build_object('id','early-expense','document_date','2026-12-08','status','reviewed','record_kind','line_item'),'source',jsonb_build_object('state','retrieved','sha256',h,'bytes',length(raw),'mime','application/pdf')),
 jsonb_build_object('record',jsonb_build_object('id','early-payment','document_date','2026-12-08','status','reviewed','record_kind','payment'),'source',jsonb_build_object('state','retrieved','sha256',h,'bytes',length(raw),'mime','application/pdf'))));
 res:=public.billy_audit_pipeline(org,usr,b,'configure',m,jsonb_build_array(jsonb_build_object('sha256',h0,'source_id','init','bytes',10,'mime','application/pdf')),p_budget=>500000);
 if res->>'state'<>'configured' then raise exception 'overlap fixture configure %',res;end if;
 groups:=jsonb_build_array(jsonb_build_object('kind','reviewed_overlap','sha256',h,'source_id','early-expense','source_ids',jsonb_build_array('early-expense','early-payment'),'bytes',length(raw),'mime','application/pdf'));
 tok:=public.billy_audit_overlap_inventory(org,usr)->>'token';
 if public.billy_audit_overlap_continuation(org,usr,b,'overlap_preview',groups,tok)->>'state'<>'pause_required' then raise exception 'overlap unpaused';end if;
 update public.billy_audit_batches set paused=true,bulk_enabled=true where id=b;
 if public.billy_audit_overlap_continuation(org,usr,b,'overlap_preview',groups,tok)->>'state'<>'prior_transfers_unfinished' then raise exception 'overlap unfinished allowed';end if;
 update public.billy_audit_work_items set state='held' where batch_id=b;
 if public.billy_audit_overlap_continuation(org,usr,b,'overlap_preview',jsonb_set(groups,'{0,source_ids}','["early-expense"]'),tok)->>'state'<>'invalid_plan' then raise exception 'partial family accepted';end if;
 res:=public.billy_audit_overlap_continuation(org,usr,b,'overlap_preview',groups,tok);snap:=res->>'snapshot';
 if res->>'state'<>'overlap_preview' or (select count(*) from public.billy_audit_work_items where batch_id=b)<>1 then raise exception 'preview wrote work %',res;end if;
 if public.billy_audit_overlap_continuation(org,usr2,b,'overlap_extend',groups,tok,snap)->>'state'<>'snapshot_changed' then raise exception 'other reviewer confirmed snapshot';end if;
 insert into public.document_records(id,organization_id,source_sha256) values('30000000-0000-0000-0000-000000000003',org,h);
 if public.billy_audit_overlap_continuation(org,usr,b,'overlap_extend',groups,tok,snap)->>'state'<>'inventory_changed' then raise exception 'stale inventory allowed';end if;
 if public.billy_audit_overlap_continuation(org,usr,b,'overlap_preview',groups,public.billy_audit_overlap_inventory(org,usr)->>'token')->>'state'<>'identity_changed' then raise exception 'exact duplicate allowed';end if;
 delete from public.document_records where id='30000000-0000-0000-0000-000000000003';
 res:=public.billy_audit_overlap_continuation(org,usr,b,'overlap_extend',groups,tok,snap);
 if res->>'state'<>'overlap_extended' or (select manifest from public.billy_audit_pipelines where batch_id=b) is distinct from m or not(select paused from public.billy_audit_batches where id=b) then raise exception 'overlap extension failed %',res;end if;
 if (select count(*) from public.billy_audit_continuation_receipts where batch_id=b)<>1 then raise exception 'missing receipt';end if;
 update public.billy_audit_batches set paused=false where id=b;
 res:=public.billy_audit_pipeline(org,usr,b,'claim');lease:=(res->'work'->>'lease_id')::uuid;
 if res->>'state'<>'claimed' then raise exception 'reviewed family not claimed %',res;end if;
 if public.billy_audit_pipeline_stage(org,usr,b,h,lease,'application/pdf',length(raw),encode(convert_to(raw,'UTF8'),'base64'),'early.pdf')->>'state'<>'cutoff_hold' then raise exception 'original cutoff bypassed';end if;
 if public.billy_audit_overlap_stage(org,usr,b,h,lease,'application/pdf',length(raw),encode(convert_to(raw,'UTF8'),'base64'),'early.pdf',repeat('0',64))->>'state'<>'inventory_changed' then raise exception 'stale stage token accepted';end if;
 res:=public.billy_audit_overlap_stage(org,usr,b,h,lease,'application/pdf',length(raw),encode(convert_to(raw,'UTF8'),'base64'),'early.pdf',public.billy_audit_overlap_inventory(org,usr)->>'token');
 if res->>'state'<>'queued' then raise exception 'receipt-bound stage failed %',res;end if;
 if (select source_ids from public.billy_audit_sources where organization_id=org and source_sha256=h) is distinct from array['early-expense','early-payment'] then raise exception 'nested family lost';end if;
 if public.billy_audit_overlap_stage(org,usr,b,h,lease,'application/pdf',length(raw),encode(convert_to(raw,'UTF8'),'base64'),'early.pdf',tok)->>'state'<>'already_staged' then raise exception 'retry duplicate';end if;
end $$;
reset role;
do $$ begin
 if has_function_privilege('authenticated','public.billy_audit_overlap_inventory(uuid,uuid)','EXECUTE') or
 has_function_privilege('authenticated','public.billy_audit_overlap_continuation(uuid,uuid,uuid,text,jsonb,text,text)','EXECUTE') or
 has_function_privilege('authenticated','public.billy_audit_overlap_stage(uuid,uuid,uuid,text,uuid,text,integer,text,text,text)','EXECUTE')
 then raise exception 'overlap public access';end if;
end $$;
\ir ../../supabase/pending-migrations/audit_manifest_continuation.sql
set role service_role;
do $$
declare org uuid:='20000000-0000-0000-0000-000000000003'; usr uuid:='10000000-0000-0000-0000-000000000001'; b uuid; m jsonb; f jsonb; groups jsonb; h text:=repeat('e',64); tok text; res jsonb; snap text; n int; budget int;
begin
 select batch_id,manifest,token_limit into b,m,budget from public.billy_audit_pipelines where organization_id=org;
 update public.billy_audit_batches set paused=true where id=b;
 update public.billy_audit_pipelines set token_limit=2000000 where batch_id=b;budget:=2000000;
 select count(*) into n from public.billy_audit_work_items where batch_id=b;
 f:=jsonb_set(m,'{records}',(m->'records')||jsonb_build_array(jsonb_build_object('record',jsonb_build_object('id','fresh','document_date','2026-12-29','status','reviewed','record_kind','line_item'),'source',jsonb_build_object('state','retrieved','sha256',h,'bytes',10,'mime','application/pdf'))));
 groups:=jsonb_build_array(jsonb_build_object('sha256',h,'source_id','fresh','source_ids',jsonb_build_array('fresh'),'bytes',10,'mime','application/pdf'));
 tok:=public.billy_audit_overlap_inventory(org,usr)->>'token';
 if public.billy_audit_manifest_continue(org,usr,b,'manifest_preview',f,groups,tok,budget+500001)->>'state'<>'invalid_budget' then raise exception 'unbounded budget';end if;
 if public.billy_audit_manifest_continue(org,usr,b,'manifest_preview',jsonb_set(f,'{records,0,record,status}','"changed"'),groups,tok,budget)->>'state'<>'not_append_only' then raise exception 'old metadata mutation admitted';end if;
 res:=public.billy_audit_manifest_continue(org,usr,b,'manifest_preview',f,groups,tok,budget+500000);snap:=res->>'snapshot';
 if res->>'state'<>'manifest_preview' or (select count(*) from public.billy_audit_work_items where batch_id=b)<>n or (select manifest from public.billy_audit_pipelines where batch_id=b) is distinct from m then raise exception 'preview failed or wrote %',res;end if;
 if public.billy_audit_manifest_continue(org,usr,b,'manifest_extend',f,groups,tok,budget+500000,repeat('0',64))->>'state'<>'snapshot_changed' then raise exception 'stale confirmation admitted';end if;
 res:=public.billy_audit_manifest_continue(org,usr,b,'manifest_extend',f,groups,tok,budget+500000,snap);
 if res->>'state'<>'manifest_extended' or (select count(*) from public.billy_audit_work_items where batch_id=b)<>n+1 or (select manifest from public.billy_audit_pipelines where batch_id=b) is distinct from f or not(select paused from public.billy_audit_batches where id=b) or (select previous_manifest from public.billy_audit_manifest_revisions where batch_id=b) is distinct from m or (select token_limit from public.billy_audit_pipelines where batch_id=b)<>2500000 then raise exception 'append failed %',res;end if;
end $$;
reset role;
do $$ begin
 if has_function_privilege('authenticated','public.billy_audit_manifest_continue(uuid,uuid,uuid,text,jsonb,jsonb,text,integer,text)','EXECUTE') or has_table_privilege('authenticated','public.billy_audit_manifest_revisions','SELECT') then raise exception 'public continuation access';end if;
end $$;

-- Reviewed source continuation: synthetic originals only. Pending migration
-- must be exercised in isolated PostgreSQL before it can become deployable.
alter table public.billy_background_jobs add column status text;
\ir ../../supabase/pending-migrations/audit_reviewed_source.sql
insert into public.organizations values ('20000000-0000-0000-0000-000000000004');
insert into public.organization_memberships values ('20000000-0000-0000-0000-000000000004','10000000-0000-0000-0000-000000000001','owner');
set role service_role;
do $$
declare org uuid:='20000000-0000-0000-0000-000000000004'; usr uuid:='10000000-0000-0000-0000-000000000001';
 b uuid; m jsonb; d jsonb; r jsonb; h text; raw text:='%PDF-review-fuel'; tok text; snap text; l uuid; job uuid;
begin
 h:=encode(sha256(convert_to(raw,'UTF8')),'hex');
 b:=(public.billy_audit_batch_control(org,usr,'2026-12','2026-12-09','start')->>'batch_id')::uuid;
 m:=jsonb_build_object('month','2026-12','records',jsonb_build_array(jsonb_build_object(
 'record',jsonb_build_object('id','review-fuel','document_date','2026-12-20','status','reviewed','record_kind','line_item','category','fuel','applied_profile','Fueling'),
 'source',jsonb_build_object('state','retrieved','sha256',h,'bytes',length(raw),'mime','application/pdf'))));
 d:=jsonb_build_object('kind','reviewed_operational_fuel','sha256',h,'source_id','review-fuel','source_ids',jsonb_build_array('review-fuel'),
 'bytes',length(raw),'mime','application/pdf','evidence',jsonb_build_object('attested',true,'alias_hashes','[]'::jsonb));
 r:=public.billy_audit_pipeline(org,usr,b,'configure',m,jsonb_build_array(jsonb_build_object('sha256',h,'source_id','review-fuel','bytes',length(raw),'mime','application/pdf')),p_budget=>500000);
 if r->>'state'<>'configured' then raise exception 'configure review fixture %',r;end if;
 update public.billy_audit_work_items set state='held',attempts=1,last_reason='identity_hold' where batch_id=b and source_sha256=h;
 update public.billy_audit_batches set paused=true,bulk_enabled=true where id=b;
 tok:=public.billy_audit_overlap_inventory(org,usr)->>'token';
 if public.billy_audit_reviewed_source(org,usr,b,'reviewed_preview',d,tok,125001,null)->>'state'<>'budget_blocked' then raise exception 'budget bypass';end if;
 insert into public.billy_intake_jobs(organization_id,created_by,status) values(org,usr,'queued') returning id into job;
 tok:=public.billy_audit_overlap_inventory(org,usr)->>'token';
 if public.billy_audit_reviewed_source(org,usr,b,'reviewed_preview',d,tok,125000,null)->>'state'<>'processing_in_progress' then raise exception 'queue bypass';end if;
 delete from public.billy_intake_jobs where id=job;
 tok:=public.billy_audit_overlap_inventory(org,usr)->>'token';
 r:=public.billy_audit_reviewed_source(org,usr,b,'reviewed_preview',d,tok,125000,null);snap:=r->>'snapshot';
 if r->>'state'<>'reviewed_preview' or exists(select 1 from public.billy_audit_reviewed_source_receipts where batch_id=b)
 then raise exception 'preview failed or wrote %',r;end if;
 if public.billy_audit_reviewed_source(org,usr,b,'reviewed_extend',d,tok,125000,repeat('0',64))->>'state'<>'snapshot_changed' then raise exception 'stale receipt';end if;
 r:=public.billy_audit_reviewed_source(org,usr,b,'reviewed_extend',d,tok,125000,snap);
 if r->>'state'<>'reviewed_extended' or not(select paused from public.billy_audit_batches where id=b) or (select attempts from public.billy_audit_work_items where batch_id=b and source_sha256=h)<>1 then raise exception 'confirmation failed %',r;end if;
 update public.billy_audit_batches set paused=false where id=b;
 r:=public.billy_audit_pipeline(org,usr,b,'claim');l:=(r->'work'->>'lease_id')::uuid;
 if r->>'state'<>'claimed' then raise exception 'lease not claimed %',r;end if;
 if public.billy_audit_pipeline_stage(org,usr,b,h,l,'application/pdf',length(raw),encode(convert_to(raw,'UTF8'),'base64'),'fuel.pdf')->>'state'<>'review_receipt_required' then raise exception 'ordinary stage bypass';end if;
 if public.billy_audit_reviewed_stage(org,usr,b,h,l,'application/pdf',length(raw),encode(convert_to(raw,'UTF8'),'base64'),'fuel.pdf',repeat('0',64),d)->>'state'<>'review_identity_changed' then raise exception 'stale inventory accepted';end if;
 r:=public.billy_audit_reviewed_stage(org,usr,b,h,l,'application/pdf',length(raw),encode(convert_to(raw,'UTF8'),'base64'),'fuel.pdf',tok,d);
 if r->>'state'<>'queued' or not(select paused from public.billy_audit_batches where id=b)
 or not exists(select 1 from public.billy_audit_reviewed_source_evidence where batch_id=b and source_sha256=h and original_bytes=convert_to(raw,'UTF8'))
 or (select manifest from public.billy_audit_pipelines where batch_id=b) is distinct from m
 then raise exception 'reviewed stage failed %',r;end if;
 if public.billy_audit_reviewed_stage(org,usr,b,h,l,'application/pdf',length(raw),encode(convert_to(raw,'UTF8'),'base64'),'fuel.pdf',tok,d)->>'state'<>'already_staged' then raise exception 'idempotency failed';end if;
end $$;
reset role;
do $$ begin
 if has_table_privilege('authenticated','public.billy_audit_reviewed_source_evidence','SELECT')
 or has_table_privilege('service_role','public.billy_audit_reviewed_source_receipts','UPDATE')
 or has_function_privilege('authenticated','public.billy_audit_reviewed_source(uuid,uuid,uuid,text,jsonb,text,integer,text)','EXECUTE')
 then raise exception 'reviewed evidence privilege violation';end if;
end $$;
