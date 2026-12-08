-- ============================================================================
-- Public holidays: calendar per outlet + automatic PH credits (2026-12-08)
-- Spec: docs/superpowers/specs/2026-12-08-public-holidays-design.md
-- Idempotent: safe to run more than once.
-- ============================================================================

-- 1. Calendar ----------------------------------------------------------------
create table if not exists public_holidays (
  id uuid primary key default gen_random_uuid(),
  date date not null unique,
  name text not null check (length(btrim(name)) > 0),
  created_by uuid references staff(id) on delete set null,
  created_at timestamptz not null default now()
);
-- Deleting the staff row that entered a holiday must not be blocked by it.
alter table public_holidays drop constraint if exists public_holidays_created_by_fkey;
alter table public_holidays add constraint public_holidays_created_by_fkey
  foreign key (created_by) references staff(id) on delete set null;

create table if not exists public_holiday_branches (
  public_holiday_id uuid not null references public_holidays(id) on delete cascade,
  branch_id uuid not null references branches(id) on delete cascade,
  primary key (public_holiday_id, branch_id)
);

alter table public_holidays enable row level security;
alter table public_holiday_branches enable row level security;

drop policy if exists public_holidays_select on public_holidays;
create policy public_holidays_select on public_holidays for select to authenticated using (true);

drop policy if exists public_holidays_delete on public_holidays;
create policy public_holidays_delete on public_holidays for delete to authenticated
  using (current_system_role() in ('admin','owner'));

drop policy if exists public_holiday_branches_select on public_holiday_branches;
create policy public_holiday_branches_select on public_holiday_branches for select to authenticated using (true);
-- No insert/update policies: writes go through save_public_holiday().

-- 2. Credits remember where they came from ------------------------------------
alter table ph_replacements
  add column if not exists public_holiday_id uuid references public_holidays(id) on delete restrict;
alter table ph_replacements
  add column if not exists grant_source text not null default 'manual';
alter table ph_replacements drop constraint if exists ph_replacements_grant_source_check;
alter table ph_replacements add constraint ph_replacements_grant_source_check
  check (grant_source in ('manual','worked','rest_day'));

create unique index if not exists ph_replacements_one_per_holiday
  on ph_replacements (staff_id, public_holiday_id) where public_holiday_id is not null;

-- 3. A holiday that has granted credits keeps its date -------------------------
create or replace function public_holidays_date_guard()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.date is distinct from old.date
     and exists (select 1 from ph_replacements where public_holiday_id = old.id) then
    raise exception 'This holiday has already granted PH credits.' using errcode = '23514';
  end if;
  return new;
end;
$$;

drop trigger if exists public_holidays_date_guard_trg on public_holidays;
create trigger public_holidays_date_guard_trg
  before update on public_holidays
  for each row execute function public_holidays_date_guard();

-- 4. Save a holiday and its outlets in one step --------------------------------
create or replace function save_public_holiday(p_id uuid, p_date date, p_name text, p_branch_ids uuid[])
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_id uuid;
begin
  if coalesce(current_system_role(), '') not in ('admin','owner') then
    raise exception 'Only an admin or the owner can edit public holidays.' using errcode = '42501';
  end if;
  if p_branch_ids is null or cardinality(p_branch_ids) = 0 then
    raise exception 'Pick at least one outlet.' using errcode = '23514';
  end if;

  if p_id is null then
    insert into public_holidays (date, name, created_by)
    values (p_date, btrim(p_name), auth.uid())
    returning id into v_id;
  else
    update public_holidays set date = p_date, name = btrim(p_name)
     where id = p_id
    returning id into v_id;
    if v_id is null then
      raise exception 'Holiday not found.' using errcode = 'P0002';
    end if;
  end if;

  delete from public_holiday_branches
   where public_holiday_id = v_id and branch_id <> all (p_branch_ids);
  insert into public_holiday_branches (public_holiday_id, branch_id)
  select v_id, b from unnest(p_branch_ids) as b
  on conflict do nothing;

  return v_id;
end;
$$;

revoke all on function save_public_holiday(uuid, date, text, uuid[]) from public, anon;
grant execute on function save_public_holiday(uuid, date, text, uuid[]) to authenticated;

-- 5. Schedule: 'ph_off' = the holiday itself as a day off ----------------------
alter table scheduled_shifts drop constraint if exists scheduled_shifts_leave_type_check;
alter table scheduled_shifts add constraint scheduled_shifts_leave_type_check
  check (leave_type in ('medical','emergency','unpaid','maternity','public_holiday','rest_day','ph_off'));

