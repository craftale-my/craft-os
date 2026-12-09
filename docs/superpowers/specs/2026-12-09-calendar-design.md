# Calendar: company meetings, outlet events and dates the system already holds

Date: 2026-12-09
Status: design approved by owner, not yet planned or built
Branch: `feature/calendar` (from `main`)

## Problem

The company runs two fortnightly meetings on alternating weeks, the Operation
Hit Meeting and the Product and Marketing Meeting, and now and then an outlet
holds an event such as a buffet or a crossover. None of this lives in Craft OS.
Staff learn the dates from chat messages.

Craft OS already holds other dates people ask about (public holidays, task and
project due dates, birthdays, joining dates), each on its own page.

## Goals

1. One Calendar page every staff member can open.
2. Managers add meetings and outlet events on it, including repeating ones.
3. The same page shows, read-only, the dates the system already holds.

## Not in this version

- Reminders or any notification.
- Attendee lists and attendance replies.
- Sync with Google Calendar or any outside calendar.
- Meeting minutes.
- Leave and shifts (they stay on Schedule).

## Owner decisions (2026-12-09)

- Every staff member sees the whole calendar. Nothing is hidden per person.
- The calendar also shows public holidays, task and project due dates,
  birthdays and work anniversaries.
- Birthdays show to everyone as day and month only. Year of birth and age are
  never sent to the browser.
- No reminders in this version.
- A repeating meeting is entered once as a rule; a single occurrence can be
  cancelled or moved without touching the others.

## What the calendar shows

| Layer | Source | Editable here |
|---|---|---|
| Meeting | `calendar_events`, kind `meeting` | Yes, with `manage_calendar` |
| Outlet Event | `calendar_events`, kind `outlet_event` | Yes, with `manage_calendar` |
| Public Holiday | `public_holidays` + `public_holiday_branches` | No (Settings → Public Holidays) |
| Task due | `tasks.due_date` | No |
| Project due | `projects.due_date` | No |
| Birthday | `staff_private.date_of_birth` through an RPC | No |
| Work anniversary | `staff.joined_at` | No |

Rules for the read-only layers:

- **Public Holiday.** One item per holiday. When it applies to some outlets
  only, the item names them.
- **Task due / Project due.** Only rows the viewer can already read under the
  existing RLS; the calendar adds no access. Tasks that are done or archived
  and projects that are completed or cancelled are left out. Today that RLS
  lets only a viewer with `view_team` read tasks and projects, so other staff
  see neither layer; the page does not ask for them. An item links to the
  Tasks page or to the project.
- **Birthday.** Active staff only. A 29 February birthday shows on 28 February
  in a year without one.
- **Work anniversary.** Active staff with a `joined_at`, on the same day and
  month each later year, labelled with the number of years. The joining day
  itself (year 0) is not shown.

## Meetings and outlet events

### Fields

| Field | Notes |
|---|---|
| Title | Required |
| Kind | Meeting or Outlet Event |
| Outlet | One outlet, or All outlets. Default All outlets. |
| Date | Required |
| End date | Optional, for an event that runs several days. Not allowed on a repeating event. |
| All day / Start time / End time | All day, or a start time with an optional end time |
| Location | Optional free text |
| Notes | Optional free text |
| Repeat | None, Every week, Every 2 weeks, Every month |
| Repeat until | Optional. Empty means it keeps repeating. |

All dates and times are Malaysian local values. Nothing is converted between
time zones.

### Repeating

- Every week and Every 2 weeks count from the event's date. The two company
  meetings are two events, each Every 2 weeks, starting one week apart.
- Every month repeats on the same day of the month. A month without that day
  (the 31st in a 30-day month) has no occurrence.
- Occurrences are worked out when the page is drawn. No row exists per
  occurrence.

### Changing one occurrence

Opening an occurrence of a repeating event offers:

- **Cancel this one.** The occurrence disappears from the calendar. It can be
  restored from the series' edit dialog.
- **Move this one.** A new date and, if wanted, new times for this occurrence
  only.
- **Edit series.** Changes every occurrence, past ones included. Existing
  cancelled and moved occurrences are kept when their original date is still
  an occurrence of the series, and deleted when it no longer is.
- **Delete series.** Removes the event and its exceptions.

To change a series from a date onward, set Repeat until on the old one and add
a new event. There is no "this and following" option.

## Data model

### `calendar_events`

