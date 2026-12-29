-- Reviewed, append-only pre-cutoff continuation. Only the authenticated edge
-- computes candidates. The original cutoff and stored manifest remain unchanged.
-- No data is transferred by preview/extension; the ordinary lease and worker
-- controls remain in force. A live inventory token closes stale-plan windows.
create function public.billy_audit_overlap_inventory(p_org uuid,p_user uuid)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare token text;
begin
 if not exists(select 1 from public.organization_memberships m where m.organization_id=p_org and m.user_id=p_user and m.role in ('owner','reviewer'))
 then return jsonb_build_object('state','forbidden');end if;
 select encode(sha256(convert_to(jsonb_build_array(
   (select coalesce(jsonb_agg(jsonb_build_array(id,state,source_sha256,parent_document_id,extracted_data,reviewed_data) order by id),'[]') from public.document_records where organization_id=p_org),
   (select coalesce(jsonb_agg(jsonb_build_array(id,status,source_sha256,batch_id,nested_parent_id) order by id),'[]') from public.billy_intake_jobs where organization_id=p_org),
   (select coalesce(jsonb_agg(jsonb_build_array(id,source_sha256,parent_id) order by id),'[]') from public.billy_background_jobs where organization_id=p_org),
   (select coalesce(jsonb_agg(jsonb_build_array(source_sha256,source_ids,job_id,migration_batch_id) order by source_sha256),'[]') from public.billy_audit_sources where organization_id=p_org)
 )::text,'UTF8')),'hex') into token;
 return jsonb_build_object('state','inventory','token',token);
end $$;
revoke all on function public.billy_audit_overlap_inventory(uuid,uuid) from public,anon,authenticated;
grant execute on function public.billy_audit_overlap_inventory(uuid,uuid) to service_role;

create function public.billy_audit_overlap_continuation(
 p_org uuid,p_user uuid,p_batch uuid,p_action text,p_groups jsonb,p_inventory text,p_snapshot text default null
) returns jsonb language plpgsql security invoker set search_path='' as $$
declare b public.billy_audit_batches%rowtype; p public.billy_audit_pipelines%rowtype;
 g jsonb; s jsonb; r jsonb; snapshot text; n int; h text; ids text[]; actual_ids text[]; normalized jsonb;
