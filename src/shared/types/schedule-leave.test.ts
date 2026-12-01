import { describe, it, expect } from 'vitest'
import { shouldClearLeaveAttendance, SCHEDULE_LEAVE_OPTIONS, SCHEDULE_LEAVE_LABELS, weekStartOf, otherRestDaysInWeek, restDayLimit, needsSchedule, scheduleGaps } from './index'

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
  it('offers exactly the five schedule-assignable leave types', () => {
    expect(SCHEDULE_LEAVE_OPTIONS.map(o => o.type)).toEqual([
      'medical', 'emergency', 'unpaid', 'maternity', 'public_holiday',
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

describe('restDayLimit / needsSchedule', () => {
  it('defaults to one rest day and on the roster', () => {
    expect(restDayLimit({})).toBe(1)
    expect(needsSchedule({})).toBe(true)
  })

  it('reads the staff settings', () => {
    expect(restDayLimit({ rest_days_per_week: 2 })).toBe(2)
    expect(restDayLimit({ rest_days_per_week: 0 })).toBe(0)
    expect(needsSchedule({ needs_schedule: false })).toBe(false)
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
