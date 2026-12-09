/** Device-local calendar date as YYYY-MM-DD. new Date().toISOString() would
 *  give the UTC date, which is YESTERDAY between 00:00 and 07:59 in Malaysia
 *  (UTC+8) — wrong for attendance-day and lateness math. */
export function localDateStr(d: Date = new Date()): string {
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

/** The calendar day before `dateStr`, as YYYY-MM-DD. */
export function prevDateStr(dateStr: string): string {
  const d = new Date(`${dateStr}T00:00:00`)
  d.setDate(d.getDate() - 1)
  return localDateStr(d)
}

/** Just the start/end of a shift_types row — all this module needs of one. */
export interface ShiftWindow {
  start_time: string
  end_time: string
}

function toMinutes(t: string): number {
  const [h, m] = t.split(':')
  return Number(h) * 60 + Number(m)
}

/** A shift whose end is at or before its start runs past midnight (17:00–01:00).
 *  Same rule the auto-absent SQL uses, so both layers agree on what a night
 *  shift is. */
export function isOvernightShift(shift: ShiftWindow): boolean {
  return toMinutes(shift.end_time) <= toMinutes(shift.start_time)
}

/** Paid hours in one shift: its span minus its breaks.
 *
 *  An overnight shift ends on the FOLLOWING day, so a plain end-minus-start
 *  goes negative — 17:00–01:00 measured as -16h, which then summed into a
 *  night worker's upcoming-hours total as a large negative number. */
export function shiftDurationHours(
  shift: ShiftWindow & {
    break1_duration_minutes?: number | null
    break2_duration_minutes?: number | null
  },
): number {
  const span =
    toMinutes(shift.end_time) - toMinutes(shift.start_time) +
    (isOvernightShift(shift) ? 24 * 60 : 0)
  const breaks = (shift.break1_duration_minutes ?? 0) + (shift.break2_duration_minutes ?? 0)
  return (span - breaks) / 60
}

/** How long past an overnight shift's scheduled end the previous day stays the
 *  active attendance day. Generous enough for a late clock-out, short enough
 *  that a forgotten one never swallows the following day. */
export const OVERNIGHT_CLOCK_OUT_GRACE_MINUTES = 240

/** Until this local time the previous day can stay active even with no
 *  overnight shift on the roster. No shift in the café starts before 07:00,
 *  so anything between midnight and 06:00 belongs to the night before. */
export const NIGHT_CUTOFF_TIME = '06:00:00'

/** Which attendance day the staff member is currently in.
 *
 *  Normally today. But a night shift is stored under the date it STARTS (the
 *  same convention as scheduled_shifts and mark_absent_for_missed_shifts), so
 *  between midnight and the shift end the active day is still YESTERDAY —
 *  otherwise the 1:00am clock-out would look for a record that only exists
 *  under yesterday's date, and the UI would demand a fresh clock-in.
 *
 *  This used to need an overnight shift on yesterday's ROSTER. In practice the
 *  roster is often missing (filled in days later) or says a day shift while the
 *  person worked a night one, and every such night ended with "Clock Out"
 *  greyed out at 1am and a stray clock-in written under the new date. So the
 *  attendance row itself is now enough: yesterday stays active until the
 *  cutoff (06:00, or an overnight shift's end + grace if later) when
 *    - yesterday's row is still open (clocked in, not out), or
 *    - yesterday's row was clocked out after midnight — the shift just ended,
 *      so the card shows it as done instead of offering a new Clock In (which
 *      staff tapped, and then had to "clock out" on arrival the next day). */
export function resolveAttendanceDate({
  now = new Date(),
  prevShift,
  prevClockIn,
  prevClockOut,
}: {
  now?: Date
  /** Yesterday's scheduled shift, if the staff member had one. */
  prevShift: ShiftWindow | null
  /** Yesterday's attendance row clock_in / clock_out (ISO), if any. */
  prevClockIn: string | null | undefined
  prevClockOut: string | null | undefined
}): string {
  const today = localDateStr(now)
  if (!prevClockIn) return today

  const midnight = new Date(`${today}T00:00:00`).getTime()
  const closedAfterMidnight = !!prevClockOut && new Date(prevClockOut).getTime() >= midnight
  if (prevClockOut && !closedAfterMidnight) return today

  let deadline = new Date(`${today}T${NIGHT_CUTOFF_TIME}`).getTime()
  if (prevShift && isOvernightShift(prevShift)) {
    // Yesterday's overnight shift ends TODAY at end_time.
    const shiftDeadline =
      new Date(`${today}T${prevShift.end_time}`).getTime() + OVERNIGHT_CLOCK_OUT_GRACE_MINUTES * 60000
    deadline = Math.max(deadline, shiftDeadline)
  }
  return now.getTime() < deadline ? prevDateStr(today) : today
}

/** Lateness vs the scheduled shift start, counted in whole minutes.
 *  Baseline is device-local `${dateStr}T${startTime}`, matching how the app
 *  builds todayStr()/times everywhere.
 *
 *  The scheduled minute itself is still on time: a 09:30 shift is late from
 *  09:31, a 05:00 shift from 05:01. Both sides are floored to the minute, so
 *  the seconds on the clock-in never turn a punctual arrival into `late`, and
 *  a `late` status never shows "0 minutes". */
export function calcLateness(
  clockInIso: string,
  dateStr: string,
  startTime: string,
): { isLate: boolean; lateMinutes: number } {
  const startMin = Math.floor(new Date(`${dateStr}T${startTime}`).getTime() / 60000)
  const clockInMin = Math.floor(new Date(clockInIso).getTime() / 60000)
  const lateMinutes = clockInMin - startMin
  if (lateMinutes <= 0) return { isLate: false, lateMinutes: 0 }
  return { isLate: true, lateMinutes }
}

/** The instant a supervisor means when they enter a clock-out time by hand for
 *  the attendance day `rowDate` (YYYY-MM-DD, Malaysia time, no DST). A time at
 *  or before the clock-in belongs to the next day — a night shift's 1:00am
 *  clock-out is filed under the day the shift started. Returns null for
 *  anything that is not HH:MM. */
export function manualClockOutIso(rowDate: string, hhmm: string, clockInIso: string | null): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(rowDate) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(hhmm)) return null
  let out = new Date(`${rowDate}T${hhmm}:00+08:00`)
  if (clockInIso && out.getTime() <= new Date(clockInIso).getTime()) {
    out = new Date(out.getTime() + 86400000)
  }
  return out.toISOString()
}
