import { describe, it, expect } from 'vitest'
import { shouldClearLeaveAttendance, SCHEDULE_LEAVE_OPTIONS, SCHEDULE_LEAVE_LABELS, weekStartOf, otherRestDaysInWeek, needsSchedule, scheduleGaps, restDayStatus, phDayLabel, PH_OFF_LABEL, holidayFor, holidayOn, leaveAttendanceStatus, isAutoPhCredit } from './index'

describe('shouldClearLeaveAttendance', () => {
  it('returns false when there is no attendance row', () => {
    expect(shouldClearLeaveAttendance(null)).toBe(false)
    expect(shouldClearLeaveAttendance(undefined)).toBe(false)
  })

  it('returns true for a pristine on_leave row with no clock data', () => {
    expect(shouldClearLeaveAttendance({ status: 'on_leave', clock_in: null })).toBe(true)
  })

  it('returns false when the row has clock-in data', () => {
    expect(shouldClearLeaveAttendance({ status: 'on_leave', clock_in: '2026-07-07T01:00:00Z' })).toBe(false)
  })

  it('returns false for non-leave statuses', () => {
    expect(shouldClearLeaveAttendance({ status: 'present', clock_in: null })).toBe(false)
  })
})

describe('SCHEDULE_LEAVE_OPTIONS', () => {
  it('offers exactly the six schedule-assignable leave types', () => {
    expect(SCHEDULE_LEAVE_OPTIONS.map(o => o.type)).toEqual([
      'annual', 'medical', 'emergency', 'unpaid', 'maternity', 'public_holiday',
    ])
  })

  it('labels public_holiday as a replacement day', () => {
    expect(SCHEDULE_LEAVE_OPTIONS.find(o => o.type === 'public_holiday')?.label)
      .toBe('Public Holiday Replacement')
  })
})

describe('weekStartOf', () => {
  it('returns the Monday of a Mon–Sun week', () => {
    expect(weekStartOf('2026-10-19')).toBe('2026-10-19') // Monday
    expect(weekStartOf('2026-10-21')).toBe('2026-10-19') // Wednesday
    expect(weekStartOf('2026-10-25')).toBe('2026-10-19') // Sunday belongs to the week before
    expect(weekStartOf('2026-10-26')).toBe('2026-10-26')
  })

  it('crosses month boundaries', () => {
    expect(weekStartOf('2026-11-01')).toBe('2026-10-26')
  })
})

describe('otherRestDaysInWeek', () => {
  const rest = (date: string) => ({ date, leave_type: 'rest_day' as const })

  it('is empty when the week has no rest day', () => {
    expect(otherRestDaysInWeek([{ date: '2026-10-20', leave_type: 'medical' }], '2026-10-21')).toEqual([])
  })

  it('lists every other rest day in the same week, sorted', () => {
    expect(otherRestDaysInWeek([rest('2026-10-23'), rest('2026-10-20')], '2026-10-25'))
      .toEqual(['2026-10-20', '2026-10-23'])
  })

  it('ignores the day being edited', () => {
    expect(otherRestDaysInWeek([rest('2026-10-21')], '2026-10-21')).toEqual([])
  })

  it('ignores rest days in other weeks', () => {
    expect(otherRestDaysInWeek([rest('2026-10-18'), rest('2026-10-26')], '2026-10-21')).toEqual([])
  })

  it('labels the rest day', () => {
    expect(SCHEDULE_LEAVE_LABELS.rest_day).toBe('Rest Day')
  })
})

describe('needsSchedule', () => {
  it('defaults to on the roster', () => {
    expect(needsSchedule({})).toBe(true)
    expect(needsSchedule({ needs_schedule: false })).toBe(false)
  })
})

describe('restDayStatus', () => {
  const W = '2026-12-07'
  const rest = (date: string) => ({ staff_id: 'a', date, leave_type: 'rest_day' as const })
  const move = (from_week: string, status: 'pending' | 'approved' | 'rejected' | 'cancelled') =>
    ({ staff_id: 'a', from_week, status })

  it('flags a week with no rest day', () => {
    const r = restDayStatus('a', W, [], [])
    expect(r).toMatchObject({ used: 0, allowed: 1, missing: true, movedIn: false, owed: false })
  })

  it('is fine with one rest day', () => {
    expect(restDayStatus('a', W, [rest('2026-12-09')], [])).toMatchObject({ used: 1, missing: false })
  })

  it('a pending move does not excuse the week', () => {
    const r = restDayStatus('a', W, [], [move(W, 'pending')])
    expect(r.missing).toBe(true)
    expect(r.moveOut?.status).toBe('pending')
  })

  it('an approved move excuses the week', () => {
    expect(restDayStatus('a', W, [], [move(W, 'approved')]).missing).toBe(false)
  })

  it('next week gets two and is owed one until both are scheduled', () => {
    const moves = [move('2026-11-30', 'approved')]
    expect(restDayStatus('a', W, [rest('2026-12-08')], moves)).toMatchObject({ allowed: 2, movedIn: true, owed: true })
    expect(restDayStatus('a', W, [rest('2026-12-08'), rest('2026-12-10')], moves)).toMatchObject({ owed: false })
  })

  it('the move stops counting once last week has a rest day again', () => {
    const r = restDayStatus('a', W, [rest('2026-12-01')], [move('2026-11-30', 'approved')])
    expect(r).toMatchObject({ allowed: 1, movedIn: false })
  })

  it('ignores rejected moves and other staff', () => {
    expect(restDayStatus('a', W, [], [move('2026-11-30', 'rejected')]).allowed).toBe(1)
    expect(restDayStatus('b', W, [], [move('2026-11-30', 'approved')]).allowed).toBe(1)
  })
})

describe('scheduleGaps', () => {
  const dates = ['2026-11-30', '2026-12-01']

  it('counts empty days of rostered staff only', () => {
    const map = { a: { '2026-11-30': {} } }
    expect(scheduleGaps([{ id: 'a' }, { id: 'b', needs_schedule: false }], map, dates))
      .toEqual([{ staffId: 'a', date: '2026-12-01' }])
  })

  it('is empty when every day holds something', () => {
    const map = { a: { '2026-11-30': {}, '2026-12-01': {} } }
    expect(scheduleGaps([{ id: 'a' }], map, dates)).toEqual([])
  })
})

describe('phDayLabel', () => {
  it('names the holiday from the credit reason', () => {
    expect(phDayLabel({ reason: 'Deepavali 20 Oct', granted_at: '2026-10-21T02:00:00Z' })).toBe('PH · Deepavali 20 Oct')
  })

  it('falls back to the grant date when the credit has no reason', () => {
    expect(phDayLabel({ reason: null, granted_at: '2026-10-21T02:00:00Z' })).toBe('PH · credit granted 21 Oct')
  })

  it('marks days saved before credits were linked', () => {
    expect(phDayLabel(null)).toBe('PH Replacement · no credit linked')
  })
})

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
