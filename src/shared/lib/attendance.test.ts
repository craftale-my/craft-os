import { describe, it, expect } from 'vitest'
import {
  calcLateness,
  isOvernightShift,
  localDateStr,
  manualClockOutIso,
  prevDateStr,
  resolveAttendanceDate,
  shiftDurationHours,
} from './attendance'

const NIGHT = { start_time: '17:00:00', end_time: '01:00:00' }
const DAY = { start_time: '09:30:00', end_time: '18:00:00' }

// Build ISO strings in LOCAL time so tests are timezone-independent.
const localIso = (dateStr: string, time: string) => new Date(`${dateStr}T${time}`).toISOString()

describe('calcLateness', () => {
  it('is not late when clocking in exactly on time', () => {
    const r = calcLateness(localIso('2026-07-08', '09:30:00'), '2026-07-08', '09:30:00')
    expect(r).toEqual({ isLate: false, lateMinutes: 0 })
  })

  it('is not late when early', () => {
    const r = calcLateness(localIso('2026-07-08', '09:15:00'), '2026-07-08', '09:30:00')
    expect(r).toEqual({ isLate: false, lateMinutes: 0 })
  })

  it('is not late anywhere inside the scheduled start minute', () => {
    const r = calcLateness(localIso('2026-07-08', '09:30:59'), '2026-07-08', '09:30:00')
    expect(r).toEqual({ isLate: false, lateMinutes: 0 })
  })

  it('is late from the very next minute', () => {
    const r = calcLateness(localIso('2026-07-08', '09:31:00'), '2026-07-08', '09:30:00')
    expect(r).toEqual({ isLate: true, lateMinutes: 1 })
  })

  it('applies the same rule to an on-the-hour start (05:00 late from 05:01)', () => {
    expect(calcLateness(localIso('2026-07-08', '05:00:00'), '2026-07-08', '05:00:00'))
      .toEqual({ isLate: false, lateMinutes: 0 })
    expect(calcLateness(localIso('2026-07-08', '05:00:45'), '2026-07-08', '05:00:00'))
      .toEqual({ isLate: false, lateMinutes: 0 })
    expect(calcLateness(localIso('2026-07-08', '05:01:00'), '2026-07-08', '05:00:00'))
      .toEqual({ isLate: true, lateMinutes: 1 })
  })

  it('ignores the seconds on a later clock-in (09:42:59 is 12 minutes, not 13)', () => {
    const r = calcLateness(localIso('2026-07-08', '09:42:59'), '2026-07-08', '09:30:00')
    expect(r).toEqual({ isLate: true, lateMinutes: 12 })
  })

  it('reports 12 minutes when 12 minutes late', () => {
    const r = calcLateness(localIso('2026-07-08', '09:42:00'), '2026-07-08', '09:30:00')
    expect(r).toEqual({ isLate: true, lateMinutes: 12 })
  })

  it('handles HH:MM start times (no seconds part)', () => {
    const r = calcLateness(localIso('2026-07-08', '09:31:00'), '2026-07-08', '09:30')
    expect(r).toEqual({ isLate: true, lateMinutes: 1 })
  })
})

describe('localDateStr', () => {
  it('returns the local calendar date', () => {
    expect(localDateStr(new Date(2026, 6, 8, 12, 0, 0))).toBe('2026-07-08')
  })

  it('stays on the local date just after local midnight (UTC would say yesterday)', () => {
    expect(localDateStr(new Date(2026, 6, 8, 0, 30, 0))).toBe('2026-07-08')
  })

  it('pads single-digit months and days', () => {
    expect(localDateStr(new Date(2026, 0, 5, 9, 0, 0))).toBe('2026-01-05')
  })
})

describe('prevDateStr', () => {
  it('steps back one day', () => {
    expect(prevDateStr('2026-07-31')).toBe('2026-07-30')
  })

  it('crosses a month boundary', () => {
    expect(prevDateStr('2026-08-01')).toBe('2026-07-31')
  })

  it('crosses a year boundary', () => {
    expect(prevDateStr('2026-01-01')).toBe('2025-12-31')
  })
})

describe('isOvernightShift', () => {
  it('flags a shift that ends past midnight', () => {
    expect(isOvernightShift(NIGHT)).toBe(true)
  })

  it('does not flag a same-day shift', () => {
    expect(isOvernightShift(DAY)).toBe(false)
  })

  it('tolerates HH:MM times without seconds', () => {
    expect(isOvernightShift({ start_time: '22:00', end_time: '06:00' })).toBe(true)
    expect(isOvernightShift({ start_time: '09:00', end_time: '17:00' })).toBe(false)
  })
})

describe('shiftDurationHours', () => {
  it('measures a normal day shift, minus its breaks', () => {
    expect(shiftDurationHours({ ...DAY, break1_duration_minutes: 60 })).toBe(7.5)
  })

  // The bug: a plain end-minus-start made 17:00–01:00 come out as -16.75h, so a
  // night worker's upcoming-hours total was a large negative number.
  it('measures an overnight shift as a positive span', () => {
    expect(shiftDurationHours({ ...NIGHT, break1_duration_minutes: 45 })).toBe(7.25)
  })

  it('measures a 10pm–6am shift with no break', () => {
    expect(shiftDurationHours({ start_time: '22:00:00', end_time: '06:00:00' })).toBe(8)
  })

  it('adds both breaks together', () => {
    expect(shiftDurationHours({ ...NIGHT, break1_duration_minutes: 30, break2_duration_minutes: 15 })).toBe(7.25)
  })

  it('treats missing break fields as no break', () => {
    expect(shiftDurationHours(NIGHT)).toBe(8)
    expect(shiftDurationHours({ ...NIGHT, break1_duration_minutes: null })).toBe(8)
  })

  it('never returns a negative span for any overnight pairing', () => {
    for (const [start, end] of [['17:00:00', '01:00:00'], ['23:30:00', '07:30:00'], ['20:00:00', '04:00:00']]) {
      expect(shiftDurationHours({ start_time: start, end_time: end })).toBeGreaterThan(0)
    }
  })
})

