-- Admin-only, atomic requeue for an unapproved staged image or single-page PDF overlay family.
-- The worker must independently verify a PDF raster and every child crop before AI extraction.
-- Existing extraction and audit snapshots are retained by the worker.
create or replace function public.billy_requeue_intake_family(p_root uuid,p_org uuid,p_creator uuid)
returns uuid language plpgsql security invoker set search_path='' as $$
declare root public.billy_intake_jobs%rowtype;
  member public.billy_intake_jobs%rowtype;
  doc public.document_records%rowtype;
  request_id uuid:=gen_random_uuid();
  family_ids uuid[];
  found_record boolean;
begin
  select * into root from public.billy_intake_jobs where id=p_root
    and organization_id=p_org and created_by=p_creator and nested_parent_id is null
    for update;
  if not found or root.status<>'ready' or root.batch_id is not null
     or root.source_mime not in ('image/jpeg','image/png','application/pdf') or root.source_b64 is null
     or jsonb_typeof(root.nested_boxes) is distinct from 'array' then
    raise exception 'Root is not an unapproved staged image or PDF overlay family';
  end if;
  perform 1 from public.billy_intake_jobs where nested_parent_id=p_root order by id for update;
  select array_agg(id order by id) into family_ids from public.billy_intake_jobs
    where id=p_root or nested_parent_id=p_root;
  if cardinality(family_ids) not between 2 and 4 or
     cardinality(family_ids)<>jsonb_array_length(root.nested_boxes)+1 then
    raise exception 'Incomplete staged family';
  end if;
  perform 1 from public.document_records where id=any(family_ids) order by id for update;
  for member in select * from public.billy_intake_jobs where id=any(family_ids) loop
    if member.organization_id<>p_org or member.created_by<>p_creator or
       member.status not in ('ready','needs_type','failed') or
       (member.source_mime not in ('image/jpeg','image/png') and not (member.id=p_root and member.source_mime='application/pdf')) or member.source_b64 is null or
       member.lease_token is not null or member.lease_until is not null or
       (member.id<>p_root and (member.nested_boxes is not null or member.nested_slot is null or
        root.nested_boxes->(member.nested_slot-1)->>'label' is null)) then
      raise exception 'Family member is not eligible';
    end if;
    select * into doc from public.document_records where id=member.id;
    found_record:=found;
    if found_record then
      if doc.organization_id<>p_org or doc.created_by<>p_creator or doc.state<>'extracted' or
         doc.parent_document_id is distinct from member.nested_parent_id or
         doc.source_sha256 is distinct from member.source_sha256 or
         doc.review_metadata->>'intake_submission_id' is distinct from member.id::text or
         doc.reviewed_data is not null or doc.original_storage_key is not null or doc.approved_at is not null or
         doc.review_metadata->>'reprocess_request' is not null or doc.review_metadata->>'reprocess_audit_pending' is not null or
         coalesce(doc.review_metadata#>>'{classification,profile}','unknown')='unknown' or
         (member.id<>p_root and doc.review_metadata#>>'{classification,profile}' is distinct from root.nested_boxes->(member.nested_slot-1)->>'label') then
        raise exception 'Existing extraction is not safe to reprocess';
      end if;
      update public.document_records set review_metadata=jsonb_set(review_metadata,'{reprocess_request}',to_jsonb(request_id::text),true) where id=member.id;
    elsif member.id=p_root or member.status='ready' then
      raise exception 'Expected extraction is missing';
    end if;
  end loop;
  if exists(select 1 from public.billy_financial_links where expense_document_id=any(family_ids) or payment_document_id=any(family_ids)) then
    raise exception 'Family has financial links';
  end if;
  update public.billy_intake_jobs set status='queued',attempts=0,run_after=now(),
    attention_kind=null,attention_reason=null,updated_at=now()
    where id=any(family_ids);
  return request_id;
end;
$$;
revoke all on function public.billy_requeue_intake_family(uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function public.billy_requeue_intake_family(uuid,uuid,uuid) to service_role;
