-- A contextual link allocates only the bill amount. The separate payment and
-- evidenced gratuity are retained in immutable link evidence; no expense overwrite.
alter table public.billy_financial_links drop constraint billy_financial_links_match_method_check;
alter table public.billy_financial_links add constraint billy_financial_links_match_method_check
  check (match_method in ('same_photo_exact','operator_verified','same_photo_shared','same_photo_contextual'));

CREATE OR REPLACE FUNCTION private.billy_financial_link_validate()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare expense_record public.document_records%rowtype;
  payment_record public.document_records%rowtype;
  payment_profile text;
  expense_profile text;
begin
  if TG_OP='UPDATE' then
    if old.state <> 'active' or new.state <> 'revoked' or
       new.organization_id is distinct from old.organization_id or
       new.expense_document_id is distinct from old.expense_document_id or
       new.payment_document_id is distinct from old.payment_document_id or
       new.amount_minor is distinct from old.amount_minor or
       new.currency is distinct from old.currency or
       new.match_method is distinct from old.match_method or
       new.payment_result is distinct from old.payment_result or
       new.evidence is distinct from old.evidence or
       new.created_by is distinct from old.created_by then
      raise exception 'Financial links can only be revoked, not rewritten';
    end if;
    if new.revoked_by is null then raise exception 'Revocation actor required'; end if;
    new.revoked_at := now();
    return new;
  end if;
  select * into expense_record from public.document_records
    where id=new.expense_document_id and organization_id=new.organization_id;
  select * into payment_record from public.document_records
    where id=new.payment_document_id and organization_id=new.organization_id;
  if expense_record.id is null or payment_record.id is null or
     expense_record.state <> 'approved' or payment_record.state <> 'approved' then
    raise exception 'Financial links require two approved documents from the same team';
  end if;
  payment_profile := payment_record.review_metadata #>> '{classification,profile}';
  expense_profile := expense_record.review_metadata #>> '{classification,profile}';
  if payment_profile <> 'payment_slip' or
     expense_profile is null or expense_profile in
       ('payment_slip','fuel_release','supplier_statement','generic_document') then
    raise exception 'Financial link types are incompatible';
  end if;
  if new.match_method='same_photo_contextual' or (new.match_method='same_photo_exact' and
     (payment_record.parent_document_id is distinct from expense_record.id or
      payment_record.relationship_type is distinct from 'attached_document')) then
    -- Separately cropped papers may be financially related without being
    -- physically attached. Prove the source relationship from intake records,
    -- never from caller-supplied evidence alone.
    if payment_record.parent_document_id is not null or expense_record.parent_document_id is not null
       or new.payment_result is null
       or private.billy_financial_amount_minor(expense_record.review_metadata) is distinct from new.amount_minor
       or (new.match_method='same_photo_exact' and private.billy_financial_amount_minor(payment_record.review_metadata) is distinct from new.amount_minor)
       or new.amount_minor<=0
       or private.billy_financial_currency(expense_record.review_metadata) is distinct from new.currency
       or private.billy_financial_currency(payment_record.review_metadata) is distinct from new.currency
       or (new.match_method='same_photo_exact' and (
         coalesce(expense_record.review_metadata#>>'{financial_overrides,issue_date}',expense_record.review_metadata#>>'{normalization,approved,values,issue_date}') is null
         or coalesce(expense_record.review_metadata#>>'{financial_overrides,issue_date}',expense_record.review_metadata#>>'{normalization,approved,values,issue_date}') is distinct from coalesce(payment_record.review_metadata#>>'{financial_overrides,issue_date}',payment_record.review_metadata#>>'{normalization,approved,values,issue_date}')))
       or (new.match_method='same_photo_contextual' and (
          new.payment_result is distinct from 'confirmed'
          or new.evidence->>'ai_relationship' is distinct from 'linked'
          or new.evidence->>'physical_relation' is distinct from 'same_photo_separate_papers'
          or case when coalesce(new.evidence->>'gratuity_minor','') ~ '^[0-9]{1,14}
       or not exists (
          select 1 from public.billy_intake_jobs e
          join public.billy_intake_jobs p on p.batch_id=e.batch_id and p.organization_id=e.organization_id and p.created_by=e.created_by
          join public.billy_intake_jobs b on b.id=e.batch_id and b.organization_id=e.organization_id and b.created_by=e.created_by
          where e.id=expense_record.id and p.id=payment_record.id
            and e.organization_id=new.organization_id
            and e.created_by=expense_record.created_by and p.created_by=payment_record.created_by
            and e.source_sha256=expense_record.source_sha256 and p.source_sha256=payment_record.source_sha256
            and e.source_sha256<>p.source_sha256
            and expense_record.review_metadata->>'intake_submission_id'=e.id::text
            and payment_record.review_metadata->>'intake_submission_id'=p.id::text
            and e.nested_parent_id is null and p.nested_parent_id is null
            and b.status='split' and b.source_mime in ('image/jpeg','image/png')
            and b.classification#>>'{separation,kind}'='independent_photo_papers'
            and (select count(*) from public.billy_intake_jobs s where s.organization_id=e.organization_id and s.batch_id=b.id) between 2 and 4
            and not exists (
              select 1 from public.billy_intake_jobs s
              left join public.document_records r on r.id=s.id and r.organization_id=s.organization_id
              where s.organization_id=e.organization_id and s.batch_id=b.id
                and (r.state is distinct from 'approved' or s.created_by is distinct from e.created_by)
            )
       ) then
      raise exception 'Same-photo match requires a physically nested POS slip or verified approved split-photo siblings';
    end if;
  end if;
  if not exists (select 1 from public.organization_memberships
    where organization_id=new.organization_id and user_id=new.created_by) then
    raise exception 'Financial link actor must belong to the team';
  end if;
  return new;
end $function$;

                    and coalesce(new.evidence->>'document_total_minor','') ~ '^[0-9]{1,14}
       or not exists (
          select 1 from public.billy_intake_jobs e
          join public.billy_intake_jobs p on p.batch_id=e.batch_id and p.organization_id=e.organization_id and p.created_by=e.created_by
          join public.billy_intake_jobs b on b.id=e.batch_id and b.organization_id=e.organization_id and b.created_by=e.created_by
          where e.id=expense_record.id and p.id=payment_record.id
            and e.organization_id=new.organization_id
            and e.created_by=expense_record.created_by and p.created_by=payment_record.created_by
            and e.source_sha256=expense_record.source_sha256 and p.source_sha256=payment_record.source_sha256
            and e.source_sha256<>p.source_sha256
            and expense_record.review_metadata->>'intake_submission_id'=e.id::text
            and payment_record.review_metadata->>'intake_submission_id'=p.id::text
            and e.nested_parent_id is null and p.nested_parent_id is null
            and b.status='split' and b.source_mime in ('image/jpeg','image/png')
            and b.classification#>>'{separation,kind}'='independent_photo_papers'
            and (select count(*) from public.billy_intake_jobs s where s.organization_id=e.organization_id and s.batch_id=b.id) between 2 and 4
            and not exists (
              select 1 from public.billy_intake_jobs s
              left join public.document_records r on r.id=s.id and r.organization_id=s.organization_id
              where s.organization_id=e.organization_id and s.batch_id=b.id
                and (r.state is distinct from 'approved' or s.created_by is distinct from e.created_by)
            )
       ) then
      raise exception 'Same-photo match requires a physically nested POS slip or verified approved split-photo siblings';
    end if;
  end if;
  if not exists (select 1 from public.organization_memberships
    where organization_id=new.organization_id and user_id=new.created_by) then
    raise exception 'Financial link actor must belong to the team';
  end if;
  return new;
end $function$;

                    and coalesce(new.evidence->>'payment_total_minor','') ~ '^[0-9]{1,14}
       or not exists (
          select 1 from public.billy_intake_jobs e
          join public.billy_intake_jobs p on p.batch_id=e.batch_id and p.organization_id=e.organization_id and p.created_by=e.created_by
          join public.billy_intake_jobs b on b.id=e.batch_id and b.organization_id=e.organization_id and b.created_by=e.created_by
          where e.id=expense_record.id and p.id=payment_record.id
            and e.organization_id=new.organization_id
            and e.created_by=expense_record.created_by and p.created_by=payment_record.created_by
            and e.source_sha256=expense_record.source_sha256 and p.source_sha256=payment_record.source_sha256
            and e.source_sha256<>p.source_sha256
            and expense_record.review_metadata->>'intake_submission_id'=e.id::text
            and payment_record.review_metadata->>'intake_submission_id'=p.id::text
            and e.nested_parent_id is null and p.nested_parent_id is null
            and b.status='split' and b.source_mime in ('image/jpeg','image/png')
            and b.classification#>>'{separation,kind}'='independent_photo_papers'
            and (select count(*) from public.billy_intake_jobs s where s.organization_id=e.organization_id and s.batch_id=b.id) between 2 and 4
            and not exists (
              select 1 from public.billy_intake_jobs s
              left join public.document_records r on r.id=s.id and r.organization_id=s.organization_id
              where s.organization_id=e.organization_id and s.batch_id=b.id
                and (r.state is distinct from 'approved' or s.created_by is distinct from e.created_by)
            )
       ) then
      raise exception 'Same-photo match requires a physically nested POS slip or verified approved split-photo siblings';
    end if;
  end if;
  if not exists (select 1 from public.organization_memberships
    where organization_id=new.organization_id and user_id=new.created_by) then
    raise exception 'Financial link actor must belong to the team';
  end if;
  return new;
end $function$;

             then (new.evidence->>'document_total_minor')::bigint <> new.amount_minor
               or (new.evidence->>'gratuity_minor')::bigint > new.amount_minor / 2
               or private.billy_financial_amount_minor(payment_record.review_metadata) is distinct from new.amount_minor + (new.evidence->>'gratuity_minor')::bigint
               or (new.evidence->>'payment_total_minor')::bigint <> new.amount_minor + (new.evidence->>'gratuity_minor')::bigint
               or ((new.evidence->>'gratuity_minor')::bigint > 0 and
                    (coalesce(expense_record.reviewed_data->>'gratuity_offer','')='' or coalesce(new.evidence->>'ai_tip_quote','')=''))
             else true end
          or coalesce(payment_record.review_metadata#>>'{normalization,approved,values,payment_date}',payment_record.review_metadata#>>'{normalization,approved,values,issue_date}') is null
          or exists(select 1 from (values
              (expense_record.review_metadata#>>'{financial_overrides,issue_date}'),
              (expense_record.review_metadata#>>'{normalization,approved,values,issue_date}'),
              (expense_record.review_metadata#>>'{normalization,approved,values,payment_date}'),
              (expense_record.review_metadata#>>'{normalization,approved,values,service_date}')) as dates(day)
              where day is not null and day is distinct from coalesce(payment_record.review_metadata#>>'{normalization,approved,values,payment_date}',payment_record.review_metadata#>>'{normalization,approved,values,issue_date}'))
       ))
       or not exists (
          select 1 from public.billy_intake_jobs e
          join public.billy_intake_jobs p on p.batch_id=e.batch_id and p.organization_id=e.organization_id and p.created_by=e.created_by
          join public.billy_intake_jobs b on b.id=e.batch_id and b.organization_id=e.organization_id and b.created_by=e.created_by
          where e.id=expense_record.id and p.id=payment_record.id
            and e.organization_id=new.organization_id
            and e.created_by=expense_record.created_by and p.created_by=payment_record.created_by
            and e.source_sha256=expense_record.source_sha256 and p.source_sha256=payment_record.source_sha256
            and e.source_sha256<>p.source_sha256
            and expense_record.review_metadata->>'intake_submission_id'=e.id::text
            and payment_record.review_metadata->>'intake_submission_id'=p.id::text
            and e.nested_parent_id is null and p.nested_parent_id is null
            and b.status='split' and b.source_mime in ('image/jpeg','image/png')
            and b.classification#>>'{separation,kind}'='independent_photo_papers'
            and (select count(*) from public.billy_intake_jobs s where s.organization_id=e.organization_id and s.batch_id=b.id) between 2 and 4
            and not exists (
              select 1 from public.billy_intake_jobs s
              left join public.document_records r on r.id=s.id and r.organization_id=s.organization_id
              where s.organization_id=e.organization_id and s.batch_id=b.id
                and (r.state is distinct from 'approved' or s.created_by is distinct from e.created_by)
            )
       ) then
      raise exception 'Same-photo match requires a physically nested POS slip or verified approved split-photo siblings';
    end if;
  end if;
  if not exists (select 1 from public.organization_memberships
    where organization_id=new.organization_id and user_id=new.created_by) then
    raise exception 'Financial link actor must belong to the team';
  end if;
  return new;
end $function$;
