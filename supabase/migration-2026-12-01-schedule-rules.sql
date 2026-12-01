-- ============================================================================
-- Schedule rules (2026-12-01)
--
-- Empty schedule days used to show as "Off". Now every day of a rostered staff
-- member must hold a shift, a Rest Day or a leave (the app shows empty days in
-- red as "Not set"), and the rest-day rule is:
--
--   * Exactly one Rest Day per Mon–Sun week for everyone on the schedule.
--   * Exception: a supervisor may ask to move a week's Rest Day to the next
--     week (rest_day_moves). Once a manager approves it, that week may have no
--     Rest Day and the next week may have two.
--   * The move only counts while the week it came from really has no Rest
--     Day. If someone later schedules one there, the move stops counting and
--     the next week is back to one.
--
--   staff.needs_schedule = false keeps people who are not on the roster
--   (owner, office, bot accounts) out of the grid and out of every check.
--
-- Idempotent: safe to run more than once.
-- ============================================================================

-- 0. Superseded draft of this file (dev only) had a per-staff limit.
alter table staff drop constraint if exists staff_rest_days_per_week_check;
alter table staff drop column if exists rest_days_per_week;

-- 1. Roster switch.
alter table staff add column if not exists needs_schedule boolean not null default true;

-- 2. Who may write the schedule (mirrors the scheduled_shifts_manage policy)
--    and who may approve (manager tier, same test as staff_guard_authority_update).
create or replace function is_scheduler()
returns boolean language sql stable set search_path = public as $$
  select coalesce(current_rank() in ('supervisor','manager'), false)
      or coalesce(current_system_role() in ('supervisor','manager','admin','owner'), false)
$$;

create or replace function is_manager_tier()
returns boolean language sql stable set search_path = public as $$
  select coalesce(current_rank() = 'manager', false)
      or coalesce(current_system_role() in ('manager','admin','owner'), false)
$$;

-- 3. staff_update RLS lets anyone update their own row: guard needs_schedule.
create or replace function staff_guard_schedule_rules()
returns trigger language plpgsql set search_path = public as $$
begin
  if new.needs_schedule is not distinct from old.needs_schedule then
    return new;
  end if;
  if auth.uid() is null then
    return new;  -- service key / SQL editor
  end if;
  if not is_scheduler() then
    raise exception 'Only a supervisor or manager can change who is on the schedule.'
      using errcode = '42501';
  end if;
  return new;
end;
$$;

drop trigger if exists staff_guard_schedule_rules_trg on staff;
create trigger staff_guard_schedule_rules_trg
  before update on staff
  for each row execute function staff_guard_schedule_rules();

-- 4. Rest-day move requests.
create table if not exists rest_day_moves (
  id            uuid primary key default gen_random_uuid(),
  staff_id      uuid not null references staff(id) on delete cascade,
  from_week     date not null,                      -- Monday of the week giving up its Rest Day
  reason        text not null,
  status        text not null default 'pending',
  requested_by  uuid references staff(id),
  requested_at  timestamptz not null default now(),
  decided_by    uuid references staff(id),
  decided_at    timestamptz,
  decision_note text,
  constraint rest_day_moves_status_check
    check (status in ('pending','approved','rejected','cancelled')),
  constraint rest_day_moves_monday_check
    check (from_week = date_trunc('week', from_week::timestamp)::date),
  constraint rest_day_moves_reason_check check (length(btrim(reason)) > 0)
);

-- One live (pending or approved) request per staff member per week.
create unique index if not exists rest_day_moves_one_live
  on rest_day_moves (staff_id, from_week)
  where status in ('pending','approved');

alter table rest_day_moves enable row level security;

drop policy if exists rest_day_moves_select on rest_day_moves;
create policy rest_day_moves_select on rest_day_moves for select to authenticated
  using (staff_id = auth.uid() or is_scheduler());
-- No write policies: only the functions below write.

-- Rest days a staff member may have in the week starting p_week (Monday):
-- 1, plus 1 if last week's Rest Day was moved here by an approved request and
-- last week really has none (p_ignore_id: the row being saved, left out).
create or replace function rest_day_allowance(p_staff_id uuid, p_week date, p_ignore_id uuid default null)
returns int language sql stable security definer set search_path = public as $$
  select 1 + case when exists (
      select 1 from rest_day_moves m
      where m.staff_id = p_staff_id and m.from_week = p_week - 7 and m.status = 'approved'
    ) and not exists (
      select 1 from scheduled_shifts s
      where s.staff_id = p_staff_id and s.leave_type = 'rest_day'
        and s.date between p_week - 7 and p_week - 1
        and s.id is distinct from p_ignore_id
    ) then 1 else 0 end
