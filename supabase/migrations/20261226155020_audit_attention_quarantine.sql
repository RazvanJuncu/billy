-- Acknowledgement is an append-only, batch-local exception receipt, never approval.
create table public.billy_audit_attention_receipts (
  batch_id uuid not null references public.billy_audit_batches(id),
  organization_id uuid not null,
  root_id uuid not null,
  job_id uuid not null,
  evidence_key text not null,
  evidence jsonb not null,
  acknowledged_by uuid not null,
  acknowledged_at timestamptz not null default now(),
  primary key(batch_id,root_id,job_id,evidence_key)
);
alter table public.billy_audit_attention_receipts enable row level security;
revoke all on public.billy_audit_attention_receipts from public,anon,authenticated,service_role;
grant select,insert on public.billy_audit_attention_receipts to service_role;

-- Fingerprint the actual attention revision, not just the source family.
create function public.billy_audit_attention(p_org uuid,p_batch uuid)
returns table(root_id uuid,job_id uuid,evidence_key text,evidence jsonb,acknowledged_at timestamptz)
language sql stable security invoker set search_path='' as $$
  with current_attention as (
    select f.root_id,j.id as job_id,
      jsonb_build_object('status',j.status,'updated_at',j.updated_at,'attempts',j.attempts,
        'reason',j.attention_reason,'kind',j.attention_kind,'source_sha256',j.source_sha256,
        'filename',j.filename) as evidence
    from public.billy_audit_batch_family(p_org,p_batch) f
    join public.billy_intake_jobs j on j.id=f.id
    where j.status in ('failed','needs_type')
  ), keyed as (
    select a.*,encode(sha256(convert_to(a.evidence::text,'UTF8')),'hex') as evidence_key
    from current_attention a
  )
  select k.root_id,k.job_id,k.evidence_key,k.evidence,r.acknowledged_at
  from keyed k left join public.billy_audit_attention_receipts r
    on r.batch_id=p_batch and r.organization_id=p_org and r.root_id=k.root_id
      and r.job_id=k.job_id and r.evidence_key=k.evidence_key
$$;
revoke all on function public.billy_audit_attention(uuid,uuid) from public,anon,authenticated;
grant execute on function public.billy_audit_attention(uuid,uuid) to service_role;

create or replace function public.billy_audit_pipeline(p_org uuid,p_user uuid,p_batch uuid,p_action text,
  p_manifest jsonb default null,p_groups jsonb default null,p_hash text default null,
  p_lease uuid default null,p_reason text default null,p_budget integer default null)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare b public.billy_audit_batches%rowtype; p public.billy_audit_pipelines%rowtype;
 w public.billy_audit_work_items%rowtype; g jsonb; s jsonb; n int; roots int; busy int; broken int; tokens bigint; attention jsonb; snapshot text;
