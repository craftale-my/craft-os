-- Product Launch: the daily job. Runs after migration-2026-12-15-product-launch.sql.
-- 20:10 UTC = 04:10 Malaysia time. Safe to run twice.
do $$
begin
  if not exists (select 1 from pg_proc where proname = 'launch_daily') then
    raise exception 'STOP: run migration-2026-12-15-product-launch.sql first';
  end if;
  if not exists (select 1 from pg_extension where extname = 'pg_cron') then
    raise exception 'STOP: enable pg_cron first (Database → Extensions)';
  end if;
end $$;
select cron.unschedule('launch-daily') where exists (select 1 from cron.job where jobname = 'launch-daily');
select cron.schedule('launch-daily', '10 20 * * *', $$select public.launch_daily()$$);
select 'launch-daily scheduled' as result;
