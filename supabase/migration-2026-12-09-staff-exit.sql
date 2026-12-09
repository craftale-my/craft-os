-- 2026-12-09 — Last working day and exit reason
-- Spec: docs/superpowers/specs/2026-12-09-resign-date-design.md
--
-- "Mark as Resigned" only set staff.status, so nothing recorded when someone
-- left or why. This adds:
--   staff.last_working_date   the last day the person works (may be future)
--   staff_exit                reason + note, hidden from the person themself
--   set_staff_exit()          record / change an exit            (manager tier)
--   clear_staff_exit()        cancel a planned exit / reactivate (manager tier)
--   staff-exit-daily          00:05 MYT: active staff whose last day has
--                             passed become 'resigned'
--   scheduled_shifts guard    nothing can be scheduled after the last day
--   backfill                  already-resigned staff get their last clock-in
--                             date (marked as an estimate)
--
-- status stays the single switch every screen reads; the date only decides
-- when it flips.
--
-- Additive and safe under the old bundle: its direct `update staff set status`
-- keeps working (section 3 stamps / clears the date for it).
--
-- Requires: migration-2026-07-06-rbac.sql (current_is_owner()),
--   migration-2026-10-23-staff-private.sql (can_read_staff_private()),
--   migration-2026-12-01-schedule-rules.sql (is_manager_tier()), pg_cron.
-- Idempotent: safe to re-run.

begin;

-- ── 1. Columns and table ─────────────────────────────────────────────────────
alter table staff add column if not exists last_working_date date;

create table if not exists staff_exit (
  staff_id     uuid primary key references staff(id) on delete cascade,
  exit_reason  text check (exit_reason in ('resigned','terminated','contract_ended','absconded','other')),
  exit_note    text,
  recorded_by  uuid references staff(id) on delete set null,
  recorded_at  timestamptz not null default now()
);
alter table staff_exit enable row level security;
revoke all on staff_exit from anon;
revoke insert, update, delete on staff_exit from authenticated;

-- Read: hr / manager / admin / owner, never the subject. No write policy:
-- rows change only through set_staff_exit() / clear_staff_exit().
drop policy if exists "staff_exit_select" on staff_exit;
create policy "staff_exit_select" on staff_exit for select to authenticated
  using (can_read_staff_private() and staff_id <> auth.uid());

-- ── 2. Remove what is scheduled after the last working day ───────────────────
-- Only rows dated today or later are removed: a last working day set in the
-- past must not rewrite the schedule history between that day and today.
create or replace function staff_exit_clear_schedule()
returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_today date := (now() at time zone 'Asia/Kuala_Lumpur')::date;
begin
  if new.last_working_date is null
     or new.last_working_date is not distinct from old.last_working_date then
    return null;
  end if;

  -- Leave put on the schedule wrote an attendance row (on_leave, or
  -- public_holiday for a holiday day off); remove the ones nobody has
  -- clocked against. Same test as the app's shouldClearLeaveAttendance().
  delete from attendance
   where staff_id = new.id
     and date > new.last_working_date and date >= v_today
     and status in ('on_leave','public_holiday') and clock_in is null;

  -- A row an attendance record points at (attendance.scheduled_shift_id)
  -- stays: something already happened on that day.
  delete from scheduled_shifts ss
   where ss.staff_id = new.id
     and ss.date > new.last_working_date and ss.date >= v_today
     and not exists (select 1 from attendance a where a.scheduled_shift_id = ss.id);
  return null;
end;
$$;

drop trigger if exists staff_exit_clear_schedule_trg on staff;
create trigger staff_exit_clear_schedule_trg
  after update of last_working_date on staff
  for each row execute function staff_exit_clear_schedule();

-- ── 3. Keep date and status consistent on any write to staff ─────────────────
-- Covers direct writes (old bundle, SQL editor) as well as the functions.
create or replace function staff_guard_exit()
returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_today date := (now() at time zone 'Asia/Kuala_Lumpur')::date;
begin
  if new.last_working_date is distinct from old.last_working_date
     and auth.uid() is not null and not is_manager_tier() then
    raise exception 'Only a manager can change a last working day.'
      using errcode = '42501';
  end if;

  if new.status is distinct from old.status then
    if new.status = 'resigned' and new.last_working_date is null then
      -- Resigned with no date given: it is today.
      new.last_working_date := v_today;
    elsif new.status = 'active'
          and new.last_working_date is not null and new.last_working_date <= v_today then
      -- Reactivated: a date that has passed would make the nightly job resign
      -- the person again. The exit record goes with it.
      new.last_working_date := null;
      delete from staff_exit where staff_id = new.id;
    end if;
  end if;
  return new;
end;
$$;

-- Fires after staff_guard_authority_update_trg (triggers run in name order),
-- so who may change status is already settled.
drop trigger if exists staff_guard_exit_trg on staff;
create trigger staff_guard_exit_trg
  before update on staff
  for each row execute function staff_guard_exit();

