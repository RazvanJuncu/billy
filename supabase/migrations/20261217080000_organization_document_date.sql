-- Retain existing owner scope, locking and grants; accept calendar date only.
create or replace function public.billy_organize_with_vendor(
  p_org uuid,
  p_actor uuid,
  p_record uuid,
  p_fields jsonb,
  p_vendor_id uuid,
  p_new_name text,
  p_new_key text,
  p_source_alias text,
  p_source_key text
) returns jsonb
language plpgsql security invoker set search_path = ''
as $$
declare
  r public.document_records%rowtype;
  v_id uuid;
  v_name text;
  v_alias_owner uuid;
  v_overrides jsonb;
  v_metadata jsonb;
  v_key text;
  v_read text;
begin
  if not exists (
    select 1 from public.organization_memberships
    where organization_id = p_org and user_id = p_actor
  ) then
    raise exception 'Organization membership required';
  end if;
  select * into r from public.document_records
   where id = p_record and organization_id = p_org and created_by = p_actor
     and state = 'approved' and parent_document_id is null
   for update;
  if not found then
    raise exception 'Approved parent document not owned by operator';
  end if;
  if p_fields is null or jsonb_typeof(p_fields) <> 'object' then
    raise exception 'Invalid organization fields';
  end if;
  for v_key in select jsonb_object_keys(p_fields) loop
    if v_key not in ('aircraft','airport','service','document_date') or
       jsonb_typeof(p_fields->v_key) <> 'string' then
      raise exception 'Invalid organization field';
    end if;
    if v_key = 'document_date' then
      if (p_fields->>v_key) !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2} is null) = (p_new_name is null) then
    raise exception 'Select one existing or new vendor';
  end if;
  if p_vendor_id is not null then
    select display_name into v_name from public.billy_vendors
      where organization_id = p_org and id = p_vendor_id;
    if not found then raise exception 'Vendor not in this team'; end if;
    v_id := p_vendor_id;
  else
    if p_new_key is null or length(p_new_key) not between 2 and 160 or
       p_new_name is null or length(trim(p_new_name)) not between 2 and 120 then
      raise exception 'Invalid new vendor';
    end if;
    insert into public.billy_vendors(organization_id,display_name,name_key,created_by)
      values(p_org,p_new_name,p_new_key,p_actor)
      on conflict (organization_id,name_key) do nothing
      returning id,display_name into v_id,v_name;
    if v_id is null then
      select id,display_name into v_id,v_name from public.billy_vendors
        where organization_id=p_org and name_key=p_new_key;
    end if;
  end if;
  -- Prevent forged source names from creating arbitrary aliases. No AI text
  -- is overwritten; the alias points back to the originally approved reading.
  v_read := coalesce(
    nullif(btrim(r.reviewed_data->>'supplier_name'),''),
    nullif(btrim(r.reviewed_data->>'property_name'),''),
    nullif(btrim(r.reviewed_data->>'operator_name'),''),
    nullif(btrim(r.extracted_data->>'supplier_name'),''),
    nullif(btrim(r.extracted_data->>'property_name'),''),
    nullif(btrim(r.extracted_data->>'operator_name'),'')
  );
  if p_source_key is not null then
    if v_read is null or p_source_alias is distinct from v_read or
       length(p_source_key) not between 2 and 160 then
      raise exception 'Alias does not match the approved source';
    end if;
    insert into public.billy_vendor_aliases
      (organization_id,alias_key,vendor_id,source_text,created_by)
      values(p_org,p_source_key,v_id,p_source_alias,p_actor)
      on conflict (organization_id,alias_key) do nothing;
    select vendor_id into v_alias_owner from public.billy_vendor_aliases
      where organization_id=p_org and alias_key=p_source_key;
    if v_alias_owner is distinct from v_id then
      raise exception 'Alias already belongs to a different vendor';
    end if;
  end if;
  v_overrides := coalesce(r.review_metadata->'organization_overrides','{}'::jsonb)
    || p_fields || jsonb_build_object('vendor',v_name,'vendor_id',v_id);
  v_metadata := coalesce(r.review_metadata,'{}'::jsonb)
    || jsonb_build_object(
      'organization_overrides',v_overrides,
      'organization_audit',jsonb_build_object(
        'verified_by',p_actor,'verified_at',now(),
        'source','operator_verified',
        'fields',(select coalesce(jsonb_agg(f.key),'[]'::jsonb)
          from jsonb_object_keys(v_overrides) as f(key) where f.key <> 'vendor_id')
      )
    );
  update public.document_records
    set review_metadata=v_metadata
    where id=p_record and organization_id=p_org and created_by=p_actor;
  return jsonb_build_object('organization_overrides',v_overrides,'vendor_id',v_id);
