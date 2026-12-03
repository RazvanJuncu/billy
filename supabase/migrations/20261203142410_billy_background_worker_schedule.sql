-- Cron wakes the leased worker only for due attachments. Credentials live in Vault,
-- not the repository or the client. A fresh install is inert until provisioned.
create extension if not exists pg_cron;
create extension if not exists pg_net with schema extensions;
select cron.schedule('billy-background-attachments','30 seconds',$job$
 select net.http_post(
   url := (select decrypted_secret from vault.decrypted_secrets where name='billy_background_project_url') || '/functions/v1/billy-vision/api/vision/background-run',
   headers := jsonb_build_object('Content-Type','application/json',
     'Authorization','Bearer '||(select decrypted_secret from vault.decrypted_secrets where name='billy_background_anon'),
     'apikey',(select decrypted_secret from vault.decrypted_secrets where name='billy_background_anon'),
     'X-Billy-Worker',(select decrypted_secret from vault.decrypted_secrets where name='billy_background_worker')),
   body := '{}'::jsonb, timeout_milliseconds := 145000
 ) where exists (
   select 1 from public.billy_background_jobs j
   join public.document_records p on p.id=j.parent_id and p.organization_id=j.organization_id and p.created_by=j.created_by
   where p.state='approved' and p.original_storage_key is not null
     and ((j.status='queued' and j.run_after<=now() and j.attempts<3)
       or (j.status='running' and j.lease_until<=now()))
 ) and (select count(*) from vault.decrypted_secrets where name in
   ('billy_background_project_url','billy_background_anon','billy_background_worker'))=3
   and exists(select 1 from public.billy_background_worker_auth);
$job$);