| Column | Type | Notes |
|---|---|---|
| `id` | uuid PK | |
| `kind` | text | `meeting` or `outlet_event` |
| `title` | text | not blank |
| `branch_id` | uuid null → `branches` | null = all outlets; `on delete set null` |
| `starts_on` | date | first (or only) day |
| `ends_on` | date null | ≥ `starts_on`; must be null when `repeat_rule` ≠ `none` |
| `all_day` | boolean | default true |
| `start_time` | time null | required when `all_day` is false, null when true |
| `end_time` | time null | null when `all_day` is true |
| `location` | text null | |
| `notes` | text null | |
| `repeat_rule` | text | `none`, `weekly`, `biweekly`, `monthly` |
| `repeat_until` | date null | ≥ `starts_on`; null when `repeat_rule` = `none` |
| `created_by` | uuid null → `staff` | `on delete set null` |
| `created_at`, `updated_at` | timestamptz | |

### `calendar_event_exceptions`

| Column | Type | Notes |
|---|---|---|
| `event_id` | uuid → `calendar_events` | `on delete cascade` |
| `occurrence_date` | date | the date the rule produced |
| `is_cancelled` | boolean | default false |
| `moved_to` | date null | |
| `start_time`, `end_time` | time null | replace the series' times when `moved_to` is set |
| `created_by` | uuid null → `staff` | `on delete set null` |
| `created_at` | timestamptz | |

Primary key `(event_id, occurrence_date)`. A row is either cancelled or moved:
`is_cancelled` true requires `moved_to` null, and false requires it set.

### `calendar_staff_dates()` RPC

`security definer`, callable by a live staff member only (active, status
`active`). Returns one row per active staff member: `staff_id`, `name`,
`nickname`, `birth_month`, `birth_day`, `joined_at`. `birth_month` and
`birth_day` are null when no date of birth is on file. The year of birth never
leaves the database, and `staff_private` RLS is not changed.

### Capability `manage_calendar`

- Added to the `Capability` type, the `CAPABILITIES` list and the role matrix,
  so the owner can change who holds it.
- Default: owner, admin, hr, manager.
- SQL helper `has_calendar_cap(p_cap text)`, built the same way as
  `has_handbook_cap`: the role matrix first, the default above when the matrix
  has no entry.

### RLS

- `calendar_events`, `calendar_event_exceptions`: select for any live staff
  member; insert, update and delete only with `manage_calendar`. No anon
  access.

## Screens

### Navigation

A `Calendar` entry at `/calendar`, first in the Work module, with no
capability, so every staff member has it.

### Calendar page

- **Desktop (md and up):** a month grid, weeks starting Monday. A day shows up
  to three items and "+N more"; clicking the day lists them all.
- **Mobile:** the same month as a list grouped by date, days with nothing left
  out.
- Previous / next month and Today.
- A row of filter chips, one per layer, each in the layer's colour. The choice
  is remembered on the device.
- Items show their time (when not all day), title and, for a one-outlet item,
  the outlet name.
- An event that runs several days appears on each of its days.
- **Add event** shows only with `manage_calendar`, as do the edit actions in an
  item's detail dialog.
- A failed write shows an error and leaves the form open with its values, as
  the other modules do.

All UI text is English.

## Code layout

`src/features/calendar/`

| File | Responsibility |
|---|---|
| `types.ts` | Row types and the `CalendarItem` shape every layer is turned into |
| `recurrence.ts` | Pure: event + exceptions + date range → occurrences |
| `layers.ts` | Pure: holidays, tasks, projects, staff dates → `CalendarItem[]` for a range |
| `api.ts` | Supabase reads and writes |
| `useCalendarMonth.ts` | Loads one month's layers, merges and sorts them |
| `Calendar.tsx` | Page: month navigation, filters, grid or list |
| `MonthGrid.tsx`, `AgendaList.tsx` | The two renderings |
| `EventFormModal.tsx` | Add and edit a meeting or outlet event |
| `ItemDetailModal.tsx` | Detail, and the per-occurrence actions |

A layer that fails to load does not blank the page: the others still draw and
a line names the one that failed.

## Testing

- `recurrence.ts`: weekly, biweekly and monthly expansion; `repeat_until`;
  month without the day; cancelled and moved occurrences; a move into and out
  of the visible range; multi-day events across a month boundary.
- `layers.ts`: 29 February birthday, anniversary year count and year 0, done
  tasks left out, holiday with some outlets.
- `nav.ts`: Calendar visible without any capability.
- Page: Add event hidden without `manage_calendar`; a failed write keeps the
  form open.
- SQL verify script: a staff member without `manage_calendar` cannot insert,
  update or delete; anon reads nothing; `calendar_staff_dates()` returns no
  year of birth and refuses an inactive caller; the check constraints reject a
  repeating multi-day event.

## Rollout

1. Migration and verify script on dev.
2. Build, then a browser check on dev: add the two meetings one week apart,
   cancel one occurrence, move one, add a multi-day outlet event, and read the
   page as a staff member without `manage_calendar`.
3. PR to `main`. The prod SQL and the merge wait for the owner.