$$;

-- 5. Enforce the limit on every save of a Rest Day.
drop index if exists scheduled_shifts_one_rest_day_per_week;

create or replace function scheduled_shifts_rest_day_limit()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_week    date;
  v_name    text;
  v_taken   int;
  v_allowed int;
  v_next    int;
begin
  if new.leave_type is distinct from 'rest_day' then
    return new;
  end if;

  -- Lock the staff row so two Rest Days saved at once cannot both pass.
  select name into v_name from staff where id = new.staff_id for update;
  v_week := date_trunc('week', new.date::timestamp)::date;

  select count(*) into v_taken
  from scheduled_shifts
  where staff_id = new.staff_id and leave_type = 'rest_day'
    and date between v_week and v_week + 6
    and id <> new.id;

  v_allowed := rest_day_allowance(new.staff_id, v_week, new.id);
  if v_taken >= v_allowed then
    raise exception '% already has % rest day(s) this week (allowed %).',
      coalesce(v_name, 'This staff member'), v_taken, v_allowed
      using errcode = '23514';
  end if;

  -- This week's Rest Day was moved to next week and next week already used
  -- it: putting one back here would give three days over two weeks.
  if v_taken = 0 and exists (
    select 1 from rest_day_moves
    where staff_id = new.staff_id and from_week = v_week and status = 'approved'
  ) then
    select count(*) into v_next
    from scheduled_shifts
    where staff_id = new.staff_id and leave_type = 'rest_day'
      and date between v_week + 7 and v_week + 13;
    if v_next >= 2 then
      raise exception '%''s rest day for this week was moved to next week and is already used there.',
        coalesce(v_name, 'This staff member')
        using errcode = '23514';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists scheduled_shifts_rest_day_limit_trg on scheduled_shifts;
create trigger scheduled_shifts_rest_day_limit_trg
  before insert or update of leave_type, date, staff_id on scheduled_shifts
  for each row execute function scheduled_shifts_rest_day_limit();

-- 6. Request a move (supervisors and managers). Must be asked before the week
--    ends (Malaysia time). Notifies the managers of the staff member's branch,
--    or every manager when that branch has none.
create or replace function request_rest_day_move(p_staff_id uuid, p_from_week date, p_reason text)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_id     uuid;
  v_today  date := (now() at time zone 'Asia/Kuala_Lumpur')::date;
  v_staff  staff%rowtype;
  v_by     text;
  v_recips uuid[];