-- ── 4. Record or change an exit ──────────────────────────────────────────────
create or replace function set_staff_exit(
  p_staff_id          uuid,
  p_last_working_date date,
  p_reason            text,
  p_note              text default null
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_today   date := (now() at time zone 'Asia/Kuala_Lumpur')::date;
  v_target  staff%rowtype;
  v_status  text;
  v_cleared int;
begin
  if auth.uid() is null or not is_manager_tier() then
    raise exception 'Only a manager can record a staff member''s last working day.'
      using errcode = '42501';
  end if;
  if p_staff_id = auth.uid() then
    raise exception 'You cannot record your own last working day.' using errcode = '42501';
  end if;

  select * into v_target from staff where id = p_staff_id for update;
  if not found then
    raise exception 'Staff member not found.' using errcode = '22023';
  end if;
  if v_target.system_role = 'owner' and not current_is_owner() then
    raise exception 'Only the owner can change the owner''s status.' using errcode = '42501';
  end if;

  if p_last_working_date is null then
    raise exception 'Choose the last working day.' using errcode = '22023';
  end if;
  if p_reason is null
     or p_reason not in ('resigned','terminated','contract_ended','absconded','other') then
    raise exception 'Choose a reason.' using errcode = '22023';
  end if;
  if v_target.joined_at is not null and p_last_working_date < v_target.joined_at then
    raise exception 'The last working day cannot be before the join date (%).', v_target.joined_at
      using errcode = '22023';
  end if;
  if p_last_working_date > v_today + 366 then
    raise exception 'The last working day cannot be more than a year away.' using errcode = '22023';
  end if;

  v_status := case when p_last_working_date <= v_today then 'resigned' else 'active' end;

  -- Same rows staff_exit_clear_schedule() removes: the untouched leave
  -- attendance rows it deletes first do not hold a schedule row back.
  select count(*) into v_cleared from scheduled_shifts ss
   where ss.staff_id = p_staff_id
     and ss.date > p_last_working_date and ss.date >= v_today
     and not exists (select 1 from attendance a
                      where a.scheduled_shift_id = ss.id
                        and not (a.status in ('on_leave','public_holiday') and a.clock_in is null));

  update staff
     set last_working_date = p_last_working_date, status = v_status
   where id = p_staff_id;

  insert into staff_exit (staff_id, exit_reason, exit_note, recorded_by, recorded_at)
  values (p_staff_id, p_reason, nullif(btrim(p_note), ''), auth.uid(), now())
  on conflict (staff_id) do update
    set exit_reason = excluded.exit_reason,
        exit_note   = excluded.exit_note,
        recorded_by = excluded.recorded_by,
        recorded_at = excluded.recorded_at;

  return jsonb_build_object('status', v_status, 'cleared_shifts', v_cleared);
end;
$$;

-- ── 5. Cancel a planned exit, or reactivate ──────────────────────────────────
create or replace function clear_staff_exit(p_staff_id uuid)
returns void
language plpgsql security definer set search_path = public as $$
declare
  v_target staff%rowtype;
begin
  if auth.uid() is null or not is_manager_tier() then
    raise exception 'Only a manager can change a staff member''s status.' using errcode = '42501';
  end if;
  select * into v_target from staff where id = p_staff_id for update;
  if not found then
    raise exception 'Staff member not found.' using errcode = '22023';
  end if;
  if v_target.system_role = 'owner' and not current_is_owner() then
    raise exception 'Only the owner can change the owner''s status.' using errcode = '42501';
  end if;

  update staff set last_working_date = null, status = 'active' where id = p_staff_id;
  delete from staff_exit where staff_id = p_staff_id;
end;
$$;

revoke execute on function set_staff_exit(uuid, date, text, text) from public, anon;
revoke execute on function clear_staff_exit(uuid) from public, anon;
grant execute on function set_staff_exit(uuid, date, text, text) to authenticated;
grant execute on function clear_staff_exit(uuid) to authenticated;

-- ── 6. Nothing can be scheduled after the last working day ───────────────────
create or replace function scheduled_shifts_exit_check()
returns trigger
language plpgsql set search_path = public as $$
declare
  v_name text;
  v_last date;
begin
  select name, last_working_date into v_name, v_last from staff where id = new.staff_id;
  if v_last is not null and new.date > v_last then
    raise exception '%''s last working day is %. Nothing can be scheduled after it.',
      v_name, to_char(v_last, 'FMDD Mon YYYY')
      using errcode = '23514';
  end if;
  return new;
end;
$$;

drop trigger if exists scheduled_shifts_exit_check_trg on scheduled_shifts;
create trigger scheduled_shifts_exit_check_trg
  before insert or update of date, staff_id on scheduled_shifts
  for each row execute function scheduled_shifts_exit_check();

-- ── 7. Nightly: the last working day has passed → resigned ───────────────────
create or replace function process_staff_exits()
returns int
language plpgsql security definer set search_path = public as $$
declare
  v_today date := (now() at time zone 'Asia/Kuala_Lumpur')::date;
  v_n int;
begin
  update staff set status = 'resigned'
   where status = 'active'
     and last_working_date is not null and last_working_date < v_today;
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;
revoke execute on function process_staff_exits() from public, anon, authenticated;

-- 16:05 UTC = 00:05 MYT. cron.schedule() upserts by job name.
select cron.schedule('staff-exit-daily', '5 16 * * *', $$select process_staff_exits()$$);

-- ── 8. Backfill staff who are already resigned ───────────────────────────────
-- Best available evidence is the last day they clocked in. Marked as an
-- estimate; staff who never clocked in stay blank.
update staff s
   set last_working_date = a.last_day
  from (select staff_id, max(date) as last_day
          from attendance where clock_in is not null group by staff_id) a
 where a.staff_id = s.id
   and s.status = 'resigned' and s.last_working_date is null;

insert into staff_exit (staff_id, exit_note)
select id, 'Date estimated from last clock-in.'
  from staff
 where status = 'resigned' and last_working_date is not null
on conflict (staff_id) do nothing;

commit;
