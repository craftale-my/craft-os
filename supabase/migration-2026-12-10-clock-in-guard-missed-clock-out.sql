-- 2026-12-10 hotfix: staff could not clock in.
--
-- migration-2026-12-10-hr-gaps.sql (live 2026-12-09) added
-- attendance.missed_clock_out boolean NOT NULL DEFAULT false. The BEFORE INSERT
-- guard attendance_guard_self_insert() (migration-2026-09-02-late-reason-
-- notifications.sql) rejects any non-whitelisted column that differs from the
-- defaults it knows about, and it did not know this one. So every self
-- clock-in by a non-supervisor failed with:
--   "... Not allowed here: missed_clock_out. Nothing was saved."
--
-- Fix: add 'missed_clock_out', false to v_defaults. Patched in place from the
-- live definition so nothing else in the function changes. Safe to re-run.
-- Applied on prod (yfsoesxzurzjdwstszru) 2026-12-10 07:2x MYT; verified with
-- rolled-back test inserts as a trainee (fresh row and existing row upsert).
--
-- Rule for later: any new attendance column with a non-null DEFAULT must be
-- whitelisted or added to v_defaults in attendance_guard_self_insert().

do $x$
declare
  d text := pg_get_functiondef('public.attendance_guard_self_insert'::regproc);
begin
  if position('missed_clock_out' in d) = 0 then
    execute replace(d, '''late_excused'', false',
                       '''late_excused'', false, ''missed_clock_out'', false');
  end if;
end
$x$;
