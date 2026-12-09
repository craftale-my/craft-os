-- Calendar: company meetings and outlet events, with a repeat rule and
-- per-occurrence exceptions. Spec: docs/superpowers/specs/2026-12-09-calendar-design.md
-- Safe to run twice.

-- ---------------------------------------------------------------------------
-- Capability helpers (same shape as has_handbook_cap)
-- ---------------------------------------------------------------------------
create or replace function has_calendar_cap(p_cap text) returns boolean
language sql security definer stable set search_path = public, pg_temp as $$
  select coalesce((
    select coalesce(
      (select (srp.permissions ->> p_cap)::boolean
         from system_role_permissions srp
        where srp.system_role = s.system_role),
      case p_cap
        when 'manage_calendar' then s.system_role in ('owner','admin','hr','manager')
        else false
      end)
    from staff s
    where s.id = auth.uid() and s.is_active and s.status = 'active'
  ), false)
$$;

create or replace function calendar_is_live_staff() returns boolean
language sql security definer stable set search_path = public, pg_temp as $$
  select exists (select 1 from staff s where s.id = auth.uid() and s.is_active and s.status = 'active')
$$;

revoke execute on function has_calendar_cap(text)   from public, anon;
revoke execute on function calendar_is_live_staff() from public, anon;
grant  execute on function has_calendar_cap(text)   to authenticated;
grant  execute on function calendar_is_live_staff() to authenticated;

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------
create table if not exists calendar_events (
  id           uuid primary key default gen_random_uuid(),
  kind         text not null check (kind in ('meeting','outlet_event')),
  title        text not null check (length(btrim(title)) > 0),
  branch_id    uuid references branches(id) on delete set null,   -- null = all outlets
  starts_on    date not null,
  ends_on      date,
  all_day      boolean not null default true,
  start_time   time,
  end_time     time,
  location     text,
  notes        text,
  repeat_rule  text not null default 'none'
               check (repeat_rule in ('none','weekly','biweekly','monthly')),
  repeat_until date,
  created_by   uuid references staff(id) on delete set null,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  constraint calendar_events_ends_on_chk
    check (ends_on is null or (ends_on >= starts_on and repeat_rule = 'none')),
  constraint calendar_events_times_chk
    check ((all_day and start_time is null and end_time is null)
        or (not all_day and start_time is not null and (end_time is null or end_time > start_time))),
  constraint calendar_events_until_chk
    check (repeat_until is null or (repeat_rule <> 'none' and repeat_until >= starts_on))
);
create index if not exists calendar_events_starts_on_idx on calendar_events (starts_on);

create table if not exists calendar_event_exceptions (
  event_id        uuid not null references calendar_events(id) on delete cascade,
  occurrence_date date not null,
  is_cancelled    boolean not null default false,
  moved_to        date,
  start_time      time,
  end_time        time,
  created_by      uuid references staff(id) on delete set null,
  created_at      timestamptz not null default now(),
  primary key (event_id, occurrence_date),
  constraint calendar_event_exceptions_shape_chk
    check ((is_cancelled and moved_to is null and start_time is null and end_time is null)
        or (not is_cancelled and moved_to is not null)),
  constraint calendar_event_exceptions_times_chk
    check (end_time is null or (start_time is not null and end_time > start_time))
);

-- ---------------------------------------------------------------------------
-- created_by / updated_at are the server's to set, never the browser's.
-- ---------------------------------------------------------------------------
create or replace function calendar_stamp() returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  if tg_op = 'INSERT' then
    new.created_by := coalesce(auth.uid(), new.created_by);
    new.created_at := now();
    if tg_table_name = 'calendar_events' then
      new.updated_at := now();
    end if;
  else
    new.created_by := old.created_by;
    new.created_at := old.created_at;
    if tg_table_name = 'calendar_events' then
      new.updated_at := now();
    end if;
  end if;
  return new;
end $$;

drop trigger if exists calendar_events_stamp on calendar_events;
create trigger calendar_events_stamp before insert or update on calendar_events
  for each row execute function calendar_stamp();
drop trigger if exists calendar_event_exceptions_stamp on calendar_event_exceptions;
create trigger calendar_event_exceptions_stamp before insert or update on calendar_event_exceptions
  for each row execute function calendar_stamp();

-- ---------------------------------------------------------------------------
-- RLS: every live staff member reads; manage_calendar writes; anon nothing.
-- ---------------------------------------------------------------------------
alter table calendar_events           enable row level security;
alter table calendar_event_exceptions enable row level security;
revoke all on calendar_events, calendar_event_exceptions from anon;
grant select, insert, update, delete on calendar_events, calendar_event_exceptions to authenticated;

drop policy if exists calendar_events_select on calendar_events;
create policy calendar_events_select on calendar_events for select to authenticated
  using (calendar_is_live_staff());
drop policy if exists calendar_events_insert on calendar_events;
create policy calendar_events_insert on calendar_events for insert to authenticated
  with check (has_calendar_cap('manage_calendar'));
drop policy if exists calendar_events_update on calendar_events;
create policy calendar_events_update on calendar_events for update to authenticated
  using (has_calendar_cap('manage_calendar')) with check (has_calendar_cap('manage_calendar'));
drop policy if exists calendar_events_delete on calendar_events;
create policy calendar_events_delete on calendar_events for delete to authenticated
  using (has_calendar_cap('manage_calendar'));

drop policy if exists calendar_event_exceptions_select on calendar_event_exceptions;
create policy calendar_event_exceptions_select on calendar_event_exceptions for select to authenticated
  using (calendar_is_live_staff());
drop policy if exists calendar_event_exceptions_insert on calendar_event_exceptions;
create policy calendar_event_exceptions_insert on calendar_event_exceptions for insert to authenticated
  with check (has_calendar_cap('manage_calendar'));
drop policy if exists calendar_event_exceptions_update on calendar_event_exceptions;
create policy calendar_event_exceptions_update on calendar_event_exceptions for update to authenticated
  using (has_calendar_cap('manage_calendar')) with check (has_calendar_cap('manage_calendar'));
drop policy if exists calendar_event_exceptions_delete on calendar_event_exceptions;
create policy calendar_event_exceptions_delete on calendar_event_exceptions for delete to authenticated
  using (has_calendar_cap('manage_calendar'));

-- ---------------------------------------------------------------------------
-- Birthdays (day and month only) and joining dates for the calendar.
-- staff_private RLS is untouched: the year of birth never leaves the database.
-- ---------------------------------------------------------------------------
create or replace function calendar_staff_dates()
returns table (staff_id uuid, name text, nickname text, birth_month int, birth_day int, joined_at date)
language sql security definer stable set search_path = public, pg_temp as $$
  select s.id, s.name, s.nickname,
         extract(month from p.date_of_birth)::int,
         extract(day   from p.date_of_birth)::int,
         s.joined_at::date
    from staff s
    left join staff_private p on p.staff_id = s.id
   where calendar_is_live_staff() and s.is_active and s.status = 'active'
   order by s.name
$$;
revoke execute on function calendar_staff_dates() from public, anon;
grant  execute on function calendar_staff_dates() to authenticated;
