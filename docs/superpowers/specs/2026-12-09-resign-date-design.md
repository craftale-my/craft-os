# Resign date: last working day and exit reason

Date: 2026-12-09. Approved by the owner in chat the same day.

## Problem

"Mark as Resigned" on a staff profile only sets `staff.status = 'resigned'`.
No date is stored, so nobody can later tell when someone left or why.

## Decisions (owner)

1. The last working day may be in the future (staff hands in notice today,
   leaves at month end).
2. Record the last working day plus an exit reason and an optional note.

Not in scope: notice-given date, notice-period checks, turnover reports,
rehire history (one exit record per staff member; a reactivation clears it).

## Approach

Keep `status` as the single switch every screen already reads. Add the date
and let a nightly job flip the status when the date has passed. The 10+
places that test `status === 'resigned'` stay untouched.

Rejected: deriving the status from the date at read time (touches every
reader), and a separate exit-history table with many rows per staff member
(nothing needs it yet).

## Data

- `staff.last_working_date date null`. On `staff` because the schedule and
  the directory need it and every signed-in staff member may read `staff`.
- `staff_exit` (one row per staff member): `exit_reason`, `exit_note`,
  `recorded_by`, `recorded_at`.
  - Read: hr / manager / admin / owner (`can_read_staff_private()`), never
    the staff member themself. This is why it is not on `staff_private`,
    which the subject can read and write.
  - Write: only through the two functions below.
- `exit_reason` values: `resigned`, `terminated`, `contract_ended`,
  `absconded`, `other`. Null only on rows backfilled from old data.

## Rules

- "Today" is the Malaysia date everywhere.
- `set_staff_exit(staff, date, reason, note)`: manager tier only, not on
  yourself, an owner's row only by the owner.
  - Date today or earlier: status becomes `resigned` at once.
  - Date in the future: status stays `active`; the person keeps logging in,
    clocking in and being scheduled up to and including that day.
  - Removes everything scheduled for the person after the date (shifts,
    rest days, leave) and the untouched `on_leave` attendance rows that
    leave created. Returns how many schedule rows were removed. Only rows
    dated today or later go: a last working day set in the past does not
    rewrite schedule history. A schedule row an attendance record points at
    also stays.
- `clear_staff_exit(staff)`: same permission. Clears the date and the exit
  record and sets status `active`. Used for both "cancel the planned exit"
  and "Reactivate".
- Nightly job `staff-exit-daily` (00:05 MYT): every active staff member whose
  last working day has passed becomes `resigned`.
- `scheduled_shifts` rejects a row dated after the person's last working
  day.
- Direct writes stay safe (old bundle during the deploy window, SQL editor):
  - only manager tier may change `last_working_date`;
  - status set to `resigned` with no date stamps today's date;
  - status set back to `active` with a date that has passed clears the date,
    so the nightly job does not resign the person again.
- Backfill: staff already resigned get their last clock-in date as the last
  working day, with the note "Date estimated from last clock-in." and no
  reason. Staff with no clock-in stay blank. The owner corrects them by hand.

## Screens

- Staff profile, Employment Status card (managers):
  - Active: "Mark as Resigned" opens a form: Last working day (default
    today), Reason, Note. It warns how many scheduled days after that date
    will be removed.
  - Leaving (future date): shows "Last working day 31 Dec 2026", the reason
    and note, with Change and Cancel.
  - Resigned: shows date, reason, note, with Edit and Reactivate.
  - Header badge: "Leaving 31 Dec" while a future date is set.
- Directory: "Leaving 31 Dec" badge on active staff; resigned rows show
  "Resigned · 30 Nov 2026"; the Resigned filter sorts newest exit first and
  shows the reason to those who may read it.
- Schedule: days after the last working day show "Left" and cannot be
  assigned; they are not counted as "Not set"; a person whose last day is
  before the shown week is hidden; the name column shows "Last day 31 Dec".

## Rollout

SQL first (it is additive and safe under the old bundle), then the frontend.
Dev: apply, verify, browser check. Prod: SQL, backfill and merge wait for the
owner's go-ahead.

## Testing

- SQL verify script on dev covering each rule above with `[TEST]` staff.
- Unit tests for the date helpers and the schedule gap rule.
- Browser check on dev: set a future date, change it, cancel it, set a past
  date, reactivate; schedule cells and directory badges.
