-- Development proposal: apply only after isolated SQL integration tests and authorization.
-- No data migration. Private append-only decisions and verified original bytes.
create table public.billy_audit_reviewed_source_receipts (
 organization_id uuid not null references public.organizations(id),
 batch_id uuid not null references public.billy_audit_pipelines(batch_id),
 source_sha256 text not null check(source_sha256 ~ '^[0-9a-f]{64}$'),
 created_by uuid not null, created_at timestamptz not null default now(),
 expires_at timestamptz not null default (now()+interval '60 minutes'),
 manifest_sha256 text not null, inventory_token text not null, snapshot text not null,
 decision jsonb not null, baseline_tokens bigint not null, token_ceiling bigint not null,
 primary key(batch_id,source_sha256), unique(organization_id,source_sha256)
);
create table public.billy_audit_reviewed_source_evidence (
 batch_id uuid not null, source_sha256 text not null,
 organization_id uuid not null references public.organizations(id),
 original_bytes bytea not null check(octet_length(original_bytes) between 1 and 10485760),
 mime text not null, retained_at timestamptz not null default now(),
 job_id uuid not null,
 primary key(batch_id,source_sha256),
 foreign key(batch_id,source_sha256) references public.billy_audit_reviewed_source_receipts(batch_id,source_sha256),
 check(encode(sha256(original_bytes),'hex')=source_sha256)
);
alter table public.billy_audit_reviewed_source_receipts enable row level security;
alter table public.billy_audit_reviewed_source_evidence enable row level security;
revoke all on public.billy_audit_reviewed_source_receipts,public.billy_audit_reviewed_source_evidence from public,anon,authenticated,service_role;
grant select,insert on public.billy_audit_reviewed_source_receipts,public.billy_audit_reviewed_source_evidence to service_role;
-- Both transactions recheck queue and cumulative token reserve inside the same
-- admission lock. Measured recorded tokens are not a provider billing cap.
create function public.billy_audit_reviewed_gate(p_org uuid,p_batch uuid,p_ceiling bigint)
returns text language plpgsql security invoker set search_path='' as $$
declare tokens bigint; lim bigint;
begin
 select token_limit into lim from public.billy_audit_pipelines where batch_id=p_batch and organization_id=p_org;
 if not found or p_ceiling is null or p_ceiling>lim then return 'budget_blocked';end if;
 if exists(select 1 from public.billy_intake_jobs where organization_id=p_org and status in ('queued','running'))
   or exists(select 1 from public.billy_background_jobs where organization_id=p_org and status in ('queued','running'))
 then return 'processing_in_progress';end if;
 select coalesce(sum(case when r.token_usage->>'total_tokens' ~ '^[0-9]{1,12}$' then (r.token_usage->>'total_tokens')::bigint else 0 end),0)
 into tokens from public.document_records r where r.organization_id=p_org and r.id in(select id from public.billy_audit_batch_family(p_org,p_batch));
 if tokens+42000>p_ceiling then return 'budget_blocked';end if;
 if exists(select 1 from public.billy_audit_reviewed_source_evidence e
   join public.billy_audit_batch_family(p_org,p_batch) f on f.root_id=e.job_id
   join public.billy_intake_jobs j on j.id=f.id
   where e.batch_id=p_batch and e.organization_id=p_org and j.status not in ('ready','split','done'))
 or exists(select 1 from public.billy_audit_reviewed_source_evidence e where e.batch_id=p_batch and e.organization_id=p_org
    and not exists(select 1 from public.billy_intake_jobs j where j.id=e.job_id and j.organization_id=p_org))
 then return 'prior_review_attention';end if;
 return null;
end $$;
revoke all on function public.billy_audit_reviewed_gate(uuid,uuid,bigint) from public,anon,authenticated;
grant execute on function public.billy_audit_reviewed_gate(uuid,uuid,bigint) to service_role;

