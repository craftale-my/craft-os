import { describe, it, expect } from 'vitest'
import { eventItems, holidayItems, taskItems, projectItems, staffDateItems, sortItems, timeLabel } from './layers'
import type { CalendarEvent, CalendarItem, StaffDate } from './types'

const BRANCHES = [
  { id: 'b1', name: 'Cheras', is_active: true },
  { id: 'b2', name: 'Kepong', is_active: true },
  { id: 'b3', name: 'Old outlet', is_active: false },
]

function ev(over: Partial<CalendarEvent>): CalendarEvent {
  return {
    id: 'e1', kind: 'meeting', title: 'Operation Hit Meeting', branch_id: null,
    starts_on: '2027-01-04', ends_on: null, all_day: false, start_time: '10:00:00', end_time: '11:00:00',
    location: null, notes: null, repeat_rule: 'biweekly', repeat_until: null,
    created_by: null, created_at: '', updated_at: '', ...over,
  }
}
function person(over: Partial<StaffDate>): StaffDate {
  return { staff_id: 's1', name: 'Aina Binti Ali', nickname: 'Aina', birth_month: null, birth_day: null, joined_at: null, ...over }
}

describe('eventItems', () => {
  it('one item per occurrence, carrying the event and its rule date', () => {
    const items = eventItems([ev({})], [], BRANCHES, '2027-01-01', '2027-01-31')
    expect(items.map(i => i.date)).toEqual(['2027-01-04', '2027-01-18'])
    expect(items[0]).toMatchObject({
      layer: 'meeting', title: 'Operation Hit Meeting', time: '10:00', endTime: '11:00',
      detail: null, occurrenceDate: '2027-01-04', moved: false,
    })
    expect(items[0].event?.id).toBe('e1')
    expect(new Set(items.map(i => i.key)).size).toBe(2)
  })

  it('keys stay unique when a moved occurrence lands on the day of another one', () => {
    const exception = { event_id: 'e1', occurrence_date: '2027-01-18', is_cancelled: false, moved_to: '2027-01-04', start_time: null, end_time: null }
    const items = eventItems([ev({})], [exception], BRANCHES, '2027-01-01', '2027-01-31')
    expect(items.map(i => i.date)).toEqual(['2027-01-04', '2027-01-04'])
    expect(items.map(i => i.key).sort()).toEqual(['meeting:e1:2027-01-04:2027-01-04', 'meeting:e1:2027-01-18:2027-01-04'])
  })

  it('names the outlet of a one-outlet event; an all-day event has no time', () => {
    const buffet = ev({ id: 'e2', kind: 'outlet_event', title: 'Buffet', branch_id: 'b2', repeat_rule: 'none', all_day: true, start_time: null, end_time: null })
    const [item] = eventItems([buffet], [], BRANCHES, '2027-01-01', '2027-01-31')
    expect(item).toMatchObject({ layer: 'outlet_event', detail: 'Kepong', time: null, endTime: null })
  })
})

describe('holidayItems', () => {
  it('names the outlets only when the holiday skips an active one', () => {
    const items = holidayItems([
      { id: 'h1', date: '2027-05-01', name: 'Labour Day', branch_ids: ['b1', 'b2'] },
      { id: 'h2', date: '2027-02-01', name: 'Federal Territory Day', branch_ids: ['b1'] },
    ], BRANCHES)
    expect(items).toMatchObject([
      { layer: 'public_holiday', date: '2027-05-01', title: 'Labour Day', detail: null },
      { layer: 'public_holiday', date: '2027-02-01', title: 'Federal Territory Day', detail: 'Cheras' },
    ])
  })
})

describe('taskItems / projectItems', () => {
  it('link to the Tasks page and to the project', () => {
    expect(taskItems([{ id: 't1', title: 'Order cups', due_date: '2027-01-08' }])).toMatchObject([
      { layer: 'task_due', date: '2027-01-08', title: 'Order cups', link: '/team/tasks' },
    ])
    expect(projectItems([{ id: 'p1', name: 'Kepong opening', due_date: '2027-01-09' }])).toMatchObject([
      { layer: 'project_due', date: '2027-01-09', title: 'Kepong opening', link: '/team/projects/p1' },
    ])
  })
})

describe('staffDateItems', () => {
  it('a birthday shows every year by nickname, with no age anywhere', () => {
    const items = staffDateItems([person({ birth_month: 1, birth_day: 15 })], '2026-12-28', '2027-01-31')
    expect(items).toHaveLength(1)
    expect(items[0]).toMatchObject({ layer: 'birthday', date: '2027-01-15', title: "Aina's birthday", detail: null })
  })

  it('a 29 February birthday shows on 28 February in a year without one', () => {
    const p = [person({ birth_month: 2, birth_day: 29 })]
    expect(staffDateItems(p, '2027-02-01', '2027-02-28').map(i => i.date)).toEqual(['2027-02-28'])
    expect(staffDateItems(p, '2028-02-01', '2028-02-29').map(i => i.date)).toEqual(['2028-02-29'])
  })

  it('an anniversary counts the years and skips the joining day itself', () => {
    const p = [person({ joined_at: '2025-01-20' })]
    expect(staffDateItems(p, '2025-01-01', '2025-01-31')).toEqual([])
    expect(staffDateItems(p, '2026-01-01', '2026-01-31')).toMatchObject([
      { layer: 'anniversary', date: '2026-01-20', title: 'Aina', detail: '1 year at Craft' },
    ])
    expect(staffDateItems(p, '2027-01-01', '2027-01-31')[0].detail).toBe('2 years at Craft')
  })

  it('falls back to the full name without a nickname, and covers a range that crosses a year end', () => {
    const p = [person({ nickname: null, birth_month: 1, birth_day: 2 })]
    const items = staffDateItems(p, '2026-12-28', '2027-01-31')
    expect(items.map(i => [i.date, i.title])).toEqual([['2027-01-02', "Aina Binti Ali's birthday"]])
  })
})

describe('sortItems / timeLabel', () => {
  const item = (over: Partial<CalendarItem>): CalendarItem =>
    ({ key: 'k', layer: 'meeting', date: '2027-01-04', title: 'x', time: null, endTime: null, detail: null, link: null, ...over })

  it('orders by date, then all-day first, then time, then title', () => {
    const sorted = sortItems([
      item({ key: 'a', title: 'B timed', time: '14:00' }),
      item({ key: 'b', title: 'A timed', time: '09:00' }),
      item({ key: 'c', title: 'Z all day' }),
      item({ key: 'd', date: '2027-01-03', title: 'earlier day', time: '23:00' }),
      item({ key: 'e', title: 'A all day' }),
    ])
    expect(sorted.map(i => i.key)).toEqual(['d', 'e', 'c', 'b', 'a'])
  })

  it('labels the time', () => {
    expect(timeLabel(item({}))).toBe('All day')
    expect(timeLabel(item({ time: '10:00' }))).toBe('10:00 AM')
    expect(timeLabel(item({ time: '10:00', endTime: '11:30' }))).toBe('10:00 AM – 11:30 AM')
  })
})
