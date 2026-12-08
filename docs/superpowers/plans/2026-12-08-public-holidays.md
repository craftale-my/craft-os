# Public Holidays Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Hold the public holiday calendar per outlet, grant PH credits automatically to staff who work or have their Rest Day on a holiday, and let managers schedule the holiday itself as a day off.

**Architecture:** Two new tables (`public_holidays`, `public_holiday_branches`) plus two columns on the existing `ph_replacements`. A `security definer` SQL function, run daily by pg_cron, grants credits idempotently through a partial unique index. The React app gains a Settings tab for the calendar, a `ph_off` schedule option, a holiday name in the schedule header, and an "Auto" tag on credits. The spending side (leave request, schedule PH Replacement day, expiry) is untouched.

**Tech Stack:** Supabase Postgres (plpgsql, pg_cron, RLS), React + TypeScript + Vite, Vitest + Testing Library.

**Spec:** `docs/superpowers/specs/2026-12-08-public-holidays-design.md`

## Global Constraints

- Worktree: `/Users/USER/Desktop/Craft_OS/.claude/worktrees/public-holidays`, branch `feature/public-holidays`. Run every command from there.
- All UI strings are English.
- Migrations are idempotent (safe to run twice) and live in `supabase/` as `migration-2026-12-08-*.sql`.
- Order on every environment: SQL first, UI second. Dev before prod.
- Prod SQL, the prod seed and the PR merge each wait for the owner's go-ahead.
- `ph_off` means the holiday itself as a day off (no credit). `public_holiday` keeps meaning PH Replacement (needs a credit). Never mix them.
- A user-visible write must be built with `.select()` and checked (see `src/shared/lib/db-write.ts`), or go through an RPC whose error is shown.
- Holiday dates are never typed from memory. They come from the officially announced list, looked up at Task 6.
- Commit messages end with `Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>`.
- Checks before each commit that touches `src/`: `npx vitest run <the task's test files>` and `npx tsc -b`.

## File Structure

| File | Responsibility |
|---|---|
| `supabase/migration-2026-12-08-public-holidays.sql` (new) | Tables, RLS, columns, triggers, `save_public_holiday`, `grant_ph_credits`, cron job |
| `supabase/verify-2026-12-08-public-holidays.sql` (new) | Self-rolling-back check of every rule, run on dev |
| `supabase/seed-2026-12-08-public-holidays.sql` (new) | Holiday list for the rest of 2026 and 2027 |
| `src/shared/types/index.ts` (modify) | `PublicHoliday`, `ph_off`, pure helpers |
| `src/shared/types/schedule-leave.test.ts` (modify) | Tests for those helpers |
| `src/shared/lib/public-holidays.ts` (new) | Load holidays for a date range |
| `src/shared/lib/public-holidays.test.ts` (new) | Row mapper test |
| `src/features/schedule/Schedule.tsx` (modify) | Header name, `ph_off` option, attendance status |
| `src/features/settings/PublicHolidaysTab.tsx` (new) | Calendar list and editor |
| `src/features/settings/PublicHolidaysTab.test.tsx` (new) | Tab tests |
| `src/features/settings/Settings.tsx` (modify) | Register the tab |
| `src/features/hr/HrLeave.tsx` (modify) | Reason and "Auto" tag on credits |

---

### Task 1: Database migration and verify script

**Files:**
- Create: `supabase/migration-2026-12-08-public-holidays.sql`
- Create: `supabase/verify-2026-12-08-public-holidays.sql`

**Interfaces:**
- Produces: tables `public_holidays(id, date, name, created_by, created_at)` and `public_holiday_branches(public_holiday_id, branch_id)`; columns `ph_replacements.public_holiday_id`, `ph_replacements.grant_source` (`'manual' | 'worked' | 'rest_day'`); `scheduled_shifts.leave_type` value `'ph_off'`; RPC `save_public_holiday(p_id uuid, p_date date, p_name text, p_branch_ids uuid[]) returns uuid`; function `grant_ph_credits(p_from date default null, p_to date default null) returns int`; cron job `ph-grant-daily`.

- [ ] **Step 1: Confirm the live shape on dev before writing anything**

Run on dev (use the dev SQL route recorded in memory `einvoice-w5.md`):

```sql
select pg_get_constraintdef(oid) from pg_constraint
 where conrelid = 'scheduled_shifts'::regclass and conname = 'scheduled_shifts_leave_type_check';
select column_name from information_schema.columns
 where table_name = 'staff' and column_name in ('branch_id','is_active','status','needs_schedule');
select value from system_rules where key = 'leave_ph_expiry_months';
```

Expected: the check lists exactly `medical, emergency, unpaid, maternity, public_holiday, rest_day`; four staff columns; value `3`. If the check lists anything else, add those values to the new check in Step 2 before going on.

- [ ] **Step 2: Write the migration**

Create `supabase/migration-2026-12-08-public-holidays.sql`:

```sql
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
  created_by uuid references staff(id),
  created_at timestamptz not null default now()
);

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

revoke all on function save_public_holiday(uuid, date, text, uuid[]) from public;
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
create or replace function grant_ph_credits(p_from date default null, p_to date default null)
returns int language plpgsql security definer set search_path = public as $$
declare
  v_today  date := (now() at time zone 'Asia/Kuala_Lumpur')::date;
  v_from   date := coalesce(p_from, v_today - 7);
  v_to     date := least(coalesce(p_to, v_today - 1), v_today - 1);
  v_months int;
  v_count  int;
begin
  if auth.uid() is not null and coalesce(current_system_role(), '') not in ('admin','owner') then
    raise exception 'Only an admin or the owner can grant PH credits.' using errcode = '42501';
  end if;

  select value::int into v_months from system_rules where key = 'leave_ph_expiry_months';
  v_months := coalesce(v_months, 3);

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

revoke all on function grant_ph_credits(date, date) from public;
grant execute on function grant_ph_credits(date, date) to authenticated;

-- Daily at 20:05 UTC (= 04:05 MYT), after leave-daily. Same name = replaced.
select cron.schedule('ph-grant-daily', '5 20 * * *', $$select grant_ph_credits()$$);
```

- [ ] **Step 3: Write the verify script**

It builds every case inside one `DO` block and always ends by raising an exception, so nothing it writes survives. The exception text is the result.

Create `supabase/verify-2026-12-08-public-holidays.sql`:

