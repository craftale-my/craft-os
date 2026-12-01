-- ============================================================================
-- Schedule rules per staff member (2026-12-01)
--
-- Empty schedule days used to show as "Off". The schedule now treats an empty
-- day as "Not set": every day of every rostered staff member must hold a shift,
-- a Rest Day or a leave. Two per-staff settings make that workable:
--
--   staff.rest_days_per_week  how many Rest Days this person may have in one
--                             Mon–Sun week (default 1, 0–7). Replaces the old
--                             fixed "one per week" unique index.
--   staff.needs_schedule      false for people who are not on the roster
--                             (owner, office, bot accounts). They are left out
--                             of the grid and never count as gaps.
--
-- Only schedulers (the same people the scheduled_shifts_manage policy lets
-- write the schedule) may change either setting — staff_update RLS lets any
-- staff member update their own row, so a trigger guards the two columns.
--
-- Idempotent: safe to run more than once.
-- ============================================================================

-- 1. Settings columns.
alter table staff add column if not exists rest_days_per_week smallint not null default 1;
alter table staff add column if not exists needs_schedule boolean not null default true;

alter table staff drop constraint if exists staff_rest_days_per_week_check;
alter table staff add constraint staff_rest_days_per_week_check
  check (rest_days_per_week between 0 and 7);

-- 2. Who counts as a scheduler. Mirrors the scheduled_shifts_manage policy.
create or replace function is_scheduler()
returns boolean
language sql
stable
set search_path = public
as $$
  select coalesce(current_rank() in ('supervisor','manager'), false)
      or coalesce(current_system_role() in ('supervisor','manager','admin','owner'), false)
$$;

-- 3. Guard the two columns against self-edits by ordinary staff.
create or replace function staff_guard_schedule_rules()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.rest_days_per_week is not distinct from old.rest_days_per_week
     and new.needs_schedule is not distinct from old.needs_schedule then
    return new;
  end if;
  if auth.uid() is null then
    return new;  -- service key / SQL editor
  end if;
  if not is_scheduler() then
    raise exception 'Only a supervisor or manager can change schedule rules.'
      using errcode = '42501';
  end if;
  return new;
end;
$$;

drop trigger if exists staff_guard_schedule_rules_trg on staff;
create trigger staff_guard_schedule_rules_trg
  before update on staff
  for each row execute function staff_guard_schedule_rules();

-- 4. Rest days per week: replace the fixed one-per-week index with a check
--    against the staff member's own limit.
drop index if exists scheduled_shifts_one_rest_day_per_week;

create or replace function scheduled_shifts_rest_day_limit()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_limit int;
  v_name  text;
  v_taken int;
begin
  if new.leave_type is distinct from 'rest_day' then
    return new;
  end if;

  -- Lock the staff row so two rest days saved at once cannot both pass.
  select rest_days_per_week, name into v_limit, v_name
  from staff where id = new.staff_id
  for update;

  select count(*) into v_taken
  from scheduled_shifts
  where staff_id = new.staff_id
    and leave_type = 'rest_day'
    and date_trunc('week', date::timestamp) = date_trunc('week', new.date::timestamp)
    and date <> new.date;

  if v_taken >= coalesce(v_limit, 1) then
    raise exception '% already has % rest day(s) this week (limit %).',
      coalesce(v_name, 'This staff member'), v_taken, coalesce(v_limit, 1)
      using errcode = '23514';
  end if;
  return new;
end;
$$;

drop trigger if exists scheduled_shifts_rest_day_limit_trg on scheduled_shifts;
create trigger scheduled_shifts_rest_day_limit_trg
  before insert or update of leave_type, date, staff_id on scheduled_shifts
  for each row execute function scheduled_shifts_rest_day_limit();

-- ============================================================================
-- VERIFY (read-only)
-- ============================================================================
-- select column_name, data_type, column_default from information_schema.columns
--  where table_name = 'staff' and column_name in ('rest_days_per_week','needs_schedule');
-- select indexname from pg_indexes where indexname = 'scheduled_shifts_one_rest_day_per_week';  -- 0 rows
-- select tgname from pg_trigger where tgname in
--   ('staff_guard_schedule_rules_trg','scheduled_shifts_rest_day_limit_trg');                  -- 2 rows