begin
 if not exists(select 1 from public.organization_memberships m where m.organization_id=p_org and m.user_id=p_user and m.role in ('owner','reviewer'))
 then return jsonb_build_object('state','forbidden');end if;
 if p_action not in ('overlap_preview','overlap_extend') or jsonb_typeof(p_groups) is distinct from 'array' or jsonb_array_length(p_groups)>100
 then return jsonb_build_object('state','invalid_plan');end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('billy-audit:'||p_org::text,0));
 select * into b from public.billy_audit_batches where id=p_batch and organization_id=p_org and rolled_back_at is null for update;
 if not found or not b.paused or not b.bulk_enabled then return jsonb_build_object('state','pause_required');end if;
 select * into p from public.billy_audit_pipelines where batch_id=b.id and organization_id=p_org for update;
 if not found then return jsonb_build_object('state','not_configured');end if;
 if exists(select 1 from public.billy_audit_work_items w where w.batch_id=b.id and w.state in ('pending','leased','failed'))
 then return jsonb_build_object('state','prior_transfers_unfinished');end if;
 if exists(select 1 from public.billy_intake_jobs j where j.organization_id=p_org and j.status='running')
 then return jsonb_build_object('state','processing_in_progress');end if;
 if exists(select 1 from jsonb_array_elements(p.manifest->'records') x where x->'source'->>'state' is distinct from 'retrieved')
 then return jsonb_build_object('state','incomplete_manifest');end if;
 if p_inventory is null or p_inventory is distinct from (public.billy_audit_overlap_inventory(p_org,p_user)->>'token')
 then return jsonb_build_object('state','inventory_changed');end if;
 if jsonb_array_length(p_groups)=0 then return jsonb_build_object('state','no_candidates','count',0);end if;
 if (select count(distinct x->>'sha256') from jsonb_array_elements(p_groups) x)<>jsonb_array_length(p_groups)
 then return jsonb_build_object('state','invalid_plan');end if;
 select jsonb_agg(x order by x->>'sha256') into normalized from jsonb_array_elements(p_groups) x;
 for g in select value from jsonb_array_elements(normalized) loop
   h:=g->>'sha256';
   if g->>'kind' is distinct from 'reviewed_overlap' or coalesce(h,'') !~ '^[0-9a-f]{64}$' or jsonb_typeof(g->'source_ids') is distinct from 'array'
   then return jsonb_build_object('state','invalid_plan');end if;
   select array_agg(value order by value) into ids from jsonb_array_elements_text(g->'source_ids');
   select array_agg(x->'record'->>'id' order by x->'record'->>'id') into actual_ids from jsonb_array_elements(p.manifest->'records') x where x->'source'->>'sha256'=h;
   if ids is null or cardinality(ids) not between 1 and 10 or ids is distinct from actual_ids or g->>'source_id' is distinct from ids[1]
   then return jsonb_build_object('state','invalid_plan');end if;
   if not exists(select 1 from jsonb_array_elements(p.manifest->'records') x where x->'source'->>'sha256'=h and coalesce(x->'record'->>'document_date','')<=b.cutoff::text)
   then return jsonb_build_object('state','invalid_plan');end if;
   for s in select value from jsonb_array_elements(p.manifest->'records') where value->'source'->>'sha256'=h loop
     r:=s->'record';
     if s->'source'->>'bytes' is distinct from g->>'bytes' or s->'source'->>'mime' is distinct from g->>'mime'
       or r->>'status' is distinct from 'reviewed' or left(coalesce(r->>'document_date',''),7)<>b.month
       or r->>'record_kind' not in ('line_item','payment') or r->>'record_kind' is null
       or r->>'attached_to' is not null or r->>'duplicate_of' is not null or r->>'duplicate_state'='confirmed'
     then return jsonb_build_object('state','invalid_plan');end if;
   end loop;
   if exists(select 1 from public.billy_audit_work_items w where w.batch_id=b.id and (w.source_sha256=h or w.source_id=any(ids)))
     or exists(select 1 from public.billy_audit_sources a where a.organization_id=p_org and (a.source_sha256=h or a.source_ids && ids))
     or exists(select 1 from public.document_records d where d.organization_id=p_org and d.source_sha256=h)
     or exists(select 1 from public.billy_intake_jobs j where j.organization_id=p_org and j.source_sha256=h)
     or exists(select 1 from public.billy_background_jobs j where j.organization_id=p_org and j.source_sha256=h)
   then return jsonb_build_object('state','identity_changed');end if;
 end loop;
 snapshot:=encode(sha256(convert_to(jsonb_build_object('batch',b.id,'manifest',p.manifest_sha256,'user',p_user,'inventory',p_inventory,'groups',normalized)::text,'UTF8')),'hex');
 if p_action='overlap_preview' then return jsonb_build_object('state','overlap_preview','snapshot',snapshot,'count',jsonb_array_length(normalized),'groups',normalized);end if;
 if p_snapshot is distinct from snapshot then return jsonb_build_object('state','snapshot_changed');end if;
 select coalesce(max(priority),0) into n from public.billy_audit_work_items where batch_id=b.id;
 for g in select value from jsonb_array_elements(normalized) loop
   n:=n+1;
   insert into public.billy_audit_work_items(batch_id,organization_id,source_sha256,source_id,source_bytes,source_mime,priority)
   values(b.id,p_org,g->>'sha256',g->>'source_id',(g->>'bytes')::integer,g->>'mime',n);
 end loop;
 insert into public.billy_audit_continuation_receipts(batch_id,organization_id,created_by,snapshot,groups) values(b.id,p_org,p_user,snapshot,normalized);
 return jsonb_build_object('state','overlap_extended','count',jsonb_array_length(normalized),'snapshot',snapshot);
end $$;
revoke all on function public.billy_audit_overlap_continuation(uuid,uuid,uuid,text,jsonb,text,text) from public,anon,authenticated;
grant execute on function public.billy_audit_overlap_continuation(uuid,uuid,uuid,text,jsonb,text,text) to service_role;