```sql
-- VERIFY for migration-2026-12-08-public-holidays.sql. Run on DEV only.
-- Always ends with an exception (that is the rollback); read its message:
--   "VERIFY PASS 11/11" or "VERIFY FAIL n/11: <failed checks>".
do $$
declare
  v_today  date := (now() at time zone 'Asia/Kuala_Lumpur')::date;
  v_day    date := v_today - 2;          -- the test holiday
  v_week   date := date_trunc('week', v_day::timestamp)::date;
  v_branch uuid;
  v_other  uuid;
  v_ids    uuid[];                         -- five staff of v_branch
  v_out    uuid;                           -- one staff of another outlet (may be null)
  v_shift  uuid;
  v_hol    uuid;
  v_n      int;
  v_pass   int := 0;
  v_fail   text := '';
  v_ok     boolean;
begin
  -- An outlet with at least five rostered staff.
  select s.branch_id into v_branch
    from staff s
   where s.branch_id is not null and s.is_active is not false
     and s.status is distinct from 'resigned' and s.needs_schedule is not false
   group by s.branch_id having count(*) >= 5
   order by count(*) desc limit 1;
  if v_branch is null then
    raise exception 'VERIFY ABORT: no outlet on this database has 5 rostered staff';
  end if;
  select array_agg(id) into v_ids from (
    select id from staff
     where branch_id = v_branch and is_active is not false
       and status is distinct from 'resigned' and needs_schedule is not false
     order by id limit 5) t;
  select s.id, s.branch_id into v_out, v_other
    from staff s
   where s.branch_id is not null and s.branch_id <> v_branch and s.is_active is not false
     and s.status is distinct from 'resigned' and s.needs_schedule is not false
   limit 1;
  select id into v_shift from shift_types limit 1;

  -- Clean slate for the people involved (rolled back at the end).
  delete from scheduled_shifts
   where staff_id = any (v_ids || v_out) and date between v_week and v_week + 6;
  delete from attendance where staff_id = any (v_ids || v_out) and date = v_day;
  delete from public_holidays where date in (v_day, v_day + 30);

  insert into public_holidays (date, name) values (v_day, '[TEST] Holiday') returning id into v_hol;
  insert into public_holiday_branches values (v_hol, v_branch);

  -- 1: worked   2: Rest Day   3: ph_off   4: medical leave   5: shift, no clock-in
  insert into attendance (staff_id, date, clock_in, status)
    values (v_ids[1], v_day, v_day::timestamp at time zone 'Asia/Kuala_Lumpur' + interval '9 hours', 'present');
  insert into scheduled_shifts (staff_id, leave_type, date) values (v_ids[2], 'rest_day', v_day);
  insert into scheduled_shifts (staff_id, leave_type, date) values (v_ids[3], 'ph_off', v_day);
  insert into attendance (staff_id, date, status) values (v_ids[3], v_day, 'public_holiday');
  insert into scheduled_shifts (staff_id, leave_type, date) values (v_ids[4], 'medical', v_day);
  insert into attendance (staff_id, date, status) values (v_ids[4], v_day, 'on_leave');
  insert into scheduled_shifts (staff_id, shift_type_id, date) values (v_ids[5], v_shift, v_day);
  -- Another outlet's staff worked that day; the holiday does not list their outlet.
  if v_out is not null then
    insert into attendance (staff_id, date, clock_in, status)
      values (v_out, v_day, v_day::timestamp at time zone 'Asia/Kuala_Lumpur' + interval '9 hours', 'present');
  end if;

  v_n := grant_ph_credits();

  -- 1
  v_ok := v_n = 2;
  if v_ok then v_pass := v_pass + 1; else v_fail := v_fail || format(' [1 first run granted %s, want 2]', v_n); end if;
  -- 2
  v_ok := exists (select 1 from ph_replacements where staff_id = v_ids[1] and public_holiday_id = v_hol
                   and grant_source = 'worked' and status = 'available' and granted_by is null);
  if v_ok then v_pass := v_pass + 1; else v_fail := v_fail || ' [2 worked credit missing]'; end if;
  -- 3
  v_ok := exists (select 1 from ph_replacements where staff_id = v_ids[2] and public_holiday_id = v_hol
                   and grant_source = 'rest_day');
  if v_ok then v_pass := v_pass + 1; else v_fail := v_fail || ' [3 rest-day credit missing]'; end if;
  -- 4
  v_ok := not exists (select 1 from ph_replacements
                       where public_holiday_id = v_hol and staff_id in (v_ids[3], v_ids[4], v_ids[5]));
  if v_ok then v_pass := v_pass + 1; else v_fail := v_fail || ' [4 ph_off/leave/absent got a credit]'; end if;
  -- 5
  v_ok := v_out is null or not exists (select 1 from ph_replacements where public_holiday_id = v_hol and staff_id = v_out);
  if v_ok then v_pass := v_pass + 1; else v_fail := v_fail || ' [5 other outlet got a credit]'; end if;
  -- 6
  v_ok := (select expires_at = (v_day + interval '3 months')::date and reason = '[TEST] Holiday ' || to_char(v_day, 'YYYY-MM-DD')
             from ph_replacements where staff_id = v_ids[1] and public_holiday_id = v_hol);
  if coalesce(v_ok, false) then v_pass := v_pass + 1; else v_fail := v_fail || ' [6 expiry or reason wrong]'; end if;
  -- 7: a second run grants nothing
  v_n := grant_ph_credits();
  v_ok := v_n = 0;
  if v_ok then v_pass := v_pass + 1; else v_fail := v_fail || format(' [7 second run granted %s]', v_n); end if;
  -- 8: a clock-in corrected later is picked up
  insert into attendance (staff_id, date, clock_in, status)
    values (v_ids[5], v_day, v_day::timestamp at time zone 'Asia/Kuala_Lumpur' + interval '10 hours', 'late');
  v_n := grant_ph_credits();
  v_ok := v_n = 1 and exists (select 1 from ph_replacements where staff_id = v_ids[5]
                               and public_holiday_id = v_hol and grant_source = 'worked');
  if v_ok then v_pass := v_pass + 1; else v_fail := v_fail || format(' [8 late clock-in granted %s]', v_n); end if;
  -- 9: ph_off on a day that is not a holiday is rejected
  begin
    insert into scheduled_shifts (staff_id, leave_type, date) values (v_ids[4], 'ph_off', v_day + 1);
    v_fail := v_fail || ' [9 ph_off accepted on a normal day]';
  exception when check_violation then v_pass := v_pass + 1;
  end;
  -- 10: a holiday with credits cannot be deleted
  begin
    delete from public_holidays where id = v_hol;
    v_fail := v_fail || ' [10 holiday with credits was deleted]';
  exception when foreign_key_violation then v_pass := v_pass + 1;
  end;
  -- 11: nor moved to another date
  begin
    update public_holidays set date = v_day + 30 where id = v_hol;
    v_fail := v_fail || ' [11 holiday with credits changed date]';
  exception when check_violation then v_pass := v_pass + 1;
  end;

  if v_fail = '' then
    raise exception 'VERIFY PASS %/11', v_pass;
  else
    raise exception 'VERIFY FAIL %/11:%', v_pass, v_fail;
  end if;
end $$;
```

- [ ] **Step 4: Run the verify script on dev before the migration, to see it fail**

Run `supabase/verify-2026-12-08-public-holidays.sql` on dev.
Expected: an error that `public_holidays` does not exist (the migration has not run).

- [ ] **Step 5: Run the migration on dev, twice**

Run `supabase/migration-2026-12-08-public-holidays.sql` on dev, then run it again.
Expected: both runs succeed with no error.

- [ ] **Step 6: Run the verify script on dev**

Expected: `ERROR: VERIFY PASS 11/11`. Any `VERIFY FAIL` names the failed checks; fix the migration, re-run Step 5, then this step. `VERIFY ABORT` means dev has too few staff in one outlet: move `[TEST]` staff into one outlet on dev and re-run.

Then confirm nothing was left behind and the job exists:

```sql
select count(*) from public_holidays where name like '[TEST]%';   -- 0
select jobname, schedule from cron.job where jobname = 'ph-grant-daily';   -- 1 row, '5 20 * * *'
```

- [ ] **Step 7: Commit**

