import { describe, it, expect } from 'vitest'
import { exitReasonLabel, fmtExitDate, isLeaving, isAfterLastDay, byLastWorkingDateDesc } from './staffExit'
import { scheduleGaps } from '../types'

describe('fmtExitDate', () => {
  it('formats without a timezone shift', () => {
    expect(fmtExitDate('2026-12-31')).toBe('31 Dec 2026')
    expect(fmtExitDate('2027-01-01', true)).toBe('1 Jan')
  })
})

describe('exitReasonLabel', () => {
  it('labels known reasons and is blank otherwise', () => {
    expect(exitReasonLabel('contract_ended')).toBe('Contract ended')
    expect(exitReasonLabel(null)).toBe('')
    expect(exitReasonLabel('bored')).toBe('')
  })
})

describe('isLeaving', () => {
  const today = '2026-12-09'
  it('is true while the last working day is today or ahead', () => {
    expect(isLeaving({ status: 'active', last_working_date: '2026-12-31' }, today)).toBe(true)
    expect(isLeaving({ status: 'active', last_working_date: today }, today)).toBe(true)
  })
  it('is false with no date, a past date, or once resigned', () => {
    expect(isLeaving({ status: 'active', last_working_date: null }, today)).toBe(false)
    expect(isLeaving({ status: 'active' }, today)).toBe(false)
    expect(isLeaving({ status: 'active', last_working_date: '2026-12-08' }, today)).toBe(false)
    expect(isLeaving({ status: 'resigned', last_working_date: '2026-12-31' }, today)).toBe(false)
  })
})

describe('isAfterLastDay', () => {
  it('allows the last day itself and refuses the day after', () => {
    const s = { last_working_date: '2026-12-31' }
    expect(isAfterLastDay(s, '2026-12-31')).toBe(false)
    expect(isAfterLastDay(s, '2027-01-01')).toBe(true)
    expect(isAfterLastDay({ last_working_date: null }, '2027-01-01')).toBe(false)
  })
})

describe('byLastWorkingDateDesc', () => {
  it('puts the newest exit first and undated rows last', () => {
    const rows = [{ last_working_date: '2026-10-01' }, { last_working_date: null }, { last_working_date: '2026-11-30' }]
    expect(rows.sort(byLastWorkingDateDesc).map(r => r.last_working_date)).toEqual(['2026-11-30', '2026-10-01', null])
  })
})

describe('scheduleGaps with a last working day', () => {
  it('does not count days after the last working day as gaps', () => {
    const gaps = scheduleGaps(
      [{ id: 'a', last_working_date: '2026-12-10' }, { id: 'b' }],
      { a: { '2026-12-09': {} } },
      ['2026-12-09', '2026-12-10', '2026-12-11'],
    )
    expect(gaps).toEqual([
      { staffId: 'a', date: '2026-12-10' },
      { staffId: 'b', date: '2026-12-09' },
      { staffId: 'b', date: '2026-12-10' },
      { staffId: 'b', date: '2026-12-11' },
    ])
  })
})
