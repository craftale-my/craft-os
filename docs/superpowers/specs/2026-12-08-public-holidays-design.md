# Public Holidays: calendar and automatic PH credits

Date: 2026-12-08
Status: design approved by owner, not yet planned or built
Branch: `feature/public-holidays`

## Problem

Staff who work on a public holiday are owed a replacement day. Craft OS already
holds the spending side of this: `ph_replacements` credits, a PH Replacement
leave request that uses one, and a schedule PH Replacement day that must name
one. The earning side is manual. A manager has to open Leave, press "Grant PH
Replacement" and tick names. Almost nobody does: on 2026-12-01 prod had one
credit ever granted and 98 PH Replacement days with no credit behind them.

The system also has no idea which days are public holidays.

## Goals

1. Hold the Malaysian public holiday calendar, per outlet.
2. Grant PH credits automatically from that calendar.
3. Let a manager give staff the holiday itself off on the schedule.

The spending side (leave request, schedule PH Replacement day, expiry) does not
change.

## Rules (owner decisions, 2026-12-08)

On a public holiday that applies to the staff member's home outlet
(`staff.branch_id`):

| The day holds | Result |
|---|---|
| An attendance row with a clock-in | 1 PH credit, source `worked` |
| A Rest Day on the schedule | 1 PH credit, source `rest_day` |
| Public Holiday (day off) on the schedule | No credit. The day is the paid holiday. |
| Any other leave (MC, annual, unpaid, …) | No credit |
| A shift, no clock-in (absent) | No credit |

- One credit per staff member per holiday at most. Clock-in wins over Rest Day
  when both are present.
- A credit expires `leave_ph_expiry_months` (default 3) after the **holiday
  date**, not after the day it was granted.
- A night shift counts on its shift date, which is the attendance row's `date`.
- Only holidays from go-live onward. Nothing is back-filled, and the 98 legacy
  days stay as they are.
- Applies to every active staff member with `needs_schedule = true`, part-time
  included. (My default. The owner can ask for an employment-type exclusion.)
- A credit is never taken back automatically. If a manager later changes that
  day's attendance or schedule, they remove the credit by hand. (My default:
  automatic removal could delete a credit that is already used.)
  Removing means setting the credit's status to `expired`, never deleting the
  row: a deleted credit is granted again by the next nightly run inside the
  7-day window. There is no button for this yet; it is done in SQL.

## Data model

### `public_holidays`

| Column | Type | Notes |
|---|---|---|
| `id` | uuid pk | |
| `date` | date, unique | One row per date. Two holidays on one date share a row and a combined name. |
| `name` | text not null | e.g. `Labour Day` |
| `created_by` | uuid → staff | |
| `created_at` | timestamptz | |

### `public_holiday_branches`

`(public_holiday_id → public_holidays on delete cascade, branch_id → branches on
delete cascade)`, primary key on both. A holiday applies to exactly the branches
listed. A national holiday lists every active branch.

### `ph_replacements` (existing, two new columns)

- `public_holiday_id uuid references public_holidays(id) on delete restrict`,
  null for manual grants.
- `grant_source text not null default 'manual' check (grant_source in
  ('manual','worked','rest_day'))`.
- Unique index on `(staff_id, public_holiday_id) where public_holiday_id is not
  null`. This is what makes the grant job safe to re-run.

### `scheduled_shifts.leave_type`

Add `'ph_off'` to `scheduled_shifts_leave_type_check`. `public_holiday` keeps
its meaning (PH Replacement, needs a credit).

### Row-level security

- `public_holidays`, `public_holiday_branches`: every authenticated user reads;
  only system role admin or owner writes, using the existing system-role helper.
- `ph_replacements` policies do not change. The grant function is
  `security definer`.

## Behaviour

### Grant job: `grant_ph_credits(p_from date, p_to date)`

`security definer`, callable by cron or by admin/owner.

For each holiday with `date` between `p_from` and `p_to`, and each active
`needs_schedule` staff member whose `branch_id` is in that holiday's branches:

1. If `attendance` has a row for (staff, date) with `clock_in is not null`,
   source is `worked`.