```bash
git add supabase/migration-2026-12-08-public-holidays.sql supabase/verify-2026-12-08-public-holidays.sql
git commit -m "feat(db): public holiday calendar and automatic PH credits

Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>"
```

---

### Task 2: Types and pure helpers

**Files:**
- Modify: `src/shared/types/index.ts` (the `PhReplacement` block near line 752, the schedule-leave block near lines 853–875, `shouldClearLeaveAttendance` near line 989)
- Modify: `src/shared/types/schedule-leave.test.ts`
- Create: `src/shared/lib/public-holidays.ts`
- Create: `src/shared/lib/public-holidays.test.ts`

**Interfaces:**
- Consumes: table and column names from Task 1.
- Produces:
  - `interface PublicHoliday { id: string; date: string; name: string; branch_ids: string[] }`
  - `PhReplacement.public_holiday_id?: string | null`, `PhReplacement.grant_source?: 'manual' | 'worked' | 'rest_day'`
  - `type ScheduleLeaveType = LeaveType | 'rest_day' | 'ph_off'`
  - `const PH_OFF_LABEL = 'Public Holiday'`
  - `holidayFor(holidays: PublicHoliday[], date: string, branchId: string | null | undefined): PublicHoliday | null`
  - `holidayOn(holidays: PublicHoliday[], date: string): PublicHoliday | null`
  - `leaveAttendanceStatus(leaveType: ScheduleLeaveType): 'public_holiday' | 'on_leave'`
  - `isAutoPhCredit(c: Pick<PhReplacement, 'grant_source'>): boolean`
  - `toPublicHoliday(row: PublicHolidayRow): PublicHoliday` and `loadPublicHolidays(from: string, to: string): Promise<PublicHoliday[]>` in `src/shared/lib/public-holidays.ts`

- [ ] **Step 1: Write the failing tests**

In `src/shared/types/schedule-leave.test.ts`, extend the import on line 2 with `PH_OFF_LABEL, holidayFor, holidayOn, leaveAttendanceStatus, isAutoPhCredit` and append:

```ts
describe('public holiday day off (ph_off)', () => {
  const HOLS = [
    { id: 'h1', date: '2027-02-01', name: 'Federal Territory Day', branch_ids: ['kl-1', 'kl-2'] },
    { id: 'h2', date: '2027-05-01', name: 'Labour Day', branch_ids: ['kl-1', 'kl-2', 'sel-1'] },
  ]

  it('labels ph_off as the holiday itself, not a replacement', () => {
    expect(PH_OFF_LABEL).toBe('Public Holiday')
    expect(SCHEDULE_LEAVE_LABELS.ph_off).toBe('Public Holiday')
    expect(SCHEDULE_LEAVE_LABELS.public_holiday).toBe('Public Holiday Replacement')
  })

  it('keeps ph_off out of the always-offered leave options', () => {
    expect(SCHEDULE_LEAVE_OPTIONS.map(o => o.type)).not.toContain('ph_off')
  })

  it('finds the holiday for a staff member outlet', () => {
    expect(holidayFor(HOLS, '2027-02-01', 'kl-1')?.name).toBe('Federal Territory Day')
  })

  it('finds none when the holiday does not list that outlet', () => {
    expect(holidayFor(HOLS, '2027-02-01', 'sel-1')).toBeNull()
  })

  it('finds none on a normal day or without an outlet', () => {
    expect(holidayFor(HOLS, '2027-02-02', 'kl-1')).toBeNull()
    expect(holidayFor(HOLS, '2027-05-01', null)).toBeNull()
  })

  it('holidayOn ignores the outlet', () => {
    expect(holidayOn(HOLS, '2027-02-01')?.id).toBe('h1')
    expect(holidayOn(HOLS, '2027-02-02')).toBeNull()
  })

  it('writes public_holiday attendance for ph_off and on_leave for other leave', () => {
    expect(leaveAttendanceStatus('ph_off')).toBe('public_holiday')
    expect(leaveAttendanceStatus('medical')).toBe('on_leave')
    expect(leaveAttendanceStatus('public_holiday')).toBe('on_leave')
  })

  it('clears a pristine public_holiday attendance row too', () => {
    expect(shouldClearLeaveAttendance({ status: 'public_holiday', clock_in: null })).toBe(true)
    expect(shouldClearLeaveAttendance({ status: 'public_holiday', clock_in: '2027-05-01T01:00:00Z' })).toBe(false)
  })
})

describe('isAutoPhCredit', () => {
  it('is true for credits the daily job granted', () => {
    expect(isAutoPhCredit({ grant_source: 'worked' })).toBe(true)
    expect(isAutoPhCredit({ grant_source: 'rest_day' })).toBe(true)
  })

  it('is false for manual and legacy credits', () => {
    expect(isAutoPhCredit({ grant_source: 'manual' })).toBe(false)
    expect(isAutoPhCredit({})).toBe(false)
  })
})
```

Create `src/shared/lib/public-holidays.test.ts`:

```ts
import { describe, it, expect, vi } from 'vitest'

vi.mock('./supabase', () => ({ supabase: {} }))

const { toPublicHoliday } = await import('./public-holidays')

describe('toPublicHoliday', () => {
  it('flattens the outlet rows into branch_ids', () => {
    expect(toPublicHoliday({
      id: 'h1', date: '2027-05-01', name: 'Labour Day',
      public_holiday_branches: [{ branch_id: 'b1' }, { branch_id: 'b2' }],
    })).toEqual({ id: 'h1', date: '2027-05-01', name: 'Labour Day', branch_ids: ['b1', 'b2'] })
  })

  it('gives an empty list when no outlets came back', () => {
    expect(toPublicHoliday({ id: 'h1', date: '2027-05-01', name: 'Labour Day', public_holiday_branches: null }).branch_ids)
      .toEqual([])
  })
})
```

- [ ] **Step 2: Run the tests to see them fail**

Run: `npx vitest run src/shared/types/schedule-leave.test.ts src/shared/lib/public-holidays.test.ts`
Expected: FAIL. `PH_OFF_LABEL` and the helpers are not exported; `./public-holidays` does not exist.

- [ ] **Step 3: Implement the types and helpers**

In `src/shared/types/index.ts`:

(a) In `interface PhReplacement`, after the `used_on?: string | null` line, add:

```ts
  /** Holiday this credit was granted for; null on manual grants. */
  public_holiday_id?: string | null
  /** Who granted it: a manager by hand, or the daily job (worked the holiday,
   *  or the holiday fell on the Rest Day). Optional for older fixtures. */
  grant_source?: 'manual' | 'worked' | 'rest_day'
```

(b) Right after the `phDayLabel` function, add:

```ts
/** True when the daily job granted this credit, not a manager. */
export function isAutoPhCredit(c: Pick<PhReplacement, 'grant_source'>): boolean {
  return c.grant_source === 'worked' || c.grant_source === 'rest_day'
}

/** A public holiday and the outlets it applies to. */
export interface PublicHoliday {
  id: string
  date: string            // YYYY-MM-DD
  name: string
  branch_ids: string[]
}

/** The holiday on `date`, whatever outlets it applies to. */
export function holidayOn(holidays: PublicHoliday[], date: string): PublicHoliday | null {
  return holidays.find(h => h.date === date) ?? null
}

/** The holiday on `date` for a staff member of outlet `branchId`. */
export function holidayFor(
  holidays: PublicHoliday[],
  date: string,
  branchId: string | null | undefined,
): PublicHoliday | null {
  if (!branchId) return null
  return holidays.find(h => h.date === date && h.branch_ids.includes(branchId)) ?? null
}
```