create function public.billy_audit_reviewed_source(p_org uuid,p_user uuid,p_batch uuid,p_action text,p_decision jsonb,
 p_inventory text,p_budget integer,p_snapshot text)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare b public.billy_audit_batches%rowtype; p public.billy_audit_pipelines%rowtype; w public.billy_audit_work_items%rowtype;
 r jsonb; x jsonb; h text:=p_decision->>'sha256'; snap text; baseline bigint; n int; blocker text; work_exists boolean;
begin
 if not exists(select 1 from public.organization_memberships where organization_id=p_org and user_id=p_user and role in ('owner','reviewer'))
 then return jsonb_build_object('state','forbidden');end if;
 if p_action not in ('reviewed_preview','reviewed_extend') or coalesce(h,'') !~ '^[0-9a-f]{64}$'
 or p_decision->>'kind' is distinct from 'reviewed_operational_fuel' or p_decision->'evidence'->>'attested' is distinct from 'true'
 then return jsonb_build_object('state','invalid_plan');end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('billy-audit:'||p_org::text,0));
 select * into b from public.billy_audit_batches where organization_id=p_org and id=p_batch and rolled_back_at is null for update;
 if not found or not b.paused or not b.bulk_enabled then return jsonb_build_object('state','pause_required');end if;
 select * into p from public.billy_audit_pipelines where organization_id=p_org and batch_id=p_batch for update;
 if not found then return jsonb_build_object('state','not_configured');end if;
 if p_inventory is null or p_inventory is distinct from (public.billy_audit_overlap_inventory(p_org,p_user)->>'token')
 then return jsonb_build_object('state','inventory_changed');end if;
 if exists(select 1 from jsonb_array_elements(p.manifest->'records') t where t->'source'->>'state' is distinct from 'retrieved')
 or (select count(*) from jsonb_array_elements(p.manifest->'records') t where t->'source'->>'sha256'=h)<>1 then return jsonb_build_object('state','invalid_plan');end if;
 select value into x from jsonb_array_elements(p.manifest->'records') where value->'source'->>'sha256'=h;
 r:=x->'record';
 if r->>'id' is distinct from p_decision->>'source_id' or p_decision->'source_ids' is distinct from jsonb_build_array(r->>'id')
 or x->'source'->>'bytes' is distinct from p_decision->>'bytes' or x->'source'->>'mime' is distinct from p_decision->>'mime'
 or r->>'status' is distinct from 'reviewed' or r->>'category' is distinct from 'fuel' or lower(r->>'applied_profile') is distinct from 'fueling'
 or r->>'record_kind' is distinct from 'line_item' or left(coalesce(r->>'document_date',''),7)<>b.month or r->>'document_date'<=b.cutoff::text
 or nullif(btrim(r->>'amount'),'') is not null or nullif(btrim(r->>'currency'),'') is not null
 or r->>'attached_to' is not null or r->>'duplicate_of' is not null or r->>'duplicate_state'='confirmed'
 then return jsonb_build_object('state','invalid_plan');end if;
 if exists(select 1 from public.billy_audit_reviewed_source_receipts where organization_id=p_org and (source_sha256=h or decision->'evidence'->'alias_hashes' ? h))
 or exists(select 1 from public.billy_audit_sources a where a.organization_id=p_org and (a.source_sha256=h or r->>'id'=any(a.source_ids)))
 or exists(select 1 from public.document_records where organization_id=p_org and source_sha256=h)
 or exists(select 1 from public.billy_intake_jobs where organization_id=p_org and source_sha256=h)
 or exists(select 1 from public.billy_background_jobs where organization_id=p_org and source_sha256=h)
 then return jsonb_build_object('state','identity_conflict');end if;
 -- Alias receipts/work must not be independently admissible.
 if exists(select 1 from public.billy_audit_work_items where batch_id=p_batch and
   (state in ('pending','leased','failed') or (source_sha256<>h and source_id=r->>'id') or
   (source_sha256 in(select value from jsonb_array_elements_text(p_decision->'evidence'->'alias_hashes')) and state<>'held')))
 then return jsonb_build_object('state','prior_transfers_unfinished');end if;
 select * into w from public.billy_audit_work_items where batch_id=p_batch and source_sha256=h for update;
 work_exists:=found;
 if work_exists and (w.state<>'held' or w.last_reason is distinct from 'identity_hold' or w.job_id is not null or w.attempts>=3
 or w.source_id is distinct from r->>'id' or w.source_bytes::text is distinct from x->'source'->>'bytes'
 or w.source_mime is distinct from x->'source'->>'mime') then return jsonb_build_object('state','work_changed');end if;
 select count(*),min(baseline_tokens) into n,baseline from public.billy_audit_reviewed_source_receipts where batch_id=p_batch;
 if n>=3 then return jsonb_build_object('state','canary_limit');end if;
 if exists(select 1 from public.billy_audit_reviewed_source_receipts c where c.batch_id=p_batch and not exists(
   select 1 from public.billy_audit_reviewed_source_evidence e where e.batch_id=c.batch_id and e.source_sha256=c.source_sha256))
 then return jsonb_build_object('state','prior_review_unfinished');end if;
 if baseline is null then
 select coalesce(sum(case when token_usage->>'total_tokens' ~ '^[0-9]{1,12}$' then (token_usage->>'total_tokens')::bigint else 0 end),0)
 into baseline from public.document_records where organization_id=p_org and id in(select id from public.billy_audit_batch_family(p_org,p_batch));
 end if;
 if p_budget is null or p_budget>baseline+125000 or exists(select 1 from public.billy_audit_reviewed_source_receipts where batch_id=p_batch and token_ceiling<p_budget) then return jsonb_build_object('state','budget_blocked');end if;
 blocker:=public.billy_audit_reviewed_gate(p_org,p_batch,p_budget);
 if blocker is not null then return jsonb_build_object('state',blocker);end if;
 snap:=encode(sha256(convert_to(jsonb_build_array(p_batch,p_user,p.manifest_sha256,p_inventory,p_decision,p_budget,baseline,n,to_jsonb(w))::text,'UTF8')),'hex');
 if p_action='reviewed_preview' then return jsonb_build_object('state','reviewed_preview','snapshot',snap,'decision',p_decision,'baseline_tokens',baseline,'token_ceiling',p_budget,'canary_used',n);end if;
 if p_snapshot is distinct from snap then return jsonb_build_object('state','snapshot_changed');end if;
 insert into public.billy_audit_reviewed_source_receipts(organization_id,batch_id,source_sha256,created_by,manifest_sha256,inventory_token,snapshot,decision,baseline_tokens,token_ceiling)
 values(p_org,p_batch,h,p_user,p.manifest_sha256,p_inventory,snap,p_decision,baseline,p_budget);
 if work_exists then
 update public.billy_audit_work_items set state='pending',retry_after=now(),updated_at=now(),lease_id=null,lease_until=null
 where batch_id=p_batch and source_sha256=h;
 else
 insert into public.billy_audit_work_items(batch_id,organization_id,source_sha256,source_id,source_bytes,source_mime,priority)
 values(p_batch,p_org,h,r->>'id',(x->'source'->>'bytes')::integer,x->'source'->>'mime',
 (select coalesce(max(priority),0)+1 from public.billy_audit_work_items where batch_id=p_batch));
 end if;
 return jsonb_build_object('state','reviewed_extended','snapshot',snap,'sha256',h,'paused',true);
