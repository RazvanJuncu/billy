-- Fresh monthly snapshot continuation, without modifying old source entries or prior work.
-- The old 2m configure/budget RPC cap remains intact; only an explicitly confirmed
-- continuation can reserve up to 500k additional recorded extraction tokens (2.5m total).
alter table public.billy_audit_pipelines drop constraint billy_audit_pipelines_token_limit_check;
alter table public.billy_audit_pipelines add constraint billy_audit_pipelines_token_limit_check check(token_limit between 100000 and 2500000);
create table public.billy_audit_manifest_revisions (
  id uuid primary key default gen_random_uuid(),
  batch_id uuid not null references public.billy_audit_pipelines(batch_id),
  organization_id uuid not null references public.organizations(id),
  created_by uuid not null,
  created_at timestamptz not null default now(),
  previous_manifest jsonb not null,
  previous_sha256 text not null,
  next_sha256 text not null,
  snapshot text not null,
  admitted_groups jsonb not null,
  previous_budget integer not null,
  next_budget integer not null,
  unique(batch_id,previous_sha256), unique(batch_id,snapshot)
);
alter table public.billy_audit_manifest_revisions enable row level security;
revoke all on public.billy_audit_manifest_revisions from public,anon,authenticated;
grant select,insert on public.billy_audit_manifest_revisions to service_role;
create function public.billy_audit_manifest_continue(p_org uuid,p_user uuid,p_batch uuid,p_action text,p_manifest jsonb,p_groups jsonb,p_inventory text,p_budget integer,p_snapshot text default null)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare b public.billy_audit_batches%rowtype; p public.billy_audit_pipelines%rowtype; g jsonb; s jsonb; r jsonb; h text; ids text[]; actual_ids text[]; normalized jsonb; next_hash text; snap text; n int; old_count int; new_count int;
begin
 if not exists(select 1 from public.organization_memberships m where m.organization_id=p_org and m.user_id=p_user and m.role in ('owner','reviewer')) then return jsonb_build_object('state','forbidden');end if;
 if p_action not in ('manifest_preview','manifest_extend') or jsonb_typeof(p_manifest->'records') is distinct from 'array' or jsonb_typeof(p_groups) is distinct from 'array' then return jsonb_build_object('state','invalid_plan');end if;
 if jsonb_array_length(p_groups) not between 1 and 100 then return jsonb_build_object('state','invalid_plan');end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('billy-audit:'||p_org::text,0));
 select * into b from public.billy_audit_batches where id=p_batch and organization_id=p_org and rolled_back_at is null for update;
 if not found or not b.paused or not b.bulk_enabled then return jsonb_build_object('state','pause_required');end if;
 select * into p from public.billy_audit_pipelines where batch_id=b.id and organization_id=p_org for update;
 if not found then return jsonb_build_object('state','not_configured');end if;
 if exists(select 1 from public.billy_audit_work_items w where w.batch_id=b.id and w.state in ('pending','leased','failed')) then return jsonb_build_object('state','prior_transfers_unfinished');end if;
 if exists(select 1 from public.billy_intake_jobs j where j.organization_id=p_org and j.status='running') then return jsonb_build_object('state','processing_in_progress');end if;
 if p_inventory is null or p_inventory is distinct from (public.billy_audit_overlap_inventory(p_org,p_user)->>'token') then return jsonb_build_object('state','inventory_changed');end if;
 if p_budget is null or p_budget<p.token_limit or p_budget>least(2500000,p.token_limit+500000) then return jsonb_build_object('state','invalid_budget');end if;
 old_count:=jsonb_array_length(p.manifest->'records'); new_count:=jsonb_array_length(p_manifest->'records');
 if p_manifest->>'month' is distinct from b.month or new_count<=old_count or new_count>500 or
   (select count(distinct x->'record'->>'id') from jsonb_array_elements(p_manifest->'records') x)<>new_count or
   exists(select 1 from jsonb_array_elements(p_manifest->'records') x where x->'source'->>'state' is distinct from 'retrieved' or coalesce(x->'source'->>'sha256','') !~ '^[0-9a-f]{64}$' or left(coalesce(x->'record'->>'document_date',''),7)<>b.month) or
   exists(select 1 from jsonb_array_elements(p.manifest->'records') x where not exists(select 1 from jsonb_array_elements(p_manifest->'records') y where y=x)) or
   exists(select 1 from jsonb_array_elements(p_manifest->'records') x where not exists(select 1 from jsonb_array_elements(p.manifest->'records') y where y->'record'->>'id'=x->'record'->>'id') and exists(select 1 from jsonb_array_elements(p.manifest->'records') y where y->'source'->>'sha256'=x->'source'->>'sha256'))
 then return jsonb_build_object('state','not_append_only');end if;
 if (select count(distinct x->>'sha256') from jsonb_array_elements(p_groups) x)<>jsonb_array_length(p_groups) then return jsonb_build_object('state','invalid_plan');end if;
 select jsonb_agg(x order by x->>'sha256') into normalized from jsonb_array_elements(p_groups) x;
 for g in select value from jsonb_array_elements(normalized) loop
   h:=g->>'sha256';
   if coalesce(h,'') !~ '^[0-9a-f]{64}$' or jsonb_typeof(g->'source_ids') is distinct from 'array' or exists(select 1 from jsonb_array_elements(p.manifest->'records') x where x->'source'->>'sha256'=h) then return jsonb_build_object('state','invalid_plan');end if;
   select array_agg(value order by value) into ids from jsonb_array_elements_text(g->'source_ids');
   select array_agg(x->'record'->>'id' order by x->'record'->>'id') into actual_ids from jsonb_array_elements(p_manifest->'records') x where x->'source'->>'sha256'=h;
   if ids is null or cardinality(ids) not between 1 and 10 or ids is distinct from actual_ids or g->>'source_id' is distinct from ids[1] then return jsonb_build_object('state','invalid_plan');end if;
   for s in select value from jsonb_array_elements(p_manifest->'records') where value->'source'->>'sha256'=h loop
     r:=s->'record';
     if s->'source'->>'bytes' is distinct from g->>'bytes' or s->'source'->>'mime' is distinct from g->>'mime' or r->>'status' is distinct from 'reviewed' or coalesce(r->>'document_date','')<=b.cutoff::text or r->>'record_kind' not in ('line_item','payment') or r->>'record_kind' is null or r->>'attached_to' is not null or r->>'duplicate_of' is not null or r->>'duplicate_state'='confirmed' then return jsonb_build_object('state','invalid_plan');end if;
   end loop;
   if exists(select 1 from public.billy_audit_work_items w where w.batch_id=b.id and (w.source_sha256=h or w.source_id=any(ids))) or exists(select 1 from public.billy_audit_sources a where a.organization_id=p_org and (a.source_sha256=h or a.source_ids && ids)) or exists(select 1 from public.document_records d where d.organization_id=p_org and d.source_sha256=h) or exists(select 1 from public.billy_intake_jobs j where j.organization_id=p_org and j.source_sha256=h) or exists(select 1 from public.billy_background_jobs j where j.organization_id=p_org and j.source_sha256=h) then return jsonb_build_object('state','identity_changed');end if;
 end loop;
 next_hash:=encode(sha256(convert_to(p_manifest::text,'UTF8')),'hex');
 snap:=encode(sha256(convert_to(jsonb_build_array(b.id,p_user,p.manifest_sha256,next_hash,p_inventory,normalized,p_budget)::text,'UTF8')),'hex');
 if p_action='manifest_preview' then return jsonb_build_object('state','manifest_preview','snapshot',snap,'count',jsonb_array_length(normalized),'groups',normalized,'previous_count',old_count,'new_count',new_count,'token_limit',p_budget);end if;
 if p_snapshot is distinct from snap then return jsonb_build_object('state','snapshot_changed');end if;
 insert into public.billy_audit_manifest_revisions(batch_id,organization_id,created_by,previous_manifest,previous_sha256,next_sha256,snapshot,admitted_groups,previous_budget,next_budget) values(b.id,p_org,p_user,p.manifest,p.manifest_sha256,next_hash,snap,normalized,p.token_limit,p_budget);
 update public.billy_audit_pipelines set manifest=p_manifest,manifest_sha256=next_hash,token_limit=p_budget where batch_id=b.id;
 select coalesce(max(priority),0) into n from public.billy_audit_work_items where batch_id=b.id;
 for g in select value from jsonb_array_elements(normalized) loop
   n:=n+1;
   insert into public.billy_audit_work_items(batch_id,organization_id,source_sha256,source_id,source_bytes,source_mime,priority) values(b.id,p_org,g->>'sha256',g->>'source_id',(g->>'bytes')::integer,g->>'mime',n);
 end loop;
 return jsonb_build_object('state','manifest_extended','count',jsonb_array_length(normalized),'manifest_sha256',next_hash,'snapshot',snap,'token_limit',p_budget);
end $$;
revoke all on function public.billy_audit_manifest_continue(uuid,uuid,uuid,text,jsonb,jsonb,text,integer,text) from public,anon,authenticated;
grant execute on function public.billy_audit_manifest_continue(uuid,uuid,uuid,text,jsonb,jsonb,text,integer,text) to service_role;