(c) Replace the `ScheduleLeaveType` / `REST_DAY_LABEL` / `SCHEDULE_LEAVE_LABELS` block with:

```ts
/** What a non-shift schedule row can hold: a manager-assigned leave, the
 *  staff member's weekly rest day, or the public holiday itself as a day off
 *  ('ph_off'). A rest day is not leave — it writes no attendance row and
 *  touches no leave balance. 'ph_off' uses no PH credit; 'public_holiday' is
 *  the replacement day and does. */
export type ScheduleLeaveType = LeaveType | 'rest_day' | 'ph_off'

export const REST_DAY_LABEL = 'Rest Day'
export const PH_OFF_LABEL = 'Public Holiday'

export const SCHEDULE_LEAVE_LABELS: Partial<Record<ScheduleLeaveType, string>> = {
  ...Object.fromEntries(SCHEDULE_LEAVE_OPTIONS.map(o => [o.type, o.label])),
  rest_day: REST_DAY_LABEL,
  ph_off: PH_OFF_LABEL,
}

/** Attendance status the schedule writes for a leave day. */
export function leaveAttendanceStatus(leaveType: ScheduleLeaveType): 'public_holiday' | 'on_leave' {
  return leaveType === 'ph_off' ? 'public_holiday' : 'on_leave'
}
```

(d) Replace `shouldClearLeaveAttendance` and its comment with:

```ts
/** A schedule-assigned leave writes an attendance row (status on_leave, or
 *  public_holiday for a holiday day off). When the leave marker is replaced,
 *  that row may be deleted — but only while it is still pristine (no clock
 *  data). */
export function shouldClearLeaveAttendance(
  att: Pick<Attendance, 'status' | 'clock_in'> | null | undefined,
): boolean {
  return !!att && (att.status === 'on_leave' || att.status === 'public_holiday') && att.clock_in == null
}
```

Create `src/shared/lib/public-holidays.ts`:

```ts
import { supabase } from './supabase'
import type { PublicHoliday } from '../types'

export interface PublicHolidayRow {
  id: string
  date: string
  name: string
  public_holiday_branches: { branch_id: string }[] | null
}

export function toPublicHoliday(row: PublicHolidayRow): PublicHoliday {
  return {
    id: row.id,
    date: row.date,
    name: row.name,
    branch_ids: (row.public_holiday_branches ?? []).map(b => b.branch_id),
  }
}

/** Holidays dated from `from` to `to` (YYYY-MM-DD, inclusive), oldest first. */
export async function loadPublicHolidays(from: string, to: string): Promise<PublicHoliday[]> {
  const { data } = await supabase
    .from('public_holidays')
    .select('id, date, name, public_holiday_branches(branch_id)')
    .gte('date', from)
    .lte('date', to)
    .order('date')
  return ((data as PublicHolidayRow[] | null) ?? []).map(toPublicHoliday)
}
```

- [ ] **Step 4: Run the tests and the type check**

Run: `npx vitest run src/shared/types/schedule-leave.test.ts src/shared/lib/public-holidays.test.ts && npx tsc -b`
Expected: all tests PASS, no type errors. If `tsc` reports a `Record<ScheduleLeaveType, …>` somewhere now missing `ph_off`, add the `ph_off` entry there with the label `Public Holiday`.

- [ ] **Step 5: Commit**

```bash
git add src/shared/types/index.ts src/shared/types/schedule-leave.test.ts src/shared/lib/public-holidays.ts src/shared/lib/public-holidays.test.ts
git commit -m "feat(schedule): public holiday types and helpers

Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>"
```

---

### Task 3: Schedule page

**Files:**
- Modify: `src/features/schedule/Schedule.tsx`

**Interfaces:**
- Consumes: `PublicHoliday`, `PH_OFF_LABEL`, `holidayFor`, `holidayOn`, `leaveAttendanceStatus` from `src/shared/types`; `loadPublicHolidays(from, to)` from `src/shared/lib/public-holidays`.
- Produces: nothing other tasks use.

The pure rules were tested in Task 2. This task is wiring, checked by `tsc` here and in the browser at Task 7.

- [ ] **Step 1: Imports**

On the type import (line 5) add `PublicHoliday`. On the value import (line 6) add `PH_OFF_LABEL, holidayFor, holidayOn, leaveAttendanceStatus`. Below the `attendance` import (line 9) add:

```ts
import { loadPublicHolidays } from '../../shared/lib/public-holidays'
```

- [ ] **Step 2: Load the week's holidays in `SchedulePage`**

Next to the other `useState` lines in `SchedulePage` add:

```ts
  const [holidays, setHolidays] = useState<PublicHoliday[]>([])
```

Change the week effect from

```ts
  useEffect(() => {
    loadShifts()
    loadMoves()
  }, [weekStart])
```

to

```ts
  useEffect(() => {
    loadShifts()
    loadMoves()
    loadPublicHolidays(toDateStr(weekStart), toDateStr(weekEnd)).then(setHolidays)
  }, [weekStart])
```

- [ ] **Step 3: Holiday name in the week header**

Add `holidays` to `WeekView`'s destructured props and to its prop type (`holidays: PublicHoliday[]`), and pass `holidays={holidays}` where `<WeekView` is rendered.

In the `<thead>`, replace the `weekDays.map` header cell with:

```tsx
              {weekDays.map((d, i) => {
                const hol = holidayOn(holidays, toDateStr(d))
                return (
                  <th
                    key={i}
                    className={`px-2 py-2.5 text-center font-semibold min-w-[110px] ${
                      isToday(d) ? 'text-[#C4813A]' : 'text-brown-faint'
                    }`}
                  >
                    <div>{DAY_LABELS[i]}</div>
                    <div className={`text-[11px] font-normal ${isToday(d) ? 'text-[#C4813A]' : 'text-brown-faint'}`}>
                      {d.toLocaleDateString('en-MY', { day: 'numeric', month: 'short' })}
                      {isToday(d) && ' •'}
                    </div>
                    {hol && (
                      <div className="text-[10px] font-semibold text-[#7B5EA8] max-w-[110px] truncate mx-auto" title={hol.name}>
                        {hol.name}
                      </div>
                    )}
                  </th>
                )
              })}
```

(`#7B5EA8` is the existing `public_holiday` attendance colour.)

- [ ] **Step 4: Public Holiday option in `AssignModal`**

Add a prop `holiday` to `AssignModal`: destructure it and add to the prop type

```ts
  /** The public holiday on this date for this staff member's outlet, if any. */
  holiday: PublicHoliday | null
```

Where `<AssignModal` is rendered, pass:

```tsx
          holiday={holidayFor(holidays, toDateStr(assignTarget.date), assignTarget.staff.branch_id)}
```

Inside the modal's Leave list, directly above `{SCHEDULE_LEAVE_OPTIONS.map(opt => {`, add:

