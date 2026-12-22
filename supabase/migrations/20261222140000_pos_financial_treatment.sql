-- Explicit HQ decisions; no legacy backfill.
-- A standalone POS is not eligible as either side of an invoice payment link.
create function private.billy_pos_link_guard() returns trigger
language plpgsql set search_path='' as $$
declare m jsonb;
begin
  if new.state <> 'active' then return new; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(new.organization_id::text, 127));
  select review_metadata into m from public.document_records
    where organization_id=new.organization_id and id=new.payment_document_id for update;
  if m#>>'{financial_treatment,kind}'='standalone_expense' then
    raise exception 'Reconcile the standalone POS expense before linking payment evidence';
  end if;
  return new;
end $$;
create trigger billy_pos_link_guard before insert or update on public.billy_financial_links
for each row execute function private.billy_pos_link_guard();

create function private.billy_pos_treatment_guard() returns trigger
language plpgsql set search_path='' as $$
declare
  treatment text:=new.review_metadata#>>'{financial_treatment,kind}';
  prior text;
  actor uuid;
  is_pos boolean:=coalesce(new.review_metadata#>>'{classification,profile}'='payment_slip',false);
  old_meta jsonb:='{}'::jsonb;
  collisions jsonb;
  resolution jsonb:=new.review_metadata->'pos_distinct_resolution';
begin
  if tg_op='UPDATE' then
    prior:=old.review_metadata#>>'{financial_treatment,kind}';
    old_meta:=old.review_metadata;
  end if;
  if new.state<>'approved' or new.parent_document_id is not null then
    if treatment is not null then raise exception 'Treatment requires approved independent POS'; end if;
    return new;
  end if;
  if treatment is not null and (not is_pos or treatment not in ('standalone_expense','payment_evidence')) then
    raise exception 'Invalid POS treatment';
  end if;
  if treatment is distinct from prior then
    actor:=(new.review_metadata#>>'{financial_treatment,actor_id}')::uuid;
    if treatment is null or new.review_metadata#>>'{financial_treatment,source}' is distinct from 'hq_confirmed'
      or not exists(select 1 from public.organization_memberships where organization_id=new.organization_id and user_id=actor and role in ('owner','reviewer')) then
      raise exception 'HQ financial treatment confirmation required';
    end if;
    if treatment='standalone_expense' and coalesce(new.review_metadata#>>'{classification,expense_category}','unknown') not in
      ('fuel','handling','taxi','public_transport','city_tax','catering','hotel','pax_gifts','parking','crew_expenses','aircraft_supplies','other') then
      raise exception 'Expense category required';
    end if;
  end if;
  -- Serialize changes with links and competing approvals. The guard deliberately
  -- blocks equal-amount possible invoice duplicates; it never merges two POS slips.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(new.organization_id::text,127));
  if treatment='standalone_expense' then
    if lower(trim(coalesce(new.reviewed_data->>'transaction_type',''))) ~ '^(refund|refunded|reversal|reversed|void|voided|cr[ée]dit)$'
       or lower(trim(coalesce(new.reviewed_data->>'transaction_status',''))) ~ '^(declined|abgelehnt|failed|failure|rejected|void|voided|cancelled|canceled|refunded|reversed|reversal)$' then
       raise exception 'Failed or reversed POS transaction';
    end if;
    if exists(select 1 from public.billy_financial_links where organization_id=new.organization_id and payment_document_id=new.id and state='active') then
      raise exception 'Unlink active payment evidence first';
    end if;
    if private.billy_financial_amount_minor(new.review_metadata) is null or private.billy_financial_currency(new.review_metadata) is null then
      raise exception 'Standalone expense requires verified amount and currency';
    end if;
  end if;
  if (treatment='standalone_expense' or (not is_pos and new.document_type='invoice' and coalesce(new.review_metadata#>>'{classification,profile}','') not in ('fuel_release','supplier_statement','generic_document')))
    and (tg_op='INSERT' or old.state is distinct from new.state or treatment is distinct from prior or
      private.billy_financial_amount_minor(old_meta) is distinct from private.billy_financial_amount_minor(new.review_metadata) or
      private.billy_financial_currency(old_meta) is distinct from private.billy_financial_currency(new.review_metadata)) then
    select jsonb_agg(jsonb_build_object('id',d.id,'vendor',d.reviewed_data->>'supplier_name','date',d.review_metadata#>>'{normalization,approved,values,issue_date}','reference',coalesce(d.reviewed_data->>'transaction_reference',d.reviewed_data->>'invoice_number'))) into collisions from public.document_records d where d.organization_id=new.organization_id and d.id<>new.id and d.state='approved' and d.parent_document_id is null
      and ((treatment='standalone_expense' and d.document_type='invoice' and coalesce(d.review_metadata#>>'{classification,profile}','') not in ('payment_slip','fuel_release','supplier_statement','generic_document'))
        or (not is_pos and d.review_metadata#>>'{financial_treatment,kind}'='standalone_expense'))
      and private.billy_financial_amount_minor(d.review_metadata)=private.billy_financial_amount_minor(new.review_metadata)
      and private.billy_financial_currency(d.review_metadata)=private.billy_financial_currency(new.review_metadata)
      and (lower(trim(d.reviewed_data->>'supplier_name'))=lower(trim(new.reviewed_data->>'supplier_name'))
        or d.review_metadata#>>'{normalization,approved,values,issue_date}'=new.review_metadata#>>'{normalization,approved,values,issue_date}');
    if collisions is not null then
      -- Every still-active collision must be explicitly confirmed distinct by HQ.
      -- A stale resolution cannot authorize newly arrived records.
      if (tg_op='UPDATE' and old.state='approved' and resolution is not distinct from old_meta->'pos_distinct_resolution')
        or coalesce(resolution->>'source','')<>'hq_confirmed_distinct'
        or length(trim(coalesce(resolution->>'reason',''))) not between 5 and 500
        or not exists(select 1 from public.organization_memberships where organization_id=new.organization_id and user_id=(resolution->>'actor_id')::uuid and role in ('owner','reviewer'))
        or exists(select 1 from jsonb_array_elements(collisions) c where not coalesce((resolution->'record_ids') ? (c->>'id'),false)) then
        raise exception 'POS_RECONCILIATION_REQUIRED' using detail=collisions::text;
      end if;
    end if;
  end if;
  return new;
end $$;
create trigger billy_pos_treatment_guard before insert or update on public.document_records
for each row execute function private.billy_pos_treatment_guard();

-- Record both the initial approval and separately-confirmed collision decisions.
create function private.billy_pos_treatment_audit() returns trigger
language plpgsql set search_path='' as $$
declare before_meta jsonb:='{}'::jsonb; decision jsonb; field text;
begin
  if tg_op='UPDATE' then before_meta:=old.review_metadata; end if;
  foreach field in array array['financial_treatment','pos_distinct_resolution'] loop
    decision:=new.review_metadata->field;
    if decision is not null and decision is distinct from before_meta->field then
      insert into public.billy_financial_review_events(organization_id,document_id,actor_id,before_values,after_values,updated_fields)
        values(new.organization_id,new.id,(decision->>'actor_id')::uuid,
          jsonb_build_object(field,before_meta->field,'category',before_meta#>>'{classification,expense_category}'),
          jsonb_build_object(field,decision,'category',new.review_metadata#>>'{classification,expense_category}'),array[field]);
    end if;
  end loop;
  return new;
end $$;
create trigger billy_pos_treatment_audit after insert or update on public.document_records
for each row execute function private.billy_pos_treatment_audit();
revoke all on function private.billy_pos_treatment_audit() from public,anon,authenticated;

create function public.billy_correct_pos_treatment(p_org uuid,p_actor uuid,p_record uuid,p_kind text,p_category text,p_reason text)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare d public.document_records%rowtype; m jsonb; decision jsonb;
begin
  if not exists(select 1 from public.organization_memberships where organization_id=p_org and user_id=p_actor and role in ('owner','reviewer')) then
    raise exception 'HQ access required';
  end if;
  if p_kind not in ('standalone_expense','payment_evidence') or p_kind is null or length(trim(coalesce(p_reason,''))) not between 5 and 500 then
    raise exception 'Treatment and correction reason required';
  end if;
  select * into d from public.document_records where organization_id=p_org and id=p_record and state='approved' and parent_document_id is null for update;
  if d.id is null or d.review_metadata#>>'{classification,profile}' is distinct from 'payment_slip' then raise exception 'Independent approved POS required'; end if;
  if p_kind='standalone_expense' and coalesce(p_category,'') not in ('fuel','handling','taxi','public_transport','city_tax','catering','hotel','pax_gifts','parking','crew_expenses','aircraft_supplies','other') then raise exception 'Expense category required'; end if;
  decision:=jsonb_build_object('kind',p_kind,'source','hq_confirmed','actor_id',p_actor,'recorded_at',now(),'reason',trim(p_reason));
  m:=jsonb_set(d.review_metadata,'{financial_treatment}',decision,true);
  if p_kind='standalone_expense' then
    m:=jsonb_set(m,'{classification,expense_category}',to_jsonb(p_category),true);
    m:=jsonb_set(m,'{category_review}',jsonb_build_object('selected_category',p_category,'source','operator_verified'),true);
  end if;
  update public.document_records set review_metadata=m where organization_id=p_org and id=p_record;
  return jsonb_build_object('saved',true,'financial_treatment',decision);
end $$;
revoke all on function private.billy_pos_link_guard(),private.billy_pos_treatment_guard() from public,anon,authenticated;
revoke all on function public.billy_correct_pos_treatment(uuid,uuid,uuid,text,text,text) from public,anon,authenticated;
grant execute on function public.billy_correct_pos_treatment(uuid,uuid,uuid,text,text,text) to service_role;