2. Else if `scheduled_shifts` has a row for (staff, date) with
   `leave_type = 'rest_day'`, source is `rest_day`.
3. Else skip.

Insert a credit with `reason = name || ' ' || date`, `expires_at = date +
leave_ph_expiry_months`, `granted_by = null`, `on conflict do nothing`. A credit
whose `expires_at` is already past is not inserted.

A new cron job `ph-grant-daily` runs at 20:05 UTC (04:05 MYT) and calls it for
the **last 7 days** up to yesterday (MYT). The 7-day window picks up a clock-in
that a manager corrects a few days late. The unique index keeps it from granting
twice.

### Guards on the calendar

- Deleting a holiday that has credits fails (the `on delete restrict` foreign
  key). The UI shows "This holiday has already granted PH credits."
- Changing the `date` of a holiday that has credits is blocked by a trigger with
  the same message. The name and the branch list stay editable.

### Schedule: Public Holiday (day off)

- New schedule option, label **Public Holiday**, stored as
  `leave_type = 'ph_off'`.
- A before-insert/update trigger rejects `ph_off` unless the date is a holiday
  for the staff member's home outlet: "<date> is not a public holiday for this
  outlet."
- It needs no credit. `scheduled_shifts_ph_credit_check` already clears
  `ph_replacement_id` for anything other than `public_holiday`.
- The app writes the attendance row with status `public_holiday` (an existing
  status, already excused in the Attendance Report) instead of `on_leave`.
- It fills the day for the "no gaps" rule. It is not a Rest Day, so the week
  still needs its one Rest Day.

## UI (all strings English)

### Settings → Public Holidays (admin and owner)

- Year picker, then a list: date, weekday, name, outlets.
- Add / edit: date, name, outlet checkboxes with "All outlets".
- Delete with confirm; disabled with the message above once credits exist.

### Schedule

- The column header for a holiday date shows the holiday name under the date,
  for the outlet being viewed.
- The day picker shows **Public Holiday** only on a date that is a holiday for
  that staff member's outlet.
- The grid cell reads "Public Holiday". "PH · <reason>" for a PH Replacement
  day is unchanged.

### Leave

- The PH credit list shows the reason as now, plus a small "Auto" tag when
  `grant_source` is not `manual`.
- "Grant PH Replacement" stays for manual cases.

## Seed data

- The implementation looks up the officially announced lists for the rest of
  2026 and for 2027; nothing is entered from memory.
- National holidays apply to all branches. State holidays apply by state:
  Cheras and Kepong are Kuala Lumpur, Puchong is Selangor.
- Dates that depend on moon sighting are entered as announced and corrected in
  Settings if they move. The owner reviews the list before it goes to prod.
- Each November the next year's list is added the same way.

## Out of scope

- Public holiday pay rates and payroll.
- Back-filling credits for past holidays.
- Notifying staff when a credit is granted.
- Automatic removal of a credit after the day is edited.
- Holiday entitlement following the outlet worked at instead of the home outlet.

## Legal note

Under the Employment Act 1955, employees it covers are owed holiday pay for
work on a public holiday, and whether a replacement day can stand in for that
depends on the holiday and on agreement. This design records replacement days
only. The owner should confirm the company's practice with an HR adviser.

## Testing

- Unit tests (Vitest): schedule option list and label for `ph_off`; attendance
  status written for `ph_off`; Settings list and form; "Auto" tag.
- SQL VERIFY on dev with a `[TEST]` holiday and test staff, one row per case in
  the rules table, plus: second run grants nothing; a late clock-in inside 7
  days is picked up; a holiday not listed for the staff member's outlet grants
  nothing; `ph_off` on a non-holiday date is rejected; delete and date change
  are blocked once credits exist.
- Browser check on dev: Settings add/edit, schedule header and picker, Leave
  credit list.

## Rollout

1. Dev: run the migration, run VERIFY, browser check.
2. Owner reviews the seeded holiday list.
3. Prod: run the migration and the seed.
4. Merge the PR; Vercel deploys the UI.

The migration is safe before the UI ships: the job only grants credits, and the
old UI ignores the new columns and never writes `ph_off`.