```tsx
              {holiday && (
                <button
                  onClick={() => onAssign({ shiftTypeId: null, leaveType: 'ph_off' })}
                  className="w-full text-left px-3 py-2 rounded-xl transition-colors flex items-center justify-between"
                  style={current?.leave_type === 'ph_off'
                    ? { background: '#7B5EA818', border: '1px solid #7B5EA860' }
                    : { background: '#F9F4EE', border: '1px dashed #D4C5B0' }
                  }
                >
                  <div>
                    <p className="text-sm font-semibold" style={{ color: current?.leave_type === 'ph_off' ? '#7B5EA8' : '#3D2410' }}>
                      {PH_OFF_LABEL}
                    </p>
                    <p className="text-xs text-brown-faint">{holiday.name} · day off, no PH credit used</p>
                  </div>
                  {current?.leave_type === 'ph_off' && <span className="text-xs font-bold" style={{ color: '#7B5EA8' }}>✓</span>}
                </button>
              )}
```

- [ ] **Step 5: Attendance status and error text in `assignShift`**

Replace

```ts
        { staff_id: staffId, date: ds, status: 'on_leave' as const, recorded_by: staff.id },
```

with

```ts
        { staff_id: staffId, date: ds, status: leaveAttendanceStatus(leaveType), recorded_by: staff.id },
```

(`isLeave` already guarantees `leaveType` is non-null there; if `tsc` disagrees, write `leaveAttendanceStatus(leaveType!)`.)

Replace the error branch

```ts
      setScheduleError(leaveType === 'rest_day' && (error as { code?: string }).code === '23514'
```

with

```ts
      setScheduleError((leaveType === 'rest_day' || leaveType === 'ph_off') && (error as { code?: string }).code === '23514'
```

so the database's "… is not a public holiday for this outlet." shows as written.

- [ ] **Step 6: Type check and full test run**

Run: `npx tsc -b && npx vitest run`
Expected: no type errors; the whole suite passes.

- [ ] **Step 7: Commit**

```bash
git add src/features/schedule/Schedule.tsx
git commit -m "feat(schedule): show public holidays and schedule the holiday as a day off

Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>"
```

---

### Task 4: Settings → Public Holidays

**Files:**
- Create: `src/features/settings/PublicHolidaysTab.tsx`
- Create: `src/features/settings/PublicHolidaysTab.test.tsx`
- Modify: `src/features/settings/Settings.tsx` (the `TABS` list at line 18, the tab bodies near line 2103)

**Interfaces:**
- Consumes: `loadPublicHolidays(from, to)`; RPC `save_public_holiday(p_id, p_date, p_name, p_branch_ids)`; delete on `public_holidays`; `Branch`, `PublicHoliday` types.
- Produces: `export function PublicHolidaysTab({ branches, canEdit }: { branches: Branch[]; canEdit: boolean })`.

- [ ] **Step 1: Write the failing tests**

Create `src/features/settings/PublicHolidaysTab.test.tsx`:

```tsx
// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react'
import type { Branch } from '../../shared/types'

type Res = { data: unknown; error: { message: string; code?: string } | null }

const h = vi.hoisted(() => {
  const state = {
    rows: [] as unknown[],
    rpcCalls: [] as { fn: string; args: unknown }[],
    rpcResult: { data: 'new-id', error: null } as Res,
    deleteResult: { data: [{ id: 'h1' }], error: null } as Res,
    deleting: false,
  }
  const query: Record<string, unknown> = {}
  query.select = () => query
  query.gte = () => query
  query.lte = () => query
  query.order = () => query
  query.eq = () => query
  query.delete = () => { state.deleting = true; return query }
  query.then = (ok: (v: unknown) => unknown) => {
    const res = state.deleting ? state.deleteResult : { data: state.rows, error: null }
    state.deleting = false
    return Promise.resolve(res).then(ok)
  }
  return {
    state,
    supabase: {
      from: () => query,
      rpc: (fn: string, args: unknown) => { state.rpcCalls.push({ fn, args }); return Promise.resolve(state.rpcResult) },
    },
  }
})

vi.mock('../../shared/lib/supabase', () => ({ supabase: h.supabase }))

const { PublicHolidaysTab } = await import('./PublicHolidaysTab')

const BRANCHES = [
  { id: 'b1', name: 'Cheras', is_active: true },
  { id: 'b2', name: 'Kepong', is_active: true },
] as unknown as Branch[]

const LABOUR = { id: 'h1', date: '2027-05-01', name: 'Labour Day', public_holiday_branches: [{ branch_id: 'b1' }, { branch_id: 'b2' }] }
const FT_DAY = { id: 'h2', date: '2027-02-01', name: 'Federal Territory Day', public_holiday_branches: [{ branch_id: 'b1' }] }

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2027-01-15T04:00:00Z'))
  h.state.rows = [FT_DAY, LABOUR]
  h.state.rpcCalls.length = 0
  h.state.rpcResult = { data: 'new-id', error: null }
  h.state.deleteResult = { data: [{ id: 'h1' }], error: null }
})
afterEach(() => { cleanup(); vi.useRealTimers() })

describe('PublicHolidaysTab', () => {
  it('lists the year with outlet names, "All outlets" when every outlet is listed', async () => {
    render(<PublicHolidaysTab branches={BRANCHES} canEdit />)
    expect(await screen.findByText('Labour Day')).toBeTruthy()
    expect(screen.getByText('All outlets')).toBeTruthy()
    expect(screen.getByText('Federal Territory Day')).toBeTruthy()
    expect(screen.getByText('Cheras')).toBeTruthy()
  })

  it('hides the editing controls from people who cannot edit', async () => {
    render(<PublicHolidaysTab branches={BRANCHES} canEdit={false} />)
    await screen.findByText('Labour Day')
    expect(screen.queryByText('Add holiday')).toBeNull()
    expect(screen.queryByLabelText('Edit Labour Day')).toBeNull()
  })

  it('saves a new holiday through the RPC with every outlet ticked by default', async () => {
    render(<PublicHolidaysTab branches={BRANCHES} canEdit />)
    await screen.findByText('Labour Day')
    fireEvent.click(screen.getByText('Add holiday'))
    fireEvent.change(screen.getByLabelText('Date'), { target: { value: '2027-08-31' } })
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'National Day' } })
    fireEvent.click(screen.getByText('Save'))
    await waitFor(() => expect(h.state.rpcCalls).toEqual([{
      fn: 'save_public_holiday',
      args: { p_id: null, p_date: '2027-08-31', p_name: 'National Day', p_branch_ids: ['b1', 'b2'] },
    }]))
  })

  it('refuses to save without a date, a name and an outlet', async () => {
    render(<PublicHolidaysTab branches={BRANCHES} canEdit />)
    await screen.findByText('Labour Day')
    fireEvent.click(screen.getByText('Add holiday'))
    fireEvent.click(screen.getByText('Save'))
    expect(await screen.findByText('Date, name and at least one outlet are required.')).toBeTruthy()
    expect(h.state.rpcCalls).toEqual([])
  })

  it('shows the database message when the save is rejected', async () => {
    h.state.rpcResult = { data: null, error: { message: 'This holiday has already granted PH credits.', code: '23514' } }
    render(<PublicHolidaysTab branches={BRANCHES} canEdit />)
    await screen.findByText('Labour Day')
    fireEvent.click(screen.getByLabelText('Edit Labour Day'))
    fireEvent.click(screen.getByText('Save'))
    expect(await screen.findByText('This holiday has already granted PH credits.')).toBeTruthy()
  })

  it('names the clash when the date is already taken', async () => {
    h.state.rpcResult = { data: null, error: { message: 'duplicate key value', code: '23505' } }
    render(<PublicHolidaysTab branches={BRANCHES} canEdit />)
    await screen.findByText('Labour Day')
    fireEvent.click(screen.getByLabelText('Edit Labour Day'))
    fireEvent.click(screen.getByText('Save'))
    expect(await screen.findByText('There is already a holiday on that date.')).toBeTruthy()
  })

  it('explains why a holiday with credits cannot be deleted', async () => {
    h.state.deleteResult = { data: null, error: { message: 'violates foreign key constraint', code: '23503' } }
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    render(<PublicHolidaysTab branches={BRANCHES} canEdit />)
    await screen.findByText('Labour Day')
    fireEvent.click(screen.getByLabelText('Delete Labour Day'))
    expect(await screen.findByText('This holiday has already granted PH credits.')).toBeTruthy()
  })

  it('reports a delete that removed nothing', async () => {
    h.state.deleteResult = { data: [], error: null }
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    render(<PublicHolidaysTab branches={BRANCHES} canEdit />)
    await screen.findByText('Labour Day')
    fireEvent.click(screen.getByLabelText('Delete Labour Day'))
    expect(await screen.findByText("Couldn't delete: it was not saved — you may have been signed out.")).toBeTruthy()
  })
})
```

