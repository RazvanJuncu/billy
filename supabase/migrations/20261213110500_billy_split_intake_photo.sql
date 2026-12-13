-- Atomically stage distinct image papers as independent root jobs.
-- Existing batch_id/page_from slots identify each paper; the parent keeps the original photo.
create or replace function public.billy_split_intake_photo(p_job uuid,p_lease uuid,p_org uuid,p_actor uuid,p_boxes jsonb,p_children jsonb)
returns boolean language plpgsql set search_path='' as $$
declare parent public.billy_intake_jobs%rowtype;
 child jsonb; rect jsonb; slot integer:=1; total bigint:=0; n integer;
begin
 select * into parent from public.billy_intake_jobs where id=p_job and organization_id=p_org
 and source_mime in ('image/jpeg','image/png') and batch_id is null and nested_parent_id is null and nested_boxes is null
 and ((p_lease is not null and p_actor is null and status='running' and lease_token=p_lease)
   or (p_lease is null and p_actor is not null and status='needs_type' and attention_kind='layout'))
 for update;
 if not found then return false; end if;
 if p_actor is not null and not exists(select 1 from public.organization_memberships where organization_id=p_org and user_id=p_actor and role in ('owner','reviewer')) then return false; end if;
 if jsonb_typeof(p_boxes) is distinct from 'array' or jsonb_typeof(p_children) is distinct from 'array' then raise exception 'Invalid photo batch'; end if;
 n:=jsonb_array_length(p_children);
 if n not between 2 and 4 or jsonb_array_length(p_boxes)<>n then raise exception 'Invalid photo batch'; end if;
 for child in select value from jsonb_array_elements(p_children) loop
   if (child->>'slot')::integer is distinct from slot then raise exception 'Invalid photo slot'; end if;
   rect:=p_boxes->(slot-1);
   if (rect->>'x1')::integer not between 0 and 1000 or (rect->>'y1')::integer not between 0 and 1000
   or (rect->>'x2')::integer not between 0 and 1000 or (rect->>'y2')::integer not between 0 and 1000
   or (rect->>'x2')::integer-(rect->>'x1')::integer<80 or (rect->>'y2')::integer-(rect->>'y1')::integer<80
   then raise exception 'Invalid paper boundaries'; end if;
   total:=total+(child->>'source_bytes')::integer;
   if total>20971520 then raise exception 'Photo batch too large'; end if;
   insert into public.billy_intake_jobs(organization_id,created_by,filename,source_mime,source_sha256,source_bytes,source_b64,batch_id,page_from,page_to)
    values(parent.organization_id,parent.created_by,child->>'filename','image/jpeg',child->>'source_sha256',(child->>'source_bytes')::integer,child->>'source_b64',parent.id,slot,slot);
   slot:=slot+1;
 end loop;
 update public.billy_intake_jobs set status='split',lease_token=null,lease_until=null,attention_kind=null,attention_reason=null,
  classified_by=coalesce(p_actor,classified_by),classification=coalesce(classification,'{}'::jsonb)||jsonb_build_object('separation',jsonb_build_object('kind','independent_photo_papers','boxes',p_boxes,'reviewed',p_actor is not null)),updated_at=now() where id=parent.id;
 return true;
end;
$$;
revoke all on function public.billy_split_intake_photo(uuid,uuid,uuid,uuid,jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.billy_split_intake_photo(uuid,uuid,uuid,uuid,jsonb,jsonb) to service_role;
