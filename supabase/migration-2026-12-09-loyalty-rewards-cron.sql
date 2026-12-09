-- Craft Rewards: nightly expiry at 04:00 Malaysia time (20:00 UTC). Run after migration-2026-12-09-loyalty-rewards.sql.
-- member_expire_points() marks pending codes past their time 'expired', then expires the points of members not seen
-- for member_settings.expiry_months (0 = never). Safe to re-run.
do $$ begin
  if to_regprocedure('public.member_expire_points()') is null then
    raise exception 'STOP: run migration-2026-12-09-loyalty-rewards.sql first';
  end if;
  if not exists (select 1 from pg_extension where extname = 'pg_cron') then
    raise exception 'STOP: enable pg_cron first (Database → Extensions)';
  end if;
end $$;
select cron.unschedule('member-expire-daily') where exists (select 1 from cron.job where jobname = 'member-expire-daily');
select cron.schedule('member-expire-daily', '0 20 * * *', $$select public.member_expire_points()$$);
select 'member-expire-daily scheduled' as result;