create function public.billy_audit_overlap_stage(p_org uuid,p_user uuid,p_batch uuid,p_hash text,p_lease uuid,
 p_mime text,p_bytes integer,p_b64 text,p_filename text,p_inventory text)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare b public.billy_audit_batches%rowtype; p public.billy_audit_pipelines%rowtype; w public.billy_audit_work_items%rowtype;
 refs jsonb; result jsonb;
begin
 if not exists(select 1 from public.organization_memberships m where m.organization_id=p_org and m.user_id=p_user and m.role in ('owner','reviewer'))
 then return jsonb_build_object('state','forbidden');end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('billy-audit:'||p_org::text,0));
 select * into b from public.billy_audit_batches where id=p_batch and organization_id=p_org and rolled_back_at is null for update;
 if not found or b.paused then return jsonb_build_object('state','batch_unavailable');end if;
 select * into p from public.billy_audit_pipelines where batch_id=b.id and organization_id=p_org;
 if not found then return jsonb_build_object('state','batch_unavailable');end if;
 select * into w from public.billy_audit_work_items where batch_id=b.id and source_sha256=p_hash for update;
 if not found then return jsonb_build_object('state','unknown_source');end if;
 if w.state='staged' and w.job_id is not null then return jsonb_build_object('state','already_staged','job_id',w.job_id);end if;
 if w.state<>'leased' or w.lease_id is distinct from p_lease or w.lease_until<=now() then return jsonb_build_object('state','lease_changed');end if;
 if w.source_mime is distinct from p_mime or w.source_bytes is distinct from p_bytes then return jsonb_build_object('state','invalid');end if;
 if not b.bulk_enabled and (select count(*) from public.billy_audit_sources where migration_batch_id=b.id)>=3
 then return jsonb_build_object('state','canary_limit');end if;
 select jsonb_agg(value->'record') into refs from jsonb_array_elements(p.manifest->'records') where value->'source'->>'sha256'=p_hash;
 if refs is null or not exists(select 1 from jsonb_array_elements(refs) r where coalesce(r->>'document_date','')<=b.cutoff::text)
 then return jsonb_build_object('state','cutoff_hold');end if;
 if not b.bulk_enabled or not exists(select 1 from public.billy_audit_continuation_receipts c
    cross join lateral jsonb_array_elements(c.groups) g
    where c.batch_id=b.id and c.organization_id=p_org and g->>'kind'='reviewed_overlap' and g->>'sha256'=p_hash
      and g->>'source_id'=w.source_id and g->>'bytes'=p_bytes::text and g->>'mime'=p_mime
      and (select array_agg(value order by value) from jsonb_array_elements_text(g->'source_ids'))=
          (select array_agg(r->>'id' order by r->>'id') from jsonb_array_elements(refs) r))
 then return jsonb_build_object('state','cutoff_hold');end if;
 if p_inventory is null or p_inventory is distinct from (public.billy_audit_overlap_inventory(p_org,p_user)->>'token')
 then return jsonb_build_object('state','inventory_changed');end if;
 result:=public.billy_audit_stage_source(p_org,p_user,p_hash,p_mime,p_bytes,p_b64,p_filename,b.month,refs);
 if result->>'state'='queued' then
   update public.billy_audit_sources set migration_batch_id=b.id where organization_id=p_org and source_sha256=p_hash and job_id=(result->>'job_id')::uuid;
 elsif result->>'state'='already_staged' and not exists(select 1 from public.billy_audit_sources where organization_id=p_org and source_sha256=p_hash and migration_batch_id=b.id) then
   return jsonb_build_object('state','identity_conflict');
 end if;
 if result->>'state' in ('queued','already_staged') then
   update public.billy_audit_work_items set state='staged',job_id=(result->>'job_id')::uuid,lease_id=null,lease_until=null,last_reason=null,updated_at=now()
     where batch_id=b.id and source_sha256=p_hash;
 end if;
 return result;
end $$;
revoke all on function public.billy_audit_overlap_stage(uuid,uuid,uuid,text,uuid,text,integer,text,text,text) from public,anon,authenticated;
grant execute on function public.billy_audit_overlap_stage(uuid,uuid,uuid,text,uuid,text,integer,text,text,text) to service_role;