begin
  if auth.uid() is null or not is_scheduler() then
    raise exception 'Only a supervisor or manager can ask to move a rest day.' using errcode = '42501';
  end if;
  if p_from_week <> date_trunc('week', p_from_week::timestamp)::date then
    raise exception 'The week must start on a Monday.' using errcode = '22023';
  end if;
  if p_from_week + 6 < v_today then
    raise exception 'That week is over. A move must be asked for before the week ends.' using errcode = '22023';
  end if;
  if coalesce(btrim(p_reason), '') = '' then
    raise exception 'Please give a reason.' using errcode = '22023';
  end if;

  select * into v_staff from staff where id = p_staff_id;
  if v_staff.id is null then
    raise exception 'Staff member not found.' using errcode = '22023';
  end if;

  insert into rest_day_moves (staff_id, from_week, reason, requested_by)
  values (p_staff_id, p_from_week, btrim(p_reason), auth.uid())
  returning id into v_id;

  select name into v_by from staff where id = auth.uid();

  select array_agg(id) into v_recips from staff
  where status <> 'resigned' and id <> auth.uid()
    and (rank = 'manager' or system_role in ('manager','admin','owner'))
    and branch_id is not distinct from v_staff.branch_id;
  if v_recips is null then
    select array_agg(id) into v_recips from staff
    where status <> 'resigned' and id <> auth.uid()
      and (rank = 'manager' or system_role in ('manager','admin','owner'));
  end if;

  insert into notifications (recipient_id, event_type, title, body, link, subject_staff_id, subject_date)
  select r, 'rest_day_move_requested',
         'Rest day move: ' || v_staff.name,
         coalesce(v_by, 'A supervisor') || ' asks to move ' || v_staff.name
           || '''s rest day for the week of ' || to_char(p_from_week, 'DD Mon') || ' to next week. Reason: ' || btrim(p_reason),
         '/schedule', p_staff_id, p_from_week
  from unnest(coalesce(v_recips, '{}')) r;

  return v_id;
exception when unique_violation then
  raise exception 'There is already a pending or approved move for that week.' using errcode = '23505';
end;
$$;

-- 7. Approve or reject (managers). Notifies whoever asked.
create or replace function decide_rest_day_move(p_id uuid, p_approve boolean, p_note text default null)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_move rest_day_moves%rowtype;
  v_name text;
begin
  if auth.uid() is null or not is_manager_tier() then
    raise exception 'Only a manager can approve or reject a rest day move.' using errcode = '42501';
  end if;
  select * into v_move from rest_day_moves where id = p_id for update;
  if v_move.id is null or v_move.status <> 'pending' then
    raise exception 'This request is no longer pending.' using errcode = '22023';
  end if;

  update rest_day_moves
     set status = case when p_approve then 'approved' else 'rejected' end,
         decided_by = auth.uid(), decided_at = now(),
         decision_note = nullif(btrim(coalesce(p_note, '')), '')
   where id = p_id;

  select name into v_name from staff where id = v_move.staff_id;
  if v_move.requested_by is not null and v_move.requested_by <> auth.uid() then
    insert into notifications (recipient_id, event_type, title, body, link, subject_staff_id, subject_date)
    values (v_move.requested_by, 'rest_day_move_decided',
            'Rest day move ' || case when p_approve then 'approved' else 'rejected' end || ': ' || coalesce(v_name, ''),
            'Week of ' || to_char(v_move.from_week, 'DD Mon')
              || coalesce('. Note: ' || nullif(btrim(coalesce(p_note, '')), ''), ''),
            '/schedule', v_move.staff_id, v_move.from_week);
  end if;
end;
$$;

-- 8. Withdraw (whoever asked, or a manager). Pending, or approved while the
--    week is not over yet.
create or replace function cancel_rest_day_move(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_move  rest_day_moves%rowtype;
  v_today date := (now() at time zone 'Asia/Kuala_Lumpur')::date;
begin
  select * into v_move from rest_day_moves where id = p_id for update;
  if v_move.id is null then
    raise exception 'Request not found.' using errcode = '22023';
  end if;
  if auth.uid() is null or not (v_move.requested_by = auth.uid() or is_manager_tier()) then
    raise exception 'Only the person who asked, or a manager, can withdraw this.' using errcode = '42501';
  end if;
  if v_move.status not in ('pending','approved') or (v_move.status = 'approved' and v_move.from_week + 6 < v_today) then
    raise exception 'This request can no longer be withdrawn.' using errcode = '22023';
  end if;
  if v_move.status = 'approved' and (
    select count(*) from scheduled_shifts
    where staff_id = v_move.staff_id and leave_type = 'rest_day'
      and date between v_move.from_week + 7 and v_move.from_week + 13
  ) >= 2 then
    raise exception 'Next week already uses the moved rest day. Remove one of its rest days first.'
      using errcode = '22023';
  end if;
  update rest_day_moves set status = 'cancelled', decided_by = auth.uid(), decided_at = now() where id = p_id;
end;
$$;

revoke execute on function request_rest_day_move(uuid, date, text) from public, anon;
revoke execute on function decide_rest_day_move(uuid, boolean, text) from public, anon;
revoke execute on function cancel_rest_day_move(uuid) from public, anon;
revoke execute on function rest_day_allowance(uuid, date, uuid) from public, anon;
grant execute on function request_rest_day_move(uuid, date, text) to authenticated;
grant execute on function decide_rest_day_move(uuid, boolean, text) to authenticated;
grant execute on function cancel_rest_day_move(uuid) to authenticated;
grant execute on function rest_day_allowance(uuid, date, uuid) to authenticated;

-- ============================================================================
-- VERIFY (read-only)
-- ============================================================================
-- select column_name from information_schema.columns
--  where table_name = 'staff' and column_name in ('needs_schedule','rest_days_per_week');  -- needs_schedule only
-- select indexname from pg_indexes where indexname = 'scheduled_shifts_one_rest_day_per_week';  -- 0 rows
-- select tgname from pg_trigger where tgname in
--   ('staff_guard_schedule_rules_trg','scheduled_shifts_rest_day_limit_trg');                  -- 2 rows
-- select count(*) from rest_day_moves;                                                         -- table exists