end $$;
revoke all on function public.billy_audit_reviewed_source(uuid,uuid,uuid,text,jsonb,text,integer,text) from public,anon,authenticated;
grant execute on function public.billy_audit_reviewed_source(uuid,uuid,uuid,text,jsonb,text,integer,text) to service_role;

create function public.billy_audit_reviewed_stage(p_org uuid,p_user uuid,p_batch uuid,p_hash text,p_lease uuid,
 p_mime text,p_bytes integer,p_b64 text,p_filename text,p_inventory text,p_decision jsonb)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare b public.billy_audit_batches%rowtype; p public.billy_audit_pipelines%rowtype;
 c public.billy_audit_reviewed_source_receipts%rowtype; w public.billy_audit_work_items%rowtype; refs jsonb; result jsonb; blocker text; raw bytea;
begin
 if not exists(select 1 from public.organization_memberships where organization_id=p_org and user_id=p_user and role in ('owner','reviewer'))
 then return jsonb_build_object('state','forbidden');end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('billy-audit:'||p_org::text,0));
 select * into b from public.billy_audit_batches where id=p_batch and organization_id=p_org and rolled_back_at is null for update;
 if not found then return jsonb_build_object('state','batch_unavailable');end if;
 select * into c from public.billy_audit_reviewed_source_receipts where batch_id=p_batch and organization_id=p_org and source_sha256=p_hash;
 if not found then return jsonb_build_object('state','review_receipt_required');end if;
 select * into w from public.billy_audit_work_items where batch_id=p_batch and organization_id=p_org and source_sha256=p_hash for update;
 if not found then return jsonb_build_object('state','unknown_source');end if;
 if w.state='staged' and exists(select 1 from public.billy_audit_reviewed_source_evidence where batch_id=p_batch and source_sha256=p_hash and job_id=w.job_id)
 then return jsonb_build_object('state','already_staged','job_id',w.job_id);end if;
 if b.paused or not b.bulk_enabled or c.expires_at<=now() or c.created_by<>p_user then return jsonb_build_object('state','review_receipt_unavailable');end if;
 select * into p from public.billy_audit_pipelines where batch_id=p_batch and organization_id=p_org;
 if not found or p.manifest_sha256 is distinct from c.manifest_sha256 or p_decision is distinct from c.decision or p_inventory is distinct from c.inventory_token
 or p_inventory is distinct from (public.billy_audit_overlap_inventory(p_org,p_user)->>'token')
 then return jsonb_build_object('state','review_identity_changed');end if;
 if w.state<>'leased' or w.lease_id is distinct from p_lease or w.lease_until<=now() or w.source_mime is distinct from p_mime
 or w.source_bytes is distinct from p_bytes or w.source_id is distinct from c.decision->>'source_id'
 then return jsonb_build_object('state','lease_changed');end if;
 if exists(select 1 from public.billy_audit_work_items where batch_id=p_batch and source_sha256<>p_hash and state in ('pending','leased','failed'))
 then return jsonb_build_object('state','prior_transfers_unfinished');end if;
 blocker:=public.billy_audit_reviewed_gate(p_org,p_batch,c.token_ceiling);
 if blocker is not null then return jsonb_build_object('state',blocker);end if;
 raw:=decode(p_b64,'base64');
 if octet_length(raw)<>p_bytes or encode(sha256(raw),'hex')<>p_hash then return jsonb_build_object('state','source_changed');end if;
 select jsonb_agg(value->'record') into refs from jsonb_array_elements(p.manifest->'records') where value->'source'->>'sha256'=p_hash;
 if jsonb_array_length(refs) is distinct from 1 then return jsonb_build_object('state','source_changed');end if;
 result:=public.billy_audit_stage_source(p_org,p_user,p_hash,p_mime,p_bytes,p_b64,p_filename,b.month,refs);
 if result->>'state' is distinct from 'queued' then return jsonb_build_object('state','identity_conflict');end if;
 insert into public.billy_audit_reviewed_source_evidence(batch_id,organization_id,source_sha256,original_bytes,mime,job_id)
 values(p_batch,p_org,p_hash,raw,p_mime,(result->>'job_id')::uuid);
 update public.billy_audit_sources set migration_batch_id=b.id where organization_id=p_org and source_sha256=p_hash and job_id=(result->>'job_id')::uuid;
 update public.billy_audit_work_items set state='staged',job_id=(result->>'job_id')::uuid,lease_id=null,lease_until=null,last_reason=null,updated_at=now()
 where batch_id=p_batch and source_sha256=p_hash;
 update public.billy_audit_batches set paused=true where id=p_batch and organization_id=p_org;
 return result;