describe('resolveAttendanceDate', () => {
  const OPEN = { prevClockIn: localIso('2026-07-31', '17:00:00'), prevClockOut: null }
  const r = (now: Date, prevShift: typeof NIGHT | null, prev: { prevClockIn: string | null; prevClockOut: string | null }) =>
    resolveAttendanceDate({ now, prevShift, ...prev })

  // The bug: a 5pm–1am night shift clocked in on 31 Jul. At 1:05am the wall
  // clock says 1 Aug, but the open session — and so the clock-out — still
  // belongs to 31 Jul.
  it('stays on the previous day while an overnight shift is still open', () => {
    expect(r(new Date(2026, 7, 1, 1, 5, 0), NIGHT, OPEN)).toBe('2026-07-31')
  })

  it('stays on the previous day between midnight and the shift end', () => {
    expect(r(new Date(2026, 7, 1, 0, 30, 0), NIGHT, OPEN)).toBe('2026-07-31')
  })

  it('rolls over once the grace window after the shift end has passed', () => {
    expect(r(new Date(2026, 7, 1, 6, 0, 0), NIGHT, OPEN)).toBe('2026-08-01')
  })

  it('keeps a 7pm–3am shift open until its own grace window (7:00am)', () => {
    const BAR = { start_time: '19:00:00', end_time: '03:00:00' }
    expect(r(new Date(2026, 7, 1, 6, 30, 0), BAR, OPEN)).toBe('2026-07-31')
    expect(r(new Date(2026, 7, 1, 7, 0, 0), BAR, OPEN)).toBe('2026-08-01')
  })

  // Production, Nov 2026: Kepong rosters were entered days late, and some said
  // "Morning" for people who worked 1pm–1am. Every such night the 1am
  // Clock Out was greyed out and a clock-in landed on the new date.
  it('stays on the previous day with NO roster when the session is open', () => {
    expect(r(new Date(2026, 7, 1, 0, 45, 0), null, OPEN)).toBe('2026-07-31')
  })

  it('stays on the previous day when the roster wrongly says a day shift', () => {
    expect(r(new Date(2026, 7, 1, 0, 45, 0), DAY, OPEN)).toBe('2026-07-31')
  })

  it('without an overnight roster, rolls over at 6:00am', () => {
    expect(r(new Date(2026, 7, 1, 5, 59, 0), null, OPEN)).toBe('2026-07-31')
    expect(r(new Date(2026, 7, 1, 6, 0, 0), null, OPEN)).toBe('2026-08-01')
  })

  it('holds the closed night until 6:00am when it was clocked out after midnight', () => {
    // Stops the stray "Clock In" right after a 12:45am clock-out.
    const closed = { prevClockIn: OPEN.prevClockIn, prevClockOut: localIso('2026-08-01', '00:45:00') }
    expect(r(new Date(2026, 7, 1, 0, 46, 0), NIGHT, closed)).toBe('2026-07-31')
    expect(r(new Date(2026, 7, 1, 6, 0, 0), NIGHT, closed)).toBe('2026-08-01')
  })

  it('rolls over as normal when yesterday was clocked out before midnight', () => {
    const closed = { prevClockIn: OPEN.prevClockIn, prevClockOut: localIso('2026-07-31', '23:10:00') }
    expect(r(new Date(2026, 7, 1, 0, 30, 0), NIGHT, closed)).toBe('2026-08-01')
  })

  it('rolls over as normal when yesterday has no attendance row', () => {
    expect(r(new Date(2026, 7, 1, 1, 5, 0), NIGHT, { prevClockIn: null, prevClockOut: null })).toBe('2026-08-01')
  })

  it('is unaffected during the evening half of a night shift', () => {
    expect(r(new Date(2026, 6, 31, 23, 50, 0), NIGHT, { prevClockIn: null, prevClockOut: null })).toBe('2026-07-31')
  })

  it('does not hijack the day when the previous night shift is long over', () => {
    // Same night shift pattern every day: at 5pm on 1 Aug the staff member is
    // starting a NEW shift, even if 31 Jul was never clocked out.
    expect(r(new Date(2026, 7, 1, 17, 0, 0), NIGHT, OPEN)).toBe('2026-08-01')
    expect(r(new Date(2026, 7, 1, 9, 0, 0), null, OPEN)).toBe('2026-08-01')
  })
})

describe('manualClockOutIso', () => {
  it('reads the time as Malaysia time on the attendance day', () => {
    expect(manualClockOutIso('2026-12-09', '18:30', '2026-12-09T01:00:00.000Z')).toBe('2026-12-09T10:30:00.000Z')
  })
  it('rolls a night shift clock-out to the next day', () => {
    // clocked in 5:02pm MYT, left 1:00am
    expect(manualClockOutIso('2026-12-09', '01:00', '2026-12-09T09:02:00.000Z')).toBe('2026-12-09T17:00:00.000Z')
  })
  it('works without a clock-in', () => {
    expect(manualClockOutIso('2026-12-09', '09:00', null)).toBe('2026-12-09T01:00:00.000Z')
  })
  it('rejects anything that is not HH:MM', () => {
    expect(manualClockOutIso('2026-12-09', '25:00', null)).toBeNull()
    expect(manualClockOutIso('2026-12-09', '', null)).toBeNull()
    expect(manualClockOutIso('9 Dec', '10:00', null)).toBeNull()
  })
})
