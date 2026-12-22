\set ON_ERROR_STOP on
-- Isolated synthetic schema. Never run this fixture against a production database.
create schema private;
create schema auth;
create role anon;
create role authenticated;
create role service_role;
create table auth.users(id uuid primary key);
create table public.organization_memberships(organization_id uuid,user_id uuid,role text);
create table public.document_records(
 id uuid primary key,organization_id uuid,created_by uuid,document_type text,state text,
 approved_by uuid,parent_document_id uuid,reviewed_data jsonb,review_metadata jsonb);
create table public.billy_financial_links(
 id bigint generated always as identity,organization_id uuid,payment_document_id uuid,
 expense_document_id uuid,state text);
create table public.billy_financial_review_events(
 organization_id uuid,document_id uuid,actor_id uuid,before_values jsonb,after_values jsonb,updated_fields text[]);
create or replace function private.billy_financial_amount_minor(p_metadata jsonb)
returns bigint language plpgsql immutable set search_path=''
as $$
declare amount_text text;
begin
  amount_text:=coalesce(p_metadata#>>'{financial_overrides,grand_total}',
    p_metadata#>>'{normalization,approved,values,grand_total}');
  if amount_text is null or amount_text !~ '^(0|[1-9][0-9]{0,9})(\.[0-9]{1,2})?$' then
    return null;
  end if;
  return round(amount_text::numeric*100)::bigint;
end $$;

create or replace function private.billy_financial_currency(p_metadata jsonb)
returns text language sql immutable set search_path=''
as $$
  select case when coalesce(p_metadata#>>'{financial_overrides,currency}',
    p_metadata#>>'{normalization,approved,values,currency}') ~ '^[A-Z]{3}$'
    then coalesce(p_metadata#>>'{financial_overrides,currency}',
    p_metadata#>>'{normalization,approved,values,currency}')
    else null end
$$;

\ir ../../supabase/migrations/20261222140000_pos_financial_treatment.sql
insert into public.organization_memberships values
 ('00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000002','reviewer'),
 ('00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000003','operator');
create function fixture(p_id uuid,p_profile text,p_state text,p_amount numeric,p_vendor text,p_ref text)
returns void language sql as $$
 insert into public.document_records values(p_id,'00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000003','invoice',p_state,null,null,
 jsonb_build_object('supplier_name',p_vendor,'transaction_reference',p_ref),
 jsonb_build_object('classification',jsonb_build_object('profile',p_profile,'expense_category','other'),
 'normalization',jsonb_build_object('approved',jsonb_build_object('values',jsonb_build_object('grand_total',p_amount,'currency','EUR','issue_date','2026-01-03')))))
$$;
select fixture('00000000-0000-0000-0000-000000000010','payment_slip','approved',15,'Example Hotel','123456');
select fixture('00000000-0000-0000-0000-000000000011','payment_slip','approved',15,'Example Hotel','123457');
select fixture('00000000-0000-0000-0000-000000000012','generic_invoice','extracted',15,'Example Hotel','');
do $$
begin
 begin
 perform public.billy_correct_pos_treatment('00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000003','00000000-0000-0000-0000-000000000010','standalone_expense','city_tax','Verified category');
 raise exception 'expected unauthorized rejection';
 exception when others then if sqlerrm<>'HQ access required' then raise; end if;
 end;
end $$;
select public.billy_correct_pos_treatment('00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000002','00000000-0000-0000-0000-000000000010','standalone_expense','city_tax','Verified category');
select public.billy_correct_pos_treatment('00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000002','00000000-0000-0000-0000-000000000011','standalone_expense','city_tax','Verified separate transaction');
do $$
begin
 if (select count(*) from public.document_records where review_metadata#>>'{financial_treatment,kind}'='standalone_expense')<>2 then raise exception 'Distinct POS transactions must survive'; end if;
 begin
 update public.document_records set state='approved' where id='00000000-0000-0000-0000-000000000012';
 raise exception 'expected invoice guard rejection';
 exception when others then if sqlerrm<>'POS_RECONCILIATION_REQUIRED' then raise; end if;
 end;
 begin
 insert into public.billy_financial_links(organization_id,payment_document_id,expense_document_id,state)
 values('00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000010','00000000-0000-0000-0000-000000000012','active');
 raise exception 'expected link rejection';
 exception when others then if sqlerrm<>'Reconcile the standalone POS expense before linking payment evidence' then raise; end if;
 end;
 if (select count(*) from public.billy_financial_review_events)<>2 then raise exception 'Missing audit events'; end if;
 if exists(select from public.document_records where id='00000000-0000-0000-0000-000000000010' and (review_metadata#>>'{classification,profile}'<>'payment_slip' or reviewed_data->>'transaction_reference'<>'123456')) then raise exception 'Source classification or reviewed evidence changed'; end if;
end $$;
select public.billy_correct_pos_treatment('00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000002','00000000-0000-0000-0000-000000000010','payment_evidence',null,'Invoice received and verified');
-- The other equal POS transaction still needs reconciliation; no implicit changes.
do $$ begin
 begin
 update public.document_records set state='approved' where id='00000000-0000-0000-0000-000000000012';
 raise exception 'expected remaining collision';
 exception when others then if sqlerrm<>'POS_RECONCILIATION_REQUIRED' then raise; end if;
 end;
end $$;
-- HQ compares the surviving separate transaction and approves the invoice.
update public.document_records set state='approved',review_metadata=jsonb_set(review_metadata,'{pos_distinct_resolution}',
 jsonb_build_object('source','hq_confirmed_distinct','actor_id','00000000-0000-0000-0000-000000000002',
 'reason','Different verified transaction reference','record_ids',jsonb_build_array('00000000-0000-0000-0000-000000000011')))
where id='00000000-0000-0000-0000-000000000012';
do $$ begin
 if (select count(*) from public.document_records where state='approved' and review_metadata#>>'{financial_treatment,kind}'='standalone_expense')<>1 then raise exception 'Separate expense disappeared'; end if;
 if not exists(select from public.billy_financial_review_events where updated_fields=array['pos_distinct_resolution']) then raise exception 'Missing distinct expense audit'; end if;
end $$;
