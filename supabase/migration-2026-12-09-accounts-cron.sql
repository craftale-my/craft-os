-- ============================================================================
-- Craft OS — Accounts on AutoCount: the two jobs (2026-12-09). Run on craft-os-dev after
-- migration-2026-12-09-accounts.sql, once the Edge Function `autocount` is deployed and the two Vault secrets
-- exist (plan Task 9). Idempotent — safe to re-run.
--
-- autocount_call_job(action) POSTs {"action": push_queue | sync_job} to the Edge Function with header
-- x-autocount-job-secret; the URL and the secret are read from Vault and never written here.
--   autocount-push  every 5 minutes: send approved drafts that are still waiting
--   autocount-sync  19:00 UTC = 03:00 Malaysia time: refresh master data
-- ============================================================================

do $$ begin
  if to_regclass('public.ac_drafts') is null then
    raise exception 'STOP: run migration-2026-12-09-accounts.sql first (ac_drafts is missing)';
  end if;
  if not exists (select 1 from pg_extension where extname = 'pg_cron') then
    raise exception 'STOP: enable pg_cron first (Database → Extensions)';
  end if;
  if (select count(*) from vault.secrets where name in ('autocount_job_secret', 'autocount_function_url')) <> 2 then
    raise exception 'STOP: add the Vault secrets autocount_job_secret and autocount_function_url first';
  end if;
end $$;

create extension if not exists pg_net;

create or replace function autocount_call_job(p_action text) returns bigint
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_url    text;
  v_secret text;
begin
  if p_action is null or p_action not in ('push_queue', 'sync_job') then
    raise exception 'autocount_call_job: the action is push_queue or sync_job';
  end if;
  select decrypted_secret into v_url from vault.decrypted_secrets where name = 'autocount_function_url';
  select decrypted_secret into v_secret from vault.decrypted_secrets where name = 'autocount_job_secret';
  if v_url is null or v_secret is null then
    raise exception 'autocount_call_job: the Vault secrets autocount_function_url and autocount_job_secret are missing';
  end if;
  return net.http_post(
    url := v_url,
    body := jsonb_build_object('action', p_action),
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-autocount-job-secret', v_secret),
    timeout_milliseconds := 120000);
end $$;
revoke all on function autocount_call_job(text) from public, anon, authenticated;

select cron.schedule('autocount-push', '*/5 * * * *', 'select public.autocount_call_job(''push_queue'')');
select cron.schedule('autocount-sync', '0 19 * * *', 'select public.autocount_call_job(''sync_job'')');

notify pgrst, 'reload schema';
select 'accounts cron applied' as result;