create or replace function scheduled_shifts_ph_off_check()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.leave_type is distinct from 'ph_off' then
    return new;
  end if;
  -- An existing ph_off day left on the same date and person stays editable.
  if tg_op = 'UPDATE' and old.leave_type = 'ph_off'
     and new.date = old.date and new.staff_id = old.staff_id then
    return new;
  end if;
  if not exists (
    select 1
      from public_holidays h
      join public_holiday_branches hb on hb.public_holiday_id = h.id
      join staff s on s.branch_id = hb.branch_id
     where h.date = new.date and s.id = new.staff_id
  ) then
    raise exception '% is not a public holiday for this outlet.', to_char(new.date, 'DD Mon YYYY')
      using errcode = '23514';
  end if;
  return new;
end;
$$;

drop trigger if exists scheduled_shifts_ph_off_check_trg on scheduled_shifts;
create trigger scheduled_shifts_ph_off_check_trg
  before insert or update on scheduled_shifts
  for each row execute function scheduled_shifts_ph_off_check();

-- 6. Grant credits --------------------------------------------------------------
-- For each holiday in the window and each rostered staff member of a listed
-- outlet: a clock-in that day earns a credit ('worked'); failing that, a Rest
-- Day on the schedule earns one ('rest_day'). One credit per person per holiday
-- (the partial unique index), so running it again grants nothing new.
-- To take a credit back, set its status to 'expired'; do not delete the row,
-- or the next run inside the 7-day window grants it again.
create or replace function grant_ph_credits(p_from date default null, p_to date default null)
returns int language plpgsql security definer set search_path = public as $$
declare
  v_today  date := (now() at time zone 'Asia/Kuala_Lumpur')::date;
  v_from   date := coalesce(p_from, v_today - 7);
  v_to     date := least(coalesce(p_to, v_today - 1), v_today - 1);
  v_months int;
  v_count  int;
begin
  -- Callable by cron and the service role (no end-user token), or by a
  -- signed-in admin/owner. Never by the public anon key.
  if coalesce(auth.role(), 'service_role') <> 'service_role'
     and (auth.uid() is null or coalesce(current_system_role(), '') not in ('admin','owner')) then
    raise exception 'Only an admin or the owner can grant PH credits.' using errcode = '42501';
  end if;

  -- A blank or odd setting must not stop the nightly job: fall back to 3.
  begin
    select nullif(btrim(value), '')::numeric::int into v_months
      from system_rules where key = 'leave_ph_expiry_months';
  exception when others then
    v_months := null;
  end;
  if v_months is null or v_months < 1 then
    v_months := 3;
  end if;

  with eligible as (
    select s.id as staff_id, h.id as holiday_id, h.date, h.name,
           case
             when exists (select 1 from attendance a
                           where a.staff_id = s.id and a.date = h.date and a.clock_in is not null)
               then 'worked'
             when exists (select 1 from scheduled_shifts ss
                           where ss.staff_id = s.id and ss.date = h.date and ss.leave_type = 'rest_day')
               then 'rest_day'
           end as source
      from public_holidays h
      join public_holiday_branches hb on hb.public_holiday_id = h.id
      join staff s on s.branch_id = hb.branch_id
     where h.date between v_from and v_to
       and s.is_active is not false
       and s.status is distinct from 'resigned'
       and s.needs_schedule is not false
  ), ins as (
    insert into ph_replacements
      (staff_id, granted_by, expires_at, reason, status, public_holiday_id, grant_source)
    select staff_id, null, (date + make_interval(months => v_months))::date,
           name || ' ' || to_char(date, 'YYYY-MM-DD'), 'available', holiday_id, source
      from eligible
     where source is not null
       and (date + make_interval(months => v_months))::date >= v_today
    on conflict (staff_id, public_holiday_id) where public_holiday_id is not null do nothing
    returning 1
  )
  select count(*) into v_count from ins;
  return v_count;
end;
$$;

revoke all on function grant_ph_credits(date, date) from public, anon;
grant execute on function grant_ph_credits(date, date) to authenticated;

-- Daily at 20:05 UTC (= 04:05 MYT), after leave-daily. Same name = replaced.
select cron.schedule('ph-grant-daily', '5 20 * * *', $$select grant_ph_credits()$$);