end $$;
revoke all on function public.billy_audit_reviewed_stage(uuid,uuid,uuid,text,uuid,text,integer,text,text,text,jsonb) from public,anon,authenticated;
grant execute on function public.billy_audit_reviewed_stage(uuid,uuid,uuid,text,uuid,text,integer,text,text,text,jsonb) to service_role;

-- Block legacy pipeline/overlap staging from using a receipt or its excluded aliases.
-- Keep existing RPC code intact; wrappers preserve normal authorization and semantics.
alter function public.billy_audit_pipeline_stage(uuid,uuid,uuid,text,uuid,text,integer,text,text) rename to billy_audit_pipeline_stage_ordinary;
alter function public.billy_audit_overlap_stage(uuid,uuid,uuid,text,uuid,text,integer,text,text,text) rename to billy_audit_overlap_stage_ordinary;
create function public.billy_audit_pipeline_stage(p_org uuid,p_user uuid,p_batch uuid,p_hash text,p_lease uuid,p_mime text,p_bytes integer,p_b64 text,p_filename text)
returns jsonb language plpgsql security invoker set search_path='' as $$
begin
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('billy-audit:'||p_org::text,0));
 if exists(select 1 from public.billy_audit_reviewed_source_receipts where organization_id=p_org and
 (source_sha256=p_hash or decision->'evidence'->'alias_hashes' ? p_hash)) then return jsonb_build_object('state','review_receipt_required');end if;
 return public.billy_audit_pipeline_stage_ordinary(p_org,p_user,p_batch,p_hash,p_lease,p_mime,p_bytes,p_b64,p_filename);
