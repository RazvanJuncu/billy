-- Append-only continuation of an already configured, paused monthly pipeline.
-- No document, job, prior work item or manifest is mutated by this RPC.
create table public.billy_audit_continuation_receipts (
  id uuid primary key default gen_random_uuid(),
  batch_id uuid not null references public.billy_audit_pipelines(batch_id),
  organization_id uuid not null references public.organizations(id),
  created_by uuid not null,
  created_at timestamptz not null default now(),
  snapshot text not null,
  groups jsonb not null,
  unique(batch_id,snapshot)
);
alter table public.billy_audit_continuation_receipts enable row level security;
revoke all on public.billy_audit_continuation_receipts from public,anon,authenticated;
grant select,insert on public.billy_audit_continuation_receipts to service_role;
create function public.billy_audit_fuel_continuation(
 p_org uuid,p_user uuid,p_batch uuid,p_action text,p_groups jsonb,p_snapshot text default null
) returns jsonb language plpgsql security invoker set search_path='' as $$
declare b public.billy_audit_batches%rowtype; p public.billy_audit_pipelines%rowtype;
 g jsonb; s jsonb; r jsonb; ref text; snapshot text; n int; h text; sid text; normalized jsonb;
begin
 if not exists(select 1 from public.organization_memberships m where m.organization_id=p_org and m.user_id=p_user and m.role in ('owner','reviewer'))
 then return jsonb_build_object('state','forbidden');end if;
 if p_action not in ('fuel_preview','fuel_extend') or jsonb_typeof(p_groups) is distinct from 'array' or jsonb_array_length(p_groups)>500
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
 if jsonb_array_length(p_groups)=0 then return jsonb_build_object('state','no_candidates','count',0);end if;
 if (select count(distinct x->>'sha256') from jsonb_array_elements(p_groups) x)<>jsonb_array_length(p_groups)
 or (select count(distinct x->>'source_id') from jsonb_array_elements(p_groups) x)<>jsonb_array_length(p_groups)
 then return jsonb_build_object('state','invalid_plan');end if;
 select jsonb_agg(x order by x->>'sha256') into normalized from jsonb_array_elements(p_groups) x;
 for g in select value from jsonb_array_elements(normalized) loop
   h:=g->>'sha256'; sid:=g->>'source_id';
   select value into s from jsonb_array_elements(p.manifest->'records') where value->'source'->>'sha256'=h and value->'record'->>'id'=sid;
   if not found or (select count(*) from jsonb_array_elements(p.manifest->'records') x where x->'source'->>'sha256'=h)<>1
     or s->'source'->>'bytes' is distinct from g->>'bytes' or s->'source'->>'mime' is distinct from g->>'mime'
   then return jsonb_build_object('state','invalid_plan');end if;
   r:=s->'record'; ref:=regexp_replace(lower(coalesce(r->>'invoice_number','')),'[^a-z0-9]','','g');
   if r->>'category' is distinct from 'fuel' or lower(r->>'applied_profile') is distinct from 'fueling'
     or r->>'record_kind' is distinct from 'line_item' or r->>'status' is distinct from 'reviewed'
     or coalesce(trim(r->>'amount'),'')<>'' or coalesce(trim(r->>'currency'),'')<>''
     or length(regexp_replace(lower(coalesce(r->>'vendor','')),'[^a-z0-9]','','g'))<3 or length(ref)<5
     or coalesce(r->>'registration','') !~ '^[A-Z]{1,3}-[A-Z0-9]{2,6}$' or coalesce(r->>'airport_icao','') !~ '^[A-Z]{4}$'
     or coalesce(r->>'document_date','')<=b.cutoff::text or coalesce(r->>'attached_to','')<>'' or coalesce(r->>'duplicate_of','')<>'' or r->>'duplicate_state'='confirmed'
     or (coalesce(r->>'service_date','')<>'' and r->>'service_date' is distinct from r->>'document_date')
   then return jsonb_build_object('state','invalid_plan');end if;
   if exists(select 1 from jsonb_array_elements(p.manifest->'records') x
     cross join lateral (select regexp_replace(lower(coalesce(x->'record'->>'invoice_number','')),'[^a-z0-9]','','g') v) y
     where x->'record'->>'id'<>sid and length(y.v)>=5 and (right(ref,length(y.v))=y.v or right(y.v,length(ref))=ref))
     or exists(select 1 from public.billy_audit_work_items w where w.batch_id=b.id and (w.source_sha256=h or w.source_id=sid))
     or exists(select 1 from public.billy_audit_sources a where a.organization_id=p_org and (a.source_sha256=h or sid=any(a.source_ids)))
     or exists(select 1 from public.document_records d where d.organization_id=p_org and d.source_sha256=h)
     or exists(select 1 from public.document_records d
       cross join lateral (values(d.extracted_data),(d.reviewed_data)) x(data)
       cross join lateral (values(x.data->>'invoice_number'),(x.data->>'release_number'),(x.data->>'transaction_reference'),(x.data->>'pos_transaction_number'),(x.data->>'service_reference'),(x.data->>'ticket_reference')) z(raw)
       cross join lateral (select regexp_replace(lower(coalesce(z.raw,'')),'[^a-z0-9]','','g') v) y
       where d.organization_id=p_org and length(y.v)>=5 and (right(ref,length(y.v))=y.v or right(y.v,length(ref))=ref))
     or exists(select 1 from public.billy_intake_jobs j where j.organization_id=p_org and j.source_sha256=h)
     or exists(select 1 from public.billy_background_jobs j where j.organization_id=p_org and j.source_sha256=h)
   then return jsonb_build_object('state','identity_changed');end if;
 end loop;
 snapshot:=encode(sha256(convert_to(jsonb_build_object('batch',b.id,'manifest',p.manifest_sha256,'groups',normalized)::text,'UTF8')),'hex');
 if p_action='fuel_preview' then return jsonb_build_object('state','fuel_preview','snapshot',snapshot,'count',jsonb_array_length(normalized),'groups',normalized);end if;
 if p_snapshot is distinct from snapshot then return jsonb_build_object('state','snapshot_changed');end if;
 select coalesce(max(priority),0) into n from public.billy_audit_work_items where batch_id=b.id;
 for g in select value from jsonb_array_elements(normalized) loop
   n:=n+1;
   insert into public.billy_audit_work_items(batch_id,organization_id,source_sha256,source_id,source_bytes,source_mime,priority)
   values(b.id,p_org,g->>'sha256',g->>'source_id',(g->>'bytes')::integer,g->>'mime',n);
 end loop;
 insert into public.billy_audit_continuation_receipts(batch_id,organization_id,created_by,snapshot,groups) values(b.id,p_org,p_user,snapshot,normalized);
 return jsonb_build_object('state','fuel_extended','count',jsonb_array_length(normalized),'snapshot',snapshot);
end $$;
revoke all on function public.billy_audit_fuel_continuation(uuid,uuid,uuid,text,jsonb,text) from public,anon,authenticated;
grant execute on function public.billy_audit_fuel_continuation(uuid,uuid,uuid,text,jsonb,text) to service_role;
