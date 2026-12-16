-- ============================================================================
-- Annual Leave on the schedule takes a day off the annual leave balance
-- (2026-12-16)
--
-- The schedule's leave picker left Annual Leave out: it could only be taken
-- through a leave request. A manager can now mark a day Annual Leave straight
-- on the schedule, and the day comes off the balance:
--
--   * scheduled_shifts.leave_type accepts 'annual'.
--   * The annual leave balance is the accrual ledger minus approved leave
--     requests, so the schedule day is recorded as one: saving the day adds an
--     approved one-day Annual Leave request linked to it
--     (leave_requests.scheduled_shift_id). Every balance (staff page, HR page,
--     year-end carry-over) counts it with no further change.
--   * Changing the day to something else, or clearing it, cancels that
--     request, which gives the day back.
--   * A day already covered by an approved Annual Leave request (applied for
--     in HR → Leave) is not charged a second time.
--   * The day is refused when less than one day of annual leave is available
--     (balance minus days held by pending requests).
--
-- Idempotent: safe to run more than once.
-- ============================================================================

alter table scheduled_shifts drop constraint if exists scheduled_shifts_leave_type_check;
alter table scheduled_shifts add constraint scheduled_shifts_leave_type_check
  check (leave_type in ('annual','medical','emergency','unpaid','maternity','public_holiday','rest_day','ph_off'));

-- No foreign key on purpose: the request must outlive a deleted schedule row
-- (it stays, cancelled, as the record of what happened).
alter table leave_requests add column if not exists scheduled_shift_id uuid;
comment on column leave_requests.scheduled_shift_id is
  'Set when the request was made by marking a schedule day Annual Leave. Cancelled when that day is changed or cleared.';

create unique index if not exists leave_requests_one_per_schedule_day
  on leave_requests (scheduled_shift_id)
  where scheduled_shift_id is not null and status = 'approved';

-- Annual leave days a staff member can still take: ledger, minus approved
-- days (annual in full, plus the annual part of Emergency Leave), minus days
-- held by pending annual / emergency requests. Same sums as the app.
create or replace function leave_al_available(p_staff_id uuid)
returns numeric language sql stable security definer set search_path = public as $$
  select round(
      coalesce((select sum(amount) from leave_accrual_log where staff_id = p_staff_id), 0)
    - coalesce((select sum(case when status = 'pending' or leave_type = 'annual'
                                then total_days else al_days end)
                  from leave_requests
                 where staff_id = p_staff_id
                   and leave_type in ('annual', 'emergency')
                   and status in ('approved', 'pending')), 0)
  , 1);
$$;

revoke all on function leave_al_available(uuid) from public, anon;
-- Used by the triggers below only; the app works the balance out itself.
revoke all on function leave_al_available(uuid) from authenticated;
grant execute on function leave_al_available(uuid) to service_role;

-- Is this date already paid for by an approved whole-day Annual Leave request?
create or replace function leave_al_day_covered(p_staff_id uuid, p_date date)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from leave_requests
     where staff_id = p_staff_id and leave_type = 'annual' and status = 'approved'
       and half_day is null and p_date between start_date and end_date);
$$;

revoke all on function leave_al_day_covered(uuid, date) from public, anon;
revoke all on function leave_al_day_covered(uuid, date) from authenticated;
grant execute on function leave_al_day_covered(uuid, date) to service_role;

-- 1. Check the balance before the row is saved.
create or replace function scheduled_shifts_annual_check()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_available numeric;
  v_name      text;
begin
  if new.leave_type is distinct from 'annual' then
    return new;
  end if;

  -- One balance check at a time per staff member.
  perform pg_advisory_xact_lock(hashtext('leave_al:' || new.staff_id::text));

  -- Already paid for: a request from HR → Leave, or this same day saved again
  -- (the app's upsert runs this trigger for its INSERT pass first).
  if leave_al_day_covered(new.staff_id, new.date) then
    return new;
  end if;

  v_available := leave_al_available(new.staff_id);
  -- An Annual Leave day being moved gives its own day back first.
  if tg_op = 'UPDATE' and old.leave_type = 'annual' and exists (
       select 1 from leave_requests
        where scheduled_shift_id = old.id and status = 'approved') then
    v_available := v_available + 1;
  end if;

  if v_available < 1 then
    select name into v_name from staff where id = new.staff_id;
    raise exception '% has % of annual leave left. A full day is needed.',
      coalesce(v_name, 'This staff member'),
      case when v_available <= 0 then 'no days'
           else trim(to_char(v_available, 'FM990.0')) || ' days' end
      using errcode = '23514';
  end if;
  return new;
end;
$$;

drop trigger if exists scheduled_shifts_annual_check_trg on scheduled_shifts;
create trigger scheduled_shifts_annual_check_trg
  before insert or update on scheduled_shifts
  for each row execute function scheduled_shifts_annual_check();

-- 2. Take the day off the balance / give it back after the row changes.
create or replace function scheduled_shifts_annual_sync()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  -- Give back the day the old row held, if the new row no longer holds it.
  if tg_op in ('UPDATE', 'DELETE') and old.leave_type = 'annual'
     and (tg_op = 'DELETE'
          or new.leave_type is distinct from 'annual'
          or new.date <> old.date or new.staff_id <> old.staff_id) then
    update leave_requests set status = 'cancelled'
     where scheduled_shift_id = old.id and status = 'approved';
  end if;

  if tg_op in ('INSERT', 'UPDATE') and new.leave_type = 'annual'
     and not leave_al_day_covered(new.staff_id, new.date) then
    insert into leave_requests
      (staff_id, leave_type, start_date, end_date, total_days, reason,
       status, reviewed_by, reviewed_at, scheduled_shift_id)
    values
      (new.staff_id, 'annual', new.date, new.date, 1, 'Marked on the schedule',
       'approved', new.created_by, now(), new.id);
  end if;

  return null;
end;
$$;

drop trigger if exists scheduled_shifts_annual_sync_trg on scheduled_shifts;
create trigger scheduled_shifts_annual_sync_trg
  after insert or update or delete on scheduled_shifts
  for each row execute function scheduled_shifts_annual_sync();

-- ============================================================================
-- VERIFY (read-only)
-- ============================================================================
-- select pg_get_constraintdef(oid) from pg_constraint
--  where conname = 'scheduled_shifts_leave_type_check';                       -- lists 'annual'
-- select tgname from pg_trigger where tgname in
--   ('scheduled_shifts_annual_check_trg','scheduled_shifts_annual_sync_trg'); -- 2 rows
-- select column_name from information_schema.columns
--  where table_name = 'leave_requests' and column_name = 'scheduled_shift_id'; -- 1 row
