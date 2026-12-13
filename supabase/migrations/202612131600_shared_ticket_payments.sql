-- Shared ticket payment allocation. All writes remain service-role-only.
-- Existing one-to-one links retain their exclusive semantics.
alter table public.billy_financial_links drop constraint billy_financial_links_match_method_check;
alter table public.billy_financial_links add constraint billy_financial_links_match_method_check
  check (match_method in ('same_photo_exact','operator_verified','same_photo_shared'));
drop index public.billy_financial_active_payment_unique;
create unique index billy_financial_active_payment_unique on public.billy_financial_links(organization_id,payment_document_id)
  where state='active' and match_method<>'same_photo_shared';

create function private.billy_shared_payment_cap() returns trigger
language plpgsql set search_path='' as $$
declare p public.document_records%rowtype; cap bigint; used bigint;
begin
  if new.state<>'active' then return new; end if;
  select * into p from public.document_records where id=new.payment_document_id and organization_id=new.organization_id for update;
  if p.id is null or p.state<>'approved' or p.review_metadata#>>'{classification,profile}' is distinct from 'payment_slip' then
    raise exception 'Approved payment proof required';
  end if;
  if new.match_method<>'same_photo_shared' then
    if exists(select 1 from public.billy_financial_links where organization_id=new.organization_id and payment_document_id=p.id and state='active') then raise exception 'Payment already allocated'; end if;
    return new;
  end if;
  cap:=private.billy_financial_amount_minor(p.review_metadata);
  if cap is null or new.amount_minor<=0 or new.currency is distinct from private.billy_financial_currency(p.review_metadata)
      or new.payment_result<>'unverified' or new.evidence->>'physical_relation' is distinct from 'same_photo_shared_tickets'
      or coalesce(new.evidence->>'group_size','') not in ('2','3') then raise exception 'Invalid shared allocation'; end if;
  if exists(select 1 from public.billy_financial_links where organization_id=new.organization_id and payment_document_id=p.id and state='active' and (match_method<>'same_photo_shared' or currency<>new.currency or evidence->>'group_size' is distinct from new.evidence->>'group_size')) then raise exception 'Conflicting payment allocation'; end if;
  select coalesce(sum(amount_minor),0) into used from public.billy_financial_links where organization_id=new.organization_id and payment_document_id=p.id and state='active';
  if used+new.amount_minor>cap then raise exception 'Shared allocations exceed payment amount'; end if;
  return new;
end $$;
create trigger billy_shared_payment_cap before insert on public.billy_financial_links for each row execute function private.billy_shared_payment_cap();

create function public.billy_link_shared_tickets(p_org uuid,p_actor uuid,p_payment uuid)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare batch uuid; ids uuid[]; payment public.document_records%rowtype; t public.document_records%rowtype;
  n integer; amount bigint; total bigint:=0; cur text; day text; refs text[]:='{}'; ref text;
  vendor text; route text; this_vendor text; this_route text; group_count integer;