end $$;
revoke all on function public.billy_organize_with_vendor(
  uuid,uuid,uuid,jsonb,uuid,text,text,text,text) from public, anon, authenticated;
grant execute on function public.billy_organize_with_vendor(
  uuid,uuid,uuid,jsonb,uuid,text,text,text,text) to service_role;

 then
        raise exception 'Invalid document date';
      end if;
      if to_char((p_fields->>v_key)::date,'YYYY-MM-DD') <> p_fields->>v_key then
        raise exception 'Invalid document date';
      end if;
    end if;
  end loop;
  if (p_vendor_id is null) = (p_new_name is null) then
    raise exception 'Select one existing or new vendor';
  end if;
  if p_vendor_id is not null then
    select display_name into v_name from public.billy_vendors
      where organization_id = p_org and id = p_vendor_id;
    if not found then raise exception 'Vendor not in this team'; end if;
    v_id := p_vendor_id;
  else
    if p_new_key is null or length(p_new_key) not between 2 and 160 or
       p_new_name is null or length(trim(p_new_name)) not between 2 and 120 then
      raise exception 'Invalid new vendor';
    end if;
    insert into public.billy_vendors(organization_id,display_name,name_key,created_by)
      values(p_org,p_new_name,p_new_key,p_actor)
      on conflict (organization_id,name_key) do nothing
      returning id,display_name into v_id,v_name;
    if v_id is null then
      select id,display_name into v_id,v_name from public.billy_vendors
        where organization_id=p_org and name_key=p_new_key;
    end if;
  end if;
  -- Prevent forged source names from creating arbitrary aliases. No AI text
  -- is overwritten; the alias points back to the originally approved reading.
  v_read := coalesce(
    nullif(btrim(r.reviewed_data->>'supplier_name'),''),
    nullif(btrim(r.reviewed_data->>'property_name'),''),
    nullif(btrim(r.reviewed_data->>'operator_name'),''),
    nullif(btrim(r.extracted_data->>'supplier_name'),''),
    nullif(btrim(r.extracted_data->>'property_name'),''),
    nullif(btrim(r.extracted_data->>'operator_name'),'')
  );
  if p_source_key is not null then
    if v_read is null or p_source_alias is distinct from v_read or
       length(p_source_key) not between 2 and 160 then
      raise exception 'Alias does not match the approved source';
    end if;
    insert into public.billy_vendor_aliases
      (organization_id,alias_key,vendor_id,source_text,created_by)
      values(p_org,p_source_key,v_id,p_source_alias,p_actor)
      on conflict (organization_id,alias_key) do nothing;
    select vendor_id into v_alias_owner from public.billy_vendor_aliases
      where organization_id=p_org and alias_key=p_source_key;
    if v_alias_owner is distinct from v_id then
      raise exception 'Alias already belongs to a different vendor';
    end if;
  end if;
  v_overrides := coalesce(r.review_metadata->'organization_overrides','{}'::jsonb)
    || p_fields || jsonb_build_object('vendor',v_name,'vendor_id',v_id);
  v_metadata := coalesce(r.review_metadata,'{}'::jsonb)
    || jsonb_build_object(
      'organization_overrides',v_overrides,
      'organization_audit',jsonb_build_object(
        'verified_by',p_actor,'verified_at',now(),
        'source','operator_verified',
        'fields',(select coalesce(jsonb_agg(f.key),'[]'::jsonb)
          from jsonb_object_keys(v_overrides) as f(key) where f.key <> 'vendor_id')
      )
    );
  update public.document_records
    set review_metadata=v_metadata
    where id=p_record and organization_id=p_org and created_by=p_actor;
  return jsonb_build_object('organization_overrides',v_overrides,'vendor_id',v_id);
end $$;
revoke all on function public.billy_organize_with_vendor(
  uuid,uuid,uuid,jsonb,uuid,text,text,text,text) from public, anon, authenticated;
grant execute on function public.billy_organize_with_vendor(
  uuid,uuid,uuid,jsonb,uuid,text,text,text,text) to service_role;

