-- ============================================================================
-- Clock-in geofence, part A: extra outlets a person may clock in at (2026-12-04)
--
-- Run BEFORE the front end that reads the column, and before part B.
-- Harmless on its own: the old front end ignores the column.
--
-- staff.extra_clock_branch_ids = outlets, besides the home outlet named in
-- staff.branch, where this person may clock in and out. Empty for almost
-- everyone. Read by checkClockLocation (src/shared/lib/geofence.ts).
--
-- Idempotent.
-- ============================================================================

alter table staff
  add column if not exists extra_clock_branch_ids uuid[] not null default '{}';

-- Staff may update their own row (staff_update policy), so without this guard
-- anyone could add an outlet to themselves. Same shape as the other staff guards.
create or replace function staff_guard_extra_clock_branches()
returns trigger
language plpgsql
set search_path to 'public'
as $$
begin
  if new.extra_clock_branch_ids is not distinct from old.extra_clock_branch_ids then
    return new;
  end if;
  if auth.uid() is null then
    return new;  -- service key / SQL editor
  end if;
  if not (coalesce(current_rank() = 'manager', false)
          or coalesce(current_system_role() in ('manager','admin','owner'), false)) then
    raise exception 'Only a manager can change where a staff member may clock in.'
      using errcode = '42501';
  end if;
  return new;
end;
$$;

drop trigger if exists staff_guard_extra_clock_branches_trg on staff;
create trigger staff_guard_extra_clock_branches_trg
  before update on staff
  for each row execute function staff_guard_extra_clock_branches();

-- Owner's rule, 2026-12-04: Phang Zhen Lin and Manting are managers across
-- Cheras and Kepong. Home outlet is Cheras; Kepong is the extra one.
update staff
   set extra_clock_branch_ids = array(select id from branches where name = 'Kepong')
 where id in ('a8fbbc9f-6c5f-4523-b462-25cf47e906ef',   -- Phang Zhen Lin
              '451b0882-b1cf-47b2-86f9-edbe5e93a1db');  -- Manting

-- == Verify ==================================================================
-- Expect exactly two rows, each naming Kepong.
select s.name, s.branch, array(select b.name from branches b where b.id = any(s.extra_clock_branch_ids)) as extra_outlets
  from staff s
 where s.extra_clock_branch_ids <> '{}'
 order by s.name;
