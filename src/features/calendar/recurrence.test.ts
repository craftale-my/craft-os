import { describe, it, expect } from 'vitest'
import { isRuleDate, ruleDates, occurrences } from './recurrence'
import type { CalendarEvent, EventException } from './types'

function ev(over: Partial<CalendarEvent>): CalendarEvent {
  return {
    id: 'e1', kind: 'meeting', title: 'Ops', branch_id: null,
    starts_on: '2027-01-04', ends_on: null, all_day: true, start_time: null, end_time: null,
    location: null, notes: null, repeat_rule: 'none', repeat_until: null,
    created_by: null, created_at: '', updated_at: '', ...over,
  }
}
function ex(over: Partial<EventException>): EventException {
  return { event_id: 'e1', occurrence_date: '2027-01-18', is_cancelled: false, moved_to: null, start_time: null, end_time: null, ...over }
}
const dates = (o: { date: string }[]) => o.map(x => x.date)

describe('ruleDates', () => {
  it('weekly: every 7 days from the start date', () => {
    expect(ruleDates(ev({ repeat_rule: 'weekly' }), '2027-01-01', '2027-01-31'))
      .toEqual(['2027-01-04', '2027-01-11', '2027-01-18', '2027-01-25'])
  })

  it('biweekly: every 14 days, and a range that starts mid-series stays in step', () => {
    const e = ev({ repeat_rule: 'biweekly' })
    expect(ruleDates(e, '2027-01-01', '2027-01-31')).toEqual(['2027-01-04', '2027-01-18'])
    expect(ruleDates(e, '2027-02-01', '2027-02-28')).toEqual(['2027-02-01', '2027-02-15'])
  })

  it('two biweekly meetings one week apart alternate', () => {
    const ops = ruleDates(ev({ repeat_rule: 'biweekly', starts_on: '2027-01-04' }), '2027-01-01', '2027-01-31')
    const pm  = ruleDates(ev({ repeat_rule: 'biweekly', starts_on: '2027-01-11' }), '2027-01-01', '2027-01-31')
    expect([...ops, ...pm].sort()).toEqual(['2027-01-04', '2027-01-11', '2027-01-18', '2027-01-25'])
  })

  it('stops at repeat_until, inclusive', () => {
    expect(ruleDates(ev({ repeat_rule: 'weekly', repeat_until: '2027-01-18' }), '2027-01-01', '2027-02-28'))
      .toEqual(['2027-01-04', '2027-01-11', '2027-01-18'])
  })

  it('never produces a date before the start date', () => {
    expect(ruleDates(ev({ repeat_rule: 'weekly' }), '2026-12-01', '2027-01-05')).toEqual(['2027-01-04'])
  })

  it('monthly: same day of the month; a month without that day is skipped', () => {
    expect(ruleDates(ev({ repeat_rule: 'monthly', starts_on: '2027-01-31' }), '2027-01-01', '2027-05-31'))
      .toEqual(['2027-01-31', '2027-03-31', '2027-05-31'])
  })

  it('none: just the start date', () => {
    expect(ruleDates(ev({}), '2027-01-01', '2027-01-31')).toEqual(['2027-01-04'])
    expect(ruleDates(ev({}), '2027-02-01', '2027-02-28')).toEqual([])
  })
})

describe('isRuleDate', () => {
  it('agrees with ruleDates', () => {
    const e = ev({ repeat_rule: 'biweekly', repeat_until: '2027-03-01' })
    expect(isRuleDate(e, '2027-01-18')).toBe(true)
    expect(isRuleDate(e, '2027-01-11')).toBe(false)
    expect(isRuleDate(e, '2026-12-21')).toBe(false)
    expect(isRuleDate(e, '2027-03-15')).toBe(false)
    expect(isRuleDate(ev({ repeat_rule: 'monthly', starts_on: '2027-01-31' }), '2027-03-31')).toBe(true)
    expect(isRuleDate(ev({ repeat_rule: 'monthly', starts_on: '2027-01-31' }), '2027-03-30')).toBe(false)
  })
})

describe('occurrences', () => {
  it('a one-off multi-day event appears on each of its days, clipped to the range', () => {
    const e = ev({ kind: 'outlet_event', starts_on: '2027-01-30', ends_on: '2027-02-02' })
    const jan = occurrences(e, [], '2027-01-01', '2027-01-31')
    expect(dates(jan)).toEqual(['2027-01-30', '2027-01-31'])
    expect(jan.every(o => o.occurrenceDate === '2027-01-30')).toBe(true)
    expect(dates(occurrences(e, [], '2027-02-01', '2027-02-28'))).toEqual(['2027-02-01', '2027-02-02'])
  })

  it('a cancelled occurrence disappears; the others stay', () => {
    const e = ev({ repeat_rule: 'biweekly' })
    expect(dates(occurrences(e, [ex({ is_cancelled: true })], '2027-01-01', '2027-01-31'))).toEqual(['2027-01-04'])
  })

  it('a moved occurrence shows on its new date with its own times', () => {
    const e = ev({ repeat_rule: 'biweekly', all_day: false, start_time: '10:00:00', end_time: '11:00:00' })
    const out = occurrences(e, [ex({ moved_to: '2027-01-20', start_time: '15:00:00', end_time: '16:00:00' })], '2027-01-01', '2027-01-31')
    expect(out).toEqual([
      { date: '2027-01-04', occurrenceDate: '2027-01-04', startTime: '10:00:00', endTime: '11:00:00', moved: false },
      { date: '2027-01-20', occurrenceDate: '2027-01-18', startTime: '15:00:00', endTime: '16:00:00', moved: true },
    ])
  })

  it('a move without times keeps the series times', () => {
    const e = ev({ repeat_rule: 'biweekly', all_day: false, start_time: '10:00:00', end_time: '11:00:00' })
    const out = occurrences(e, [ex({ moved_to: '2027-01-20' })], '2027-01-01', '2027-01-31')
    expect(out[1]).toMatchObject({ date: '2027-01-20', startTime: '10:00:00', endTime: '11:00:00' })
  })

  it('an occurrence moved out of the range leaves it, one moved in arrives', () => {
    const e = ev({ repeat_rule: 'biweekly' })
    // 18 Jan moved to 3 Feb. February keeps its own rule dates (1 and 15 Feb) and gains the 3rd.
    const moved = [ex({ moved_to: '2027-02-03' })]
    expect(dates(occurrences(e, moved, '2027-01-01', '2027-01-31'))).toEqual(['2027-01-04'])
    expect(dates(occurrences(e, moved, '2027-02-01', '2027-02-28'))).toEqual(['2027-02-01', '2027-02-03', '2027-02-15'])
  })

  it('ignores another event\'s exceptions and exceptions on a date the rule no longer produces', () => {
    const e = ev({ repeat_rule: 'biweekly' })
    const stale = [
      ex({ event_id: 'other', is_cancelled: true }),
      ex({ occurrence_date: '2027-01-11', moved_to: '2027-01-12' }),
    ]
    expect(dates(occurrences(e, stale, '2027-01-01', '2027-01-31'))).toEqual(['2027-01-04', '2027-01-18'])
  })
})
