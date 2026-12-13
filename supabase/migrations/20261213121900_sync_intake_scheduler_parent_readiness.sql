-- Use the same scoped readiness predicate in the scheduler and lease claim.
-- Keep existing scheduler credentials in Vault and preserve all other filters.
create or replace function public.billy_intake_parent_ready(p_parent uuid,p_org uuid,p_creator uuid)
returns boolean language sql stable security invoker set search_path='' as $$
  select p_parent is null or exists(
    select 1 from public.billy_intake_jobs p
    where p.id=p_parent and p.organization_id=p_org and p.created_by=p_creator
      and (p.status='done' or (p.status='ready' and exists(
        select 1 from public.document_records d
        where d.id=p.id and d.organization_id=p.organization_id and d.created_by=p.created_by
          and d.parent_document_id is null and d.source_sha256=p.source_sha256
          and d.review_metadata->>'intake_submission_id'=p.id::text
          and d.state in ('extracted','approved')
      )))
  );
$$;
revoke all on function public.billy_intake_parent_ready(uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function public.billy_intake_parent_ready(uuid,uuid,uuid) to service_role;
-- Extract staged attachments once the parent has a durable, matching
-- extraction. Approval and archive checks are intentionally unchanged.
create or replace function public.billy_claim_intake()
returns setof public.billy_intake_jobs
language plpgsql security invoker set search_path='' as $$
begin
  if not pg_catalog.pg_try_advisory_xact_lock(684221,1) then return; end if;
  update public.billy_intake_jobs j set status='failed',lease_token=null,lease_until=null,
    attention_reason='Automatic processing timed out. HQ must inspect.',updated_at=now()
    where j.status='running' and j.lease_until<=now() and j.attempts>=3;
  if exists(select 1 from public.billy_intake_jobs where status='running' and lease_until>now()) then return; end if;
  return query with picked as (
    select j.id from public.billy_intake_jobs j where j.attempts<3 and
      public.billy_intake_parent_ready(j.nested_parent_id,j.organization_id,j.created_by) and
      ((j.status='queued' and j.run_after<=now()) or (j.status='running' and j.lease_until<=now()))
    order by j.created_at,j.id limit 1 for update of j skip locked
  ) update public.billy_intake_jobs j set status='running',attempts=j.attempts+1,
    lease_until=now()+interval '10 minutes',lease_token=gen_random_uuid(),updated_at=now()
    from picked where j.id=picked.id returning j.*;
end;
$$;
revoke all on function public.billy_claim_intake() from public,anon,authenticated;
grant execute on function public.billy_claim_intake() to service_role;

do $migration$
declare existing_id bigint; existing_command text; old_condition text := $predicate$(j.nested_parent_id is null or exists(select 1 from public.billy_intake_jobs p where p.id=j.nested_parent_id and p.status='done' and p.organization_id=j.organization_id and p.created_by=j.created_by))$predicate$;
begin
  select jobid,command into strict existing_id,existing_command from cron.job where jobname='billy-background-intake';
  if position(old_condition in existing_command)=0 then
    raise exception 'Unexpected intake scheduler predicate; inspect before replacing';
  end if;
  perform cron.alter_job(existing_id,command:=replace(existing_command,old_condition,'public.billy_intake_parent_ready(j.nested_parent_id,j.organization_id,j.created_by)'));
end;
$migration$;