begin
  if not exists(select 1 from public.organization_memberships where organization_id=p_org and user_id=p_actor) then raise exception 'Actor not in team'; end if;
  select j.batch_id into batch from public.billy_intake_jobs j join public.billy_intake_jobs b on b.id=j.batch_id and b.organization_id=j.organization_id and b.created_by=j.created_by
    where j.id=p_payment and j.organization_id=p_org and j.created_by=p_actor and b.status='split' and b.source_mime in ('image/jpeg','image/png') and b.classification#>>'{separation,kind}'='independent_photo_papers';
  if batch is null then raise exception 'Verified split-photo batch required'; end if;
  select array_agg(id order by id),count(*) into ids,n from public.billy_intake_jobs where organization_id=p_org and batch_id=batch;
  if n not between 3 and 4 then raise exception 'Unsupported batch'; end if;
  -- Stable order locks all source records; existing expense coverage trigger
  -- serializes against manual allocations. Any failed insert rolls back all.
  perform 1 from public.document_records where organization_id=p_org and id=any(ids) order by id for update;
  if (select count(*) from public.document_records where organization_id=p_org and id=any(ids))<>n then raise exception 'Incomplete batch'; end if;
  if exists(select 1 from public.billy_intake_jobs j left join public.document_records d on d.id=j.id and d.organization_id=j.organization_id
    where j.organization_id=p_org and j.batch_id=batch and (j.created_by is distinct from p_actor or d.created_by is distinct from p_actor or d.state is distinct from 'approved' or d.parent_document_id is not null or j.nested_parent_id is not null or d.source_sha256 is distinct from j.source_sha256 or d.review_metadata->>'intake_submission_id' is distinct from j.id::text)) then raise exception 'Batch provenance or approval mismatch'; end if;
  if (select count(distinct source_sha256) from public.document_records where organization_id=p_org and id=any(ids))<>n then raise exception 'Duplicate source evidence'; end if;
  select * into payment from public.document_records where organization_id=p_org and id=p_payment;
  if payment.review_metadata#>>'{classification,profile}' is distinct from 'payment_slip' or payment.review_metadata#>>'{classification,expense_category}' is distinct from 'public_transport'
    or lower(coalesce(payment.reviewed_data->>'transaction_type','')) not in ('purchase','sale')
    or lower(coalesce(payment.reviewed_data->>'transaction_status','')) not in ('','paid','approved','successful','success','completed','accepted','settled') then raise exception 'Unsupported payment evidence'; end if;
  cur:=private.billy_financial_currency(payment.review_metadata);
  day:=coalesce(payment.review_metadata#>>'{financial_overrides,issue_date}',payment.review_metadata#>>'{normalization,approved,values,issue_date}');
  if cur is null or day is null or private.billy_financial_amount_minor(payment.review_metadata) is null then raise exception 'Payment amount, currency and date required'; end if;
  if exists(select 1 from public.billy_financial_links where organization_id=p_org and (expense_document_id=any(ids) or payment_document_id=any(ids))) or exists(select 1 from public.billy_financial_allocations where organization_id=p_org and expense_document_id=any(ids) and state='active') then raise exception 'Existing or revoked reconciliation requires review'; end if;
  for t in select * from public.document_records where organization_id=p_org and id=any(ids) and id<>p_payment order by id loop
    if t.review_metadata#>>'{classification,profile}' is distinct from 'public_transport_ticket' or t.review_metadata#>>'{classification,expense_category}' is distinct from 'public_transport' then raise exception 'Only public transport tickets supported'; end if;
    ref:=upper(regexp_replace(coalesce(t.reviewed_data->>'ticket_reference',''),'[[:space:]]+','','g'));
    this_vendor:=upper(trim(coalesce(t.reviewed_data->>'supplier_name','')));
    this_route:=upper(trim(coalesce(t.reviewed_data->>'route_from','')))||'|'||upper(trim(coalesce(t.reviewed_data->>'route_to','')))||'|'||upper(trim(coalesce(t.reviewed_data->>'route_via','')));
    amount:=private.billy_financial_amount_minor(t.review_metadata);
    if ref='' or ref=any(refs) or this_vendor='' or trim(coalesce(t.reviewed_data->>'route_from',''))='' or trim(coalesce(t.reviewed_data->>'route_to',''))='' or amount is null or amount<=0 or private.billy_financial_currency(t.review_metadata) is distinct from cur or left(t.review_metadata#>>'{normalization,approved,values,ticket_valid_from}',10) is distinct from day then raise exception 'Ticket identity, date, route or money mismatch'; end if;
    if vendor is not null and vendor<>this_vendor or route is not null and route<>this_route then raise exception 'Inconsistent ticket group'; end if;
    vendor:=this_vendor;route:=this_route;refs:=array_append(refs,ref);total:=total+amount;
  end loop;
  if total<>private.billy_financial_amount_minor(payment.review_metadata) then raise exception 'Ticket totals do not reconcile to payment'; end if;
  group_count:=n-1;
  insert into public.billy_financial_links(organization_id,expense_document_id,payment_document_id,state,match_method,payment_result,currency,amount_minor,created_by,evidence)
  select p_org,id,p_payment,'active','same_photo_shared','unverified',cur,private.billy_financial_amount_minor(review_metadata),p_actor,
    jsonb_build_object('version','1.0','physical_relation','same_photo_shared_tickets','same_photo',true,'group_size',group_count,'payment_total_minor',total,'allocation_exact',true,'date',day,'settlement_verified',false)
  from public.document_records where organization_id=p_org and id=any(ids) and id<>p_payment order by id;
  return jsonb_build_object('linked',true,'allocation_count',group_count,'currency',cur,'amount_minor',total);
end $$;
revoke all on function public.billy_link_shared_tickets(uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function public.billy_link_shared_tickets(uuid,uuid,uuid) to service_role;