end $$;
create function public.billy_audit_overlap_stage(p_org uuid,p_user uuid,p_batch uuid,p_hash text,p_lease uuid,p_mime text,p_bytes integer,p_b64 text,p_filename text,p_inventory text)
returns jsonb language plpgsql security invoker set search_path='' as $$
begin
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('billy-audit:'||p_org::text,0));
 if exists(select 1 from public.billy_audit_reviewed_source_receipts where organization_id=p_org and
 (source_sha256=p_hash or decision->'evidence'->'alias_hashes' ? p_hash)) then return jsonb_build_object('state','review_receipt_required');end if;
 return public.billy_audit_overlap_stage_ordinary(p_org,p_user,p_batch,p_hash,p_lease,p_mime,p_bytes,p_b64,p_filename,p_inventory);
end $$;
revoke all on function public.billy_audit_pipeline_stage(uuid,uuid,uuid,text,uuid,text,integer,text,text),public.billy_audit_overlap_stage(uuid,uuid,uuid,text,uuid,text,integer,text,text,text) from public,anon,authenticated;
grant execute on function public.billy_audit_pipeline_stage(uuid,uuid,uuid,text,uuid,text,integer,text,text),public.billy_audit_overlap_stage(uuid,uuid,uuid,text,uuid,text,integer,text,text,text) to service_role;


-- A deferred check makes the original evidence mandatory in the very same
-- transaction as source-ledger admission, including older service RPC paths.
create function public.billy_audit_reviewed_source_guard() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
 if exists(select 1 from public.billy_audit_reviewed_source_receipts c where c.organization_id=new.organization_id and
 c.decision->'evidence'->'alias_hashes' ? new.source_sha256) then raise exception 'excluded_review_alias';end if;
 if exists(select 1 from public.billy_audit_reviewed_source_receipts c where c.organization_id=new.organization_id and c.source_sha256=new.source_sha256
 and not exists(select 1 from public.billy_audit_reviewed_source_evidence e where e.batch_id=c.batch_id and e.source_sha256=c.source_sha256 and e.job_id=new.job_id))
 then raise exception 'review_evidence_required';end if;
 return new;
end $$;
revoke all on function public.billy_audit_reviewed_source_guard() from public,anon,authenticated;
grant execute on function public.billy_audit_reviewed_source_guard() to service_role;
create constraint trigger billy_audit_reviewed_source_guard after insert on public.billy_audit_sources
deferrable initially deferred for each row execute function public.billy_audit_reviewed_source_guard();
