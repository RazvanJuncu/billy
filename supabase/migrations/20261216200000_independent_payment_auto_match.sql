-- Separate-upload automatic matches are not operator confirmations.
-- Existing link audit, invoice coverage and payment exclusivity triggers remain active.
alter table public.billy_financial_links drop constraint billy_financial_links_match_method_check;
alter table public.billy_financial_links add constraint billy_financial_links_match_method_check
  check (match_method in ('same_photo_exact','operator_verified','same_photo_shared','same_photo_contextual','separate_uploads_auto'));

create or replace function private.billy_independent_payment_auto_guard()
returns trigger language plpgsql set search_path='' as $$
declare
  expense public.document_records%rowtype;
  payment public.document_records%rowtype;
begin
  if new.match_method <> 'separate_uploads_auto' then return new; end if;
  select * into expense from public.document_records
    where organization_id=new.organization_id and id=new.expense_document_id for update;
  select * into payment from public.document_records
    where organization_id=new.organization_id and id=new.payment_document_id for update;
  if expense.id is null or payment.id is null
    or expense.state is distinct from 'approved' or payment.state is distinct from 'approved'
    or expense.parent_document_id is not null or payment.parent_document_id is not null
    or expense.created_by is distinct from payment.created_by
    or expense.source_sha256 is null or payment.source_sha256 is null
    or expense.source_sha256=payment.source_sha256
    or new.payment_result is distinct from 'confirmed'
    or new.amount_minor<=0
    or private.billy_financial_amount_minor(expense.review_metadata) is distinct from new.amount_minor
    or private.billy_financial_amount_minor(payment.review_metadata) is distinct from new.amount_minor
    or private.billy_financial_currency(expense.review_metadata) is distinct from new.currency
    or private.billy_financial_currency(payment.review_metadata) is distinct from new.currency
    or new.evidence->>'relation' is distinct from 'separate_uploads'
    or new.evidence->>'automatic_relation' is distinct from 'true'
    or new.evidence->>'operator_confirmed_relation' is distinct from 'false'
    or new.evidence->>'unique_candidate' is distinct from 'true'
    or new.evidence->>'same_city' is distinct from 'true'
    or new.evidence->>'same_country' is distinct from 'true'
    or coalesce(payment.reviewed_data->>'card_last4','') !~ '^[0-9]{4}$'
    or coalesce(payment.reviewed_data->>'authorization_code','') !~ '^[A-Za-z0-9]{4,12}$'
    or coalesce(nullif(payment.reviewed_data->>'transaction_reference',''),payment.reviewed_data->>'pos_transaction_number','') !~ '^[A-Za-z0-9]{4,40}$'
    or exists(select 1 from public.billy_financial_links l
      where l.organization_id=new.organization_id
      and (l.expense_document_id=expense.id or l.payment_document_id=payment.id))
    or exists(select 1 from public.billy_financial_allocations a
      where a.organization_id=new.organization_id and a.expense_document_id=expense.id
      and a.state='active' and a.method<>'on_account' and a.amount_minor>0)
  then raise exception 'Automatic independent payment evidence is incomplete, already allocated or previously revoked'; end if;
  return new;
end $$;
revoke all on function private.billy_independent_payment_auto_guard() from public,anon,authenticated;
create trigger billy_independent_payment_auto_guard before insert on public.billy_financial_links
for each row execute function private.billy_independent_payment_auto_guard();
