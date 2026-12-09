import { describe, it, expect } from 'vitest'
import { blankInput, inputFromEvent, validateInput, toPayload } from './eventForm'
import type { CalendarEvent } from './types'

const base = () => ({ ...blankInput('2027-01-04'), title: 'Operation Hit Meeting' })

describe('validateInput', () => {
  it('accepts a plain all-day event', () => {
    expect(validateInput(base())).toBeNull()
  })
  it('needs a title and a date', () => {
    expect(validateInput({ ...base(), title: '   ' })).toBe('Title is required.')
    expect(validateInput({ ...base(), date: '' })).toBe('Date is required.')
  })
  it('end date cannot be before the date', () => {
    expect(validateInput({ ...base(), endDate: '2027-01-03' })).toBe('End date cannot be before the date.')
  })
  it('a timed event needs a start time, and an end after it', () => {
    expect(validateInput({ ...base(), allDay: false })).toBe('Start time is required.')
    expect(validateInput({ ...base(), allDay: false, startTime: '10:00', endTime: '10:00' })).toBe('End time must be after the start time.')
    expect(validateInput({ ...base(), allDay: false, startTime: '10:00', endTime: '11:00' })).toBeNull()
  })
  it('repeat until cannot be before the date', () => {
    expect(validateInput({ ...base(), repeat: 'weekly', repeatUntil: '2027-01-01' })).toBe('Repeat until cannot be before the date.')
  })
})

describe('toPayload', () => {
  it('trims text, turns blanks into null and "" outlet into all outlets', () => {
    expect(toPayload({ ...base(), title: '  Ops  ', location: ' ', notes: ' bring laptops ' })).toEqual({
      kind: 'meeting', title: 'Ops', branch_id: null,
      starts_on: '2027-01-04', ends_on: null,
      all_day: true, start_time: null, end_time: null,
      location: null, notes: 'bring laptops',
      repeat_rule: 'none', repeat_until: null,
    })
  })
  it('drops times on an all-day event and the end date on a repeating one', () => {
    const p = toPayload({ ...base(), allDay: true, startTime: '10:00', endTime: '11:00', endDate: '2027-01-06', repeat: 'biweekly', repeatUntil: '2027-06-30' })
    expect(p).toMatchObject({ start_time: null, end_time: null, ends_on: null, repeat_rule: 'biweekly', repeat_until: '2027-06-30' })
  })
  it('drops repeat until on a one-off, and an end date equal to the date', () => {
    const p = toPayload({ ...base(), repeatUntil: '2027-06-30', endDate: '2027-01-04', branchId: 'b2', allDay: false, startTime: '10:00', endTime: '' })
    expect(p).toMatchObject({ repeat_until: null, ends_on: null, branch_id: 'b2', all_day: false, start_time: '10:00', end_time: null })
  })
})

describe('inputFromEvent', () => {
  it('round-trips an event through the form', () => {
    const ev: CalendarEvent = {
      id: 'e1', kind: 'outlet_event', title: 'Buffet', branch_id: 'b2',
      starts_on: '2027-01-09', ends_on: '2027-01-10', all_day: false, start_time: '18:00:00', end_time: '22:00:00',
      location: 'Kepong', notes: null, repeat_rule: 'none', repeat_until: null,
      created_by: 's1', created_at: 'x', updated_at: 'y',
    }
    expect(toPayload(inputFromEvent(ev))).toEqual({
      kind: 'outlet_event', title: 'Buffet', branch_id: 'b2',
      starts_on: '2027-01-09', ends_on: '2027-01-10', all_day: false, start_time: '18:00', end_time: '22:00',
      location: 'Kepong', notes: null, repeat_rule: 'none', repeat_until: null,
    })
  })
})
