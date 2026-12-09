import { describe, it, expect } from 'vitest'
import { addDays, daysBetween, daysInMonth, monthRange, gridRange, eachDay, todayMY, fmtTime } from './dates'

describe('dates', () => {
  it('adds days across month and year ends', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01')
    expect(addDays('2027-03-01', -1)).toBe('2027-02-28')
    expect(daysBetween('2027-01-04', '2027-01-18')).toBe(14)
  })

  it('knows month lengths, leap years included', () => {
    expect(daysInMonth(2027, 2)).toBe(28)
    expect(daysInMonth(2028, 2)).toBe(29)
    expect(monthRange(2027, 4)).toEqual({ from: '2027-04-01', to: '2027-04-30' })
  })

  it('gridRange covers whole Monday-to-Sunday weeks', () => {
    // January 2027: the 1st is a Friday, the 31st a Sunday.
    expect(gridRange(2027, 1)).toEqual({ from: '2026-12-28', to: '2027-01-31' })
    // February 2027: the 1st is a Monday, the 28th a Sunday — no padding.
    expect(gridRange(2027, 2)).toEqual({ from: '2027-02-01', to: '2027-02-28' })
  })

  it('eachDay lists both ends', () => {
    expect(eachDay('2027-01-30', '2027-02-01')).toEqual(['2027-01-30', '2027-01-31', '2027-02-01'])
  })

  it('todayMY is the Malaysian date, not the UTC one', () => {
    expect(todayMY(new Date('2027-01-14T17:30:00Z'))).toBe('2027-01-15')
    expect(todayMY(new Date('2027-01-14T15:30:00Z'))).toBe('2027-01-14')
  })

  it('formats times as 12-hour', () => {
    expect(fmtTime('00:05:00')).toBe('12:05 AM')
    expect(fmtTime('14:30')).toBe('2:30 PM')
    expect(fmtTime('12:00')).toBe('12:00 PM')
  })
})