- [ ] **Step 2: Run the tests to see them fail**

Run: `npx vitest run src/features/settings/PublicHolidaysTab.test.tsx`
Expected: FAIL, cannot find module `./PublicHolidaysTab`.

- [ ] **Step 3: Write the component**

Create `src/features/settings/PublicHolidaysTab.tsx`:

```tsx
import { useEffect, useState } from 'react'
import { supabase } from '../../shared/lib/supabase'
import { loadPublicHolidays } from '../../shared/lib/public-holidays'
import { writeOutcome } from '../../shared/lib/db-write'
import type { Branch, PublicHoliday } from '../../shared/types'

const HAS_CREDITS = 'This holiday has already granted PH credits.'

const inputCls =
  'w-full border border-[#D4C5B0] rounded-lg px-3 py-2 text-sm text-brown-dark bg-white focus:outline-none focus:border-[#C4813A]'
const labelCls = 'block text-xs font-semibold text-brown-medium mb-1'

type Draft = { id: string | null; date: string; name: string; branchIds: string[] }

function fmtDate(ds: string): string {
  return new Date(`${ds}T00:00:00`).toLocaleDateString('en-MY', { weekday: 'short', day: 'numeric', month: 'short' })
}

/** Public holiday calendar: which dates are holidays, and for which outlets. */
export function PublicHolidaysTab({ branches, canEdit }: { branches: Branch[]; canEdit: boolean }) {
  const outlets = branches.filter(b => b.is_active)
  const [year, setYear] = useState(() => new Date().getFullYear())
  const [holidays, setHolidays] = useState<PublicHoliday[] | null>(null)
  const [draft, setDraft] = useState<Draft | null>(null)
  const [saving, setSaving] = useState(false)
  const [formError, setFormError] = useState('')
  const [listError, setListError] = useState('')

  function load() {
    loadPublicHolidays(`${year}-01-01`, `${year}-12-31`).then(setHolidays)
  }
  useEffect(() => { setHolidays(null); load() }, [year])

  function outletText(h: PublicHoliday): string {
    if (outlets.length > 0 && outlets.every(b => h.branch_ids.includes(b.id))) return 'All outlets'
    const names = branches.filter(b => h.branch_ids.includes(b.id)).map(b => b.name)
    return names.length ? names.join(', ') : '—'
  }

  function openNew() {
    setFormError('')
    setDraft({ id: null, date: '', name: '', branchIds: outlets.map(b => b.id) })
  }
  function openEdit(h: PublicHoliday) {
    setFormError('')
    setDraft({ id: h.id, date: h.date, name: h.name, branchIds: [...h.branch_ids] })
  }
  function toggleOutlet(id: string) {
    setDraft(d => d && ({
      ...d,
      branchIds: d.branchIds.includes(id) ? d.branchIds.filter(x => x !== id) : [...d.branchIds, id],
    }))
  }

  async function save() {
    if (!draft) return
    if (!draft.date || !draft.name.trim() || draft.branchIds.length === 0) {
      setFormError('Date, name and at least one outlet are required.')
      return
    }
    setSaving(true)
    setFormError('')
    const { error } = await supabase.rpc('save_public_holiday', {
      p_id: draft.id,
      p_date: draft.date,
      p_name: draft.name.trim(),
      p_branch_ids: draft.branchIds,
    })
    setSaving(false)
    if (error) {
      setFormError((error as { code?: string }).code === '23505'
        ? 'There is already a holiday on that date.'
        : error.message)
      return
    }
    setDraft(null)
    load()
  }

  async function remove(h: PublicHoliday) {
    if (!window.confirm(`Delete ${h.name} (${fmtDate(h.date)})?`)) return
    setListError('')
    const res = await supabase.from('public_holidays').delete().eq('id', h.id).select('id')
    if (res.error && (res.error as { code?: string }).code === '23503') {
      setListError(HAS_CREDITS)
      return
    }
    const outcome = writeOutcome(res)
    if (!outcome.ok) {
      setListError(`Couldn't delete: ${outcome.reason}`)
      return
    }
    load()
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h2 className="font-bold text-brown-dark">Public Holidays</h2>
          <p className="text-xs text-brown-faint">
            Staff who work on a holiday, or whose Rest Day falls on it, get 1 PH Replacement credit the next morning.
          </p>
        </div>
        {canEdit && (
          <button onClick={openNew} className="px-3 py-2 rounded-xl bg-[#C4813A] text-white text-sm font-semibold hover:bg-[#A86C2C] whitespace-nowrap">
            Add holiday
          </button>
        )}
      </div>

      <div className="flex items-center gap-2 text-sm">
        <button onClick={() => setYear(y => y - 1)} aria-label="Previous year" className="px-2 py-1 rounded-lg border border-[#D4C5B0] text-brown-medium hover:bg-[#F5EDE0]">‹</button>
        <span className="font-semibold text-brown-dark w-12 text-center">{year}</span>
        <button onClick={() => setYear(y => y + 1)} aria-label="Next year" className="px-2 py-1 rounded-lg border border-[#D4C5B0] text-brown-medium hover:bg-[#F5EDE0]">›</button>
      </div>

      {listError && <p className="text-xs text-red-600 bg-red-50 rounded-lg px-3 py-2">{listError}</p>}

      <div className="bg-white rounded-xl border border-[#E8DDD0] divide-y divide-[#F0E8DC]">
        {holidays === null && <p className="px-4 py-3 text-sm text-brown-faint">Loading…</p>}
        {holidays?.length === 0 && <p className="px-4 py-3 text-sm text-brown-faint">No holidays entered for {year}.</p>}
        {holidays?.map(h => (
          <div key={h.id} className="px-4 py-3 flex items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="text-sm font-semibold text-brown-dark">{h.name}</p>
              <p className="text-xs text-brown-faint">{fmtDate(h.date)}</p>
              <p className="text-xs text-brown-muted">{outletText(h)}</p>
            </div>
            {canEdit && (
              <div className="flex gap-2 shrink-0">
                <button onClick={() => openEdit(h)} aria-label={`Edit ${h.name}`} className="text-xs font-semibold text-[#C4813A] hover:underline">Edit</button>
                <button onClick={() => remove(h)} aria-label={`Delete ${h.name}`} className="text-xs font-semibold text-[#9E4A30] hover:underline">Delete</button>
              </div>
            )}
          </div>
        ))}
      </div>

      {draft && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="bg-cream-light rounded-2xl shadow-xl w-full max-w-md">
            <div className="flex items-center justify-between px-6 pt-5 pb-4 border-b border-[#E8DDD0]">
              <h2 className="font-bold text-brown-dark text-lg">{draft.id ? 'Edit holiday' : 'Add holiday'}</h2>
              <button onClick={() => setDraft(null)} aria-label="Close" className="text-brown-faint hover:text-brown-dark text-xl leading-none">✕</button>
            </div>
            <div className="px-6 py-5 space-y-4">
              {formError && <p className="text-xs text-red-600 bg-red-50 rounded-lg px-3 py-2">{formError}</p>}
              <div>
                <label htmlFor="ph-date" className={labelCls}>Date</label>
                <input id="ph-date" type="date" className={inputCls} value={draft.date}
                  onChange={e => setDraft(d => d && ({ ...d, date: e.target.value }))} />
              </div>
              <div>
                <label htmlFor="ph-name" className={labelCls}>Name</label>
                <input id="ph-name" type="text" className={inputCls} placeholder="e.g. Labour Day" value={draft.name}
                  onChange={e => setDraft(d => d && ({ ...d, name: e.target.value }))} />
              </div>
              <div>
                <p className={labelCls}>Outlets</p>
                <div className="border border-[#D4C5B0] rounded-lg divide-y divide-[#F0E8DC] bg-white">
                  {outlets.map(b => (
                    <label key={b.id} className="flex items-center gap-2 px-3 py-2 text-sm text-brown-dark cursor-pointer hover:bg-[#F5EDE0]">
                      <input type="checkbox" checked={draft.branchIds.includes(b.id)} onChange={() => toggleOutlet(b.id)} />
                      {b.name}
                    </label>
                  ))}
                </div>
              </div>
              <div className="flex gap-3 pt-1">
                <button onClick={() => setDraft(null)} className="flex-1 py-2.5 rounded-xl border border-[#D4C5B0] text-sm text-brown-medium font-medium hover:bg-[#F5EDE0]">
                  Cancel
                </button>
                <button onClick={save} disabled={saving} className="flex-1 py-2.5 rounded-xl bg-[#C4813A] text-white text-sm font-semibold hover:bg-[#A86C2C] disabled:opacity-60">
                  {saving ? 'Saving...' : 'Save'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
```

- [ ] **Step 4: Run the tests**

Run: `npx vitest run src/features/settings/PublicHolidaysTab.test.tsx`
Expected: 8 tests PASS.

- [ ] **Step 5: Register the tab in Settings**

In `src/features/settings/Settings.tsx`:

(a) Add the import near the other local imports:

```ts
import { PublicHolidaysTab } from './PublicHolidaysTab'
```

(b) In `TABS`, after the `leave` entry, add:

```ts
  { id: 'holidays',       label: 'Public Holidays',     icon: '🎌' },
```

(c) In the tab bodies, after the `tab === 'leave'` block, add:

```tsx
            {tab === 'holidays' && (
              <PublicHolidaysTab branches={branches} canEdit={canEditHolidays} />
            )}
```

(d) In `SettingsPage`, define `canEditHolidays` from the signed-in staff member. `SettingsPage` reads the current user the same way `RolesTab` does (line 727 onward computes `isOwner`); use that same source:

```ts
  const canEditHolidays = !!staff && ['admin', 'owner'].includes(staff.system_role)
```

If `SettingsPage` does not already have `staff`, add `const { staff } = useAuth()` at its top and import `useAuth` from `'../auth/AuthContext'` (the import `RolesTab` already relies on).

- [ ] **Step 6: Type check and settings tests**

Run: `npx tsc -b && npx vitest run src/features/settings`
Expected: no type errors; all settings tests PASS.

- [ ] **Step 7: Commit**

```bash
git add src/features/settings/PublicHolidaysTab.tsx src/features/settings/PublicHolidaysTab.test.tsx src/features/settings/Settings.tsx
git commit -m "feat(settings): public holiday calendar per outlet

Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>"
```

---

### Task 5: Leave page shows where a credit came from

**Files:**
- Modify: `src/features/hr/HrLeave.tsx` (the PH Replacement card near lines 359–371)

**Interfaces:**
- Consumes: `isAutoPhCredit` from `src/shared/types` (Task 2); `PhReplacement.reason`, `PhReplacement.grant_source`.
- Produces: nothing other tasks use.

`isAutoPhCredit` is already tested in Task 2. This is a markup change.

- [ ] **Step 1: Add the import**

Add `isAutoPhCredit` to the value import from `'../../shared/types'` in `src/features/hr/HrLeave.tsx`.

- [ ] **Step 2: Show reason and tag**

Replace

```tsx
              <p key={g.id} className={`text-[10px] mt-0.5 ${soon ? 'text-[#C4813A] font-semibold' : 'text-brown-faint'}`}>
                1 day · expires {new Date(g.expires_at).toLocaleDateString('en-MY', { day: 'numeric', month: 'short' })}{soon ? ' ⚠️' : ''}
              </p>
```

with

```tsx
              <p key={g.id} className={`text-[10px] mt-0.5 ${soon ? 'text-[#C4813A] font-semibold' : 'text-brown-faint'}`}>
                {g.reason?.trim() || '1 day'}
                {isAutoPhCredit(g) && <span className="ml-1 px-1 rounded bg-[#7B5EA815] text-[#7B5EA8] font-semibold">Auto</span>}
                {' '}· expires {new Date(g.expires_at).toLocaleDateString('en-MY', { day: 'numeric', month: 'short' })}{soon ? ' ⚠️' : ''}
              </p>
```

- [ ] **Step 3: Type check and full test run**

Run: `npx tsc -b && npx vitest run`
Expected: no type errors; the whole suite passes.

- [ ] **Step 4: Commit**

```bash
git add src/features/hr/HrLeave.tsx
git commit -m "feat(leave): show which holiday a PH credit is for and mark automatic ones

Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>"
```

---

### Task 6: Holiday list for the rest of 2026 and 2027

**Files:**
- Create: `supabase/seed-2026-12-08-public-holidays.sql`

**Interfaces:**
- Consumes: tables from Task 1; live `branches` rows.
- Produces: the calendar rows, on dev now and on prod at Task 8.

- [ ] **Step 1: Look up the official lists**

Find the Malaysian government's announced public holiday list for 2027 (Cabinet, Constitution and Inter-Government Relations Division, Prime Minister's Department) and cross-check each date against one second source. Collect, for Kuala Lumpur and for Selangor: every date from the go-live date to 2027-12-31, its name, and whether it is national or state-only. Note which dates are marked as subject to change (moon sighting).

Rules for the list:
- National holidays → every active outlet.
- Kuala Lumpur-only holidays → Cheras and Kepong.
- Selangor-only holidays → Puchong, once a Puchong row exists in `branches`. Until then they are left out and listed for the owner in Step 4.
- Where a holiday is officially moved to the next working day because it falls on a Sunday, enter the date as gazetted and add a second row for the replacement day only if the official list names one.

- [ ] **Step 2: Confirm the outlets on the target database**

```sql
select id, name, is_active from branches order by name;
```

Expected: the outlet names the seed will match on. Use the exact names returned.

- [ ] **Step 3: Write the seed**

Create `supabase/seed-2026-12-08-public-holidays.sql` in this shape, one `values` row per holiday from Step 1. `scope` is `ALL`, `KL` or `SEL`. The two outlet-name arrays use the exact names from Step 2.

```sql
-- Public holidays, go-live to 2027-12-31. Source: <URL of the official list>, checked <date>.
-- Idempotent: a date already entered is left alone.
with src (date, name, scope) as (
  values
    -- one row per holiday from the official list, for example:
    -- ('2027-05-01'::date, 'Labour Day', 'ALL'),
    <rows>
), ins as (
  insert into public_holidays (date, name)
  select date, name from src
  on conflict (date) do nothing
  returning id, date
)
insert into public_holiday_branches (public_holiday_id, branch_id)
select i.id, b.id
  from ins i
  join src s on s.date = i.date
  join branches b on b.is_active
   and (s.scope = 'ALL'
     or (s.scope = 'KL'  and b.name = any (array[<KL outlet names>]))
     or (s.scope = 'SEL' and b.name = any (array[<Selangor outlet names>])))
on conflict do nothing;
```

`<rows>`, the source URL and the name arrays are filled from Steps 1 and 2 in this step; the file committed has no angle-bracket markers left.

- [ ] **Step 4: Run it on dev and read it back**

Run the seed on dev, then:

```sql
select h.date, to_char(h.date, 'Dy') as day, h.name, string_agg(b.name, ', ' order by b.name) as outlets
  from public_holidays h
  left join public_holiday_branches hb on hb.public_holiday_id = h.id
  left join branches b on b.id = hb.branch_id
 group by h.id order by h.date;
```

Expected: one row per holiday from Step 1, none with empty outlets. Run the seed a second time: the row count does not change.

- [ ] **Step 5: Give the owner the list**

Show the owner the Step 4 result as a table (in Chinese, per the owner's preference), flag the dates that may still move, and list any Selangor-only holidays held back. Apply any corrections to the seed file and re-run Step 4.

- [ ] **Step 6: Commit**

```bash
git add supabase/seed-2026-12-08-public-holidays.sql
git commit -m "feat(db): seed public holidays to end of 2027

Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>"
```

---

### Task 7: Dev browser check

**Files:** none changed unless a defect is found.

**Interfaces:**
- Consumes: everything above, on dev.

- [ ] **Step 1: Start the app against dev**

Add a launch entry to `.claude/launch.json` named `public-holidays-dev` that runs this worktree's dev server against the dev Supabase project (copy the shape of the existing `org-chart-dev` entry and change the name, working directory and port). Start it with `preview_start {name: "public-holidays-dev"}`. Do not use an entry that points at prod.

- [ ] **Step 2: Settings**

Signed in as an admin on dev: open Settings → Public Holidays. Check: the seeded year lists; add a `[TEST]` holiday dated yesterday for one outlet; edit its name; the outlet text updates; the console has no errors.

- [ ] **Step 3: Schedule**

Open Schedule on the week holding the `[TEST]` holiday. Check: the header shows the holiday name; for a staff member of that outlet the day picker offers **Public Holiday** and saving shows "Public Holiday" in the cell; for a staff member of another outlet the option is absent; **Public Holiday Replacement** still asks for a credit.

- [ ] **Step 4: Grant and Leave**

Give one staff member of that outlet a Rest Day on the `[TEST]` holiday, then run on dev:

```sql
select grant_ph_credits();
select s.name, r.reason, r.grant_source, r.expires_at
  from ph_replacements r join staff s on s.id = r.staff_id
 where r.public_holiday_id = (select id from public_holidays where name like '[TEST]%');
```

Expected: one credit for that person, `rest_day`. Open Leave as that person: the PH Replacement card shows the holiday name with the "Auto" tag. Back in Settings, deleting the `[TEST]` holiday shows "This holiday has already granted PH credits."

- [ ] **Step 5: Clean up dev**

```sql
delete from ph_replacements where public_holiday_id in (select id from public_holidays where name like '[TEST]%');
delete from scheduled_shifts where leave_type = 'ph_off' and date in (select date from public_holidays where name like '[TEST]%');
delete from public_holidays where name like '[TEST]%';
```

- [ ] **Step 6: Screenshot and commit any fixes**

Take screenshots of the Settings tab and the schedule header for the owner. If a defect was fixed, commit it with a `fix(...)` message and re-run `npx vitest run && npx tsc -b`.

---

### Task 8: Prod rollout

Each step that touches prod or `main` waits for the owner's go-ahead in chat.

- [ ] **Step 1: Push and open the PR**

```bash
git push -u origin feature/public-holidays
```

```bash
gh pr create --title "Public holidays: calendar and automatic PH credits" --body "$(cat <<'EOF'
## What
- Public holiday calendar per outlet (Settings → Public Holidays)
- Daily job grants 1 PH credit to staff who worked the holiday or whose Rest Day fell on it
- Schedule: holiday name in the header, and Public Holiday as a day off (no credit)
- Leave: credits show their holiday and an Auto tag

## Before merging
Run on prod, in order: `supabase/migration-2026-12-08-public-holidays.sql`, then `supabase/seed-2026-12-08-public-holidays.sql`.

Spec: docs/superpowers/specs/2026-12-08-public-holidays-design.md

🤖 Generated with [Claude Code](https://claude.com/claude-code)
EOF
)"
```

- [ ] **Step 2: Prod SQL (owner go-ahead)**

Run Task 1 Step 1's three queries on prod and compare with dev. Then run the migration on prod. Check:

```sql
select count(*) from public_holidays;                                   -- 0
select jobname, schedule from cron.job where jobname = 'ph-grant-daily';  -- 1 row
select pg_get_constraintdef(oid) from pg_constraint
 where conname = 'scheduled_shifts_leave_type_check';                   -- lists ph_off
```

Do not run the verify script on prod.

- [ ] **Step 3: Prod seed (owner go-ahead, after the owner approved the list)**

Run Task 6 Step 2 on prod and adjust the outlet names in the seed if prod differs. Run the seed, then Task 6 Step 4's read-back query. Confirm no holiday dated before today is inside the last 7 days unless the owner wants credits for it: the first nightly run looks back 7 days.

- [ ] **Step 4: Merge (owner go-ahead)**

Merge the PR. Confirm the Vercel production deploy succeeds, then open Settings → Public Holidays on prod and check the list loads.

- [ ] **Step 5: First holiday follow-up**

The morning after the first holiday on prod, run:

```sql
select s.name, r.reason, r.grant_source, r.expires_at
  from ph_replacements r join staff s on s.id = r.staff_id
 where r.public_holiday_id is not null order by r.granted_at desc limit 50;
```

Compare with that day's attendance and schedule, and report the result to the owner.

- [ ] **Step 6: Wrap up**

`git push origin main` is not needed (the merge is on GitHub); pull `main` locally. Update memory: a `public-holidays.md` entry with what is live, and its line in `MEMORY.md`.