begin
 if not exists(select 1 from public.organization_memberships m where m.organization_id=p_org and m.user_id=p_user and m.role in ('owner','reviewer'))
 then return jsonb_build_object('state','forbidden');end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('billy-audit:'||p_org::text,0));
 select * into b from public.billy_audit_batches where id=p_batch and organization_id=p_org and rolled_back_at is null for update;
 if not found then return jsonb_build_object('state','batch_unavailable');end if;
 select * into p from public.billy_audit_pipelines where batch_id=b.id and organization_id=p_org for update;
 if p_action='configure' then
   if found then
     if p.manifest is distinct from p_manifest then return jsonb_build_object('state','manifest_changed');end if;
   else
     if b.paused or jsonb_typeof(p_manifest) is distinct from 'object' or p_manifest->>'month' is distinct from b.month
       or jsonb_typeof(p_groups) is distinct from 'array' or jsonb_array_length(p_groups) not between 1 and 500
       or p_budget is null or p_budget not between 100000 and 2000000 then return jsonb_build_object('state','invalid_plan');end if;
     insert into public.billy_audit_pipelines(batch_id,organization_id,manifest,manifest_sha256,token_limit)
       values(b.id,p_org,p_manifest,encode(sha256(convert_to(p_manifest::text,'UTF8')),'hex'),p_budget) returning * into p;
     n:=0;
     for g in select value from jsonb_array_elements(p_groups) loop
       select value into s from jsonb_array_elements(p_manifest->'records')
       where value->'source'->>'sha256'=g->>'sha256' and value->'record'->>'id'=g->>'source_id'
         and value->'source'->>'state'='retrieved';
       if not found or s->'source'->>'mime' is distinct from g->>'mime' or s->'source'->>'bytes' is distinct from g->>'bytes'
       then raise exception 'INVALID_PIPELINE_SOURCE';end if;
       n:=n+1;
       insert into public.billy_audit_work_items(batch_id,organization_id,source_sha256,source_id,source_bytes,source_mime,priority)
         values(b.id,p_org,g->>'sha256',g->>'source_id',(g->>'bytes')::integer,g->>'mime',n);
     end loop;
   end if;
 elsif not found then return jsonb_build_object('state','not_configured');end if;
 if p_action in ('claim','fail','hold','retry_failed','budget') and b.paused and p_action not in ('fail','hold','budget','retry_failed')
 then return jsonb_build_object('state','paused');end if;
 if p_action='budget' then
   if p_budget is null or p_budget<=p.token_limit or p_budget>2000000 then return jsonb_build_object('state','invalid_budget');end if;
   update public.billy_audit_pipelines set token_limit=p_budget where batch_id=b.id returning * into p;
 end if;
 if p_action in ('fail','hold') then
   if p_reason is null or p_reason not in ('network','source_unavailable','integrity','receipt_unknown','identity_hold','source_changed','auth','invalid_response','canary_limit','batch_unavailable')
    then return jsonb_build_object('state','invalid_reason');end if;
   update public.billy_audit_work_items set state=case when p_action='hold' then 'held' when attempts>=3 then 'failed' else 'pending' end,
     last_reason=p_reason,lease_id=null,lease_until=null,retry_after=now()+make_interval(secs=>least(30,3*attempts)),updated_at=now()
     where batch_id=b.id and source_sha256=p_hash and state='leased' and lease_id=p_lease;
   if not found then return jsonb_build_object('state','lease_changed');end if;
 elsif p_action='retry_failed' then
   update public.billy_audit_work_items set state='pending',attempts=0,retry_generation=1,retry_after=now(),updated_at=now()
      where batch_id=b.id and state='failed' and retry_generation=0;
 elsif p_action='acknowledge_attention' then
   if not b.paused or not b.bulk_enabled then return jsonb_build_object('state','pause_bulk_first');end if;
   -- Snapshot only the exact current unacknowledged revisions. A new or changed
   -- failure cannot be implicitly acknowledged by an older confirmation.
   perform 1 from public.billy_intake_jobs j
     where j.id in(select id from public.billy_audit_batch_family(p_org,b.id))
       and j.status in ('failed','needs_type') for update;
   select coalesce(jsonb_agg(to_jsonb(a) order by a.root_id,a.job_id),'[]') into attention
     from public.billy_audit_attention(p_org,b.id) a where a.acknowledged_at is null;
   snapshot:=encode(sha256(convert_to(attention::text,'UTF8')),'hex');
   if snapshot is distinct from p_reason or jsonb_array_length(attention)=0 then
     return jsonb_build_object('state','attention_changed');end if;
   insert into public.billy_audit_attention_receipts(batch_id,organization_id,root_id,job_id,evidence_key,evidence,acknowledged_by)
     select b.id,p_org,(a->>'root_id')::uuid,(a->>'job_id')::uuid,a->>'evidence_key',a->'evidence',p_user
     from jsonb_array_elements(attention) a on conflict do nothing;
 elsif p_action='claim' then
   -- Lost HTTP responses and page reloads converge on the durable source receipt.
   update public.billy_audit_work_items i set state='staged',job_id=a.job_id,lease_id=null,lease_until=null,last_reason=null,updated_at=now()
     from public.billy_audit_sources a where i.batch_id=b.id and a.migration_batch_id=b.id and a.organization_id=p_org
       and a.source_sha256=i.source_sha256 and a.job_id is not null and i.state<>'staged';
   update public.billy_audit_work_items set state=case when attempts>=3 then 'failed' else 'pending' end,
      last_reason='receipt_unknown',lease_id=null,lease_until=null,retry_after=now(),updated_at=now()
     where batch_id=b.id and state='leased' and lease_until<=now();
   if exists(select 1 from public.billy_audit_work_items where batch_id=b.id and state='leased')
     then return jsonb_build_object('state','transfer_busy');end if;
   select count(*) into roots from public.billy_audit_sources where migration_batch_id=b.id;
   if not b.bulk_enabled and roots>=3 then return jsonb_build_object('state','canary_limit');end if;
   select count(distinct f.root_id) into busy from public.billy_audit_batch_family(p_org,b.id) f join public.billy_intake_jobs j on j.id=f.id
     where j.status='running' or (j.status='queued' and not exists(
       select 1 from public.billy_audit_attention(p_org,b.id) a
       where a.root_id=f.root_id and a.job_id=j.nested_parent_id and a.acknowledged_at is not null
     ));
   select count(distinct a.root_id) into broken from public.billy_audit_attention(p_org,b.id) a
     where a.acknowledged_at is null;
   select coalesce(sum(case when r.token_usage->>'total_tokens' ~ '^[0-9]{1,12}$' then (r.token_usage->>'total_tokens')::bigint else 0 end),0)
     into tokens from public.document_records r where r.id in(select id from public.billy_audit_batch_family(p_org,b.id));
   if tokens>=p.token_limit or broken>=3 or (select count(*) from public.billy_audit_work_items where batch_id=b.id and state='failed')>=3 then
     update public.billy_audit_batches set paused=true where id=b.id;
     return jsonb_build_object('state','circuit_breaker','reason',case when tokens>=p.token_limit then 'recorded_token_limit' when broken>=3 then 'three_processing_families_need_attention' else 'three_transfer_failures' end);
   end if;
   if busy>=5 then return jsonb_build_object('state','backpressure','active_families',busy);end if;
   select * into w from public.billy_audit_work_items where batch_id=b.id and state='pending' and retry_after<=now() order by priority limit 1 for update;
   if not found then
     return jsonb_build_object('state',case when exists(select 1 from public.billy_audit_work_items where batch_id=b.id and state='pending') then 'retry_wait' else 'complete' end);
   end if;
   update public.billy_audit_work_items set state='leased',attempts=attempts+1,lease_id=gen_random_uuid(),lease_until=now()+interval '4 minutes',updated_at=now()
     where batch_id=b.id and source_sha256=w.source_sha256 returning * into w;
   return jsonb_build_object('state','claimed','work',to_jsonb(w));
 elsif p_action not in ('configure','status','budget') then return jsonb_build_object('state','invalid_action');end if;
 select coalesce(jsonb_agg(to_jsonb(a) order by a.root_id,a.job_id),'[]') into attention
   from public.billy_audit_attention(p_org,b.id) a;
 select encode(sha256(convert_to(coalesce(jsonb_agg(x order by x->>'root_id',x->>'job_id'),'[]')::text,'UTF8')),'hex')
   into snapshot from jsonb_array_elements(attention) x where x->>'acknowledged_at' is null;
 return jsonb_build_object('attention',attention,'attention_snapshot',snapshot,'state','configured','batch_id',b.id,'manifest_sha256',p.manifest_sha256,'token_limit',p.token_limit,
   'counts',(select coalesce(jsonb_object_agg(q.state,q.n),'{}') from (select state,count(*) n from public.billy_audit_work_items where batch_id=b.id group by state) q),
   'items',(select coalesce(jsonb_agg(to_jsonb(wi) order by wi.priority),'[]') from public.billy_audit_work_items wi where wi.batch_id=b.id));
end $$;
revoke all on function public.billy_audit_pipeline(uuid,uuid,uuid,text,jsonb,jsonb,text,uuid,text,integer) from public,anon,authenticated;
grant execute on function public.billy_audit_pipeline(uuid,uuid,uuid,text,jsonb,jsonb,text,uuid,text,integer) to service_role;

