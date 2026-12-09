import { describe, expect, it } from 'vitest'
import { AGING_BUCKETS, bucketOf, groupAging } from './aging'
import type { AgingRow } from './types'

const row = (over: Partial<AgingRow>): AgingRow => ({
  partyCode: 'C1', partyName: 'One', docNo: 'I-1', docDate: '2026-10-01', dueDate: '2026-11-01', total: 100, outstanding: 100, ...over,
})

describe('bucketOf', () => {
  it('sorts by days past the due date', () => {
    const today = '2026-12-10'
    expect(bucketOf('2026-12-10', today)).toBe('Not due')
    expect(bucketOf('2026-12-31', today)).toBe('Not due')
    expect(bucketOf('2026-12-09', today)).toBe('1–30')
    expect(bucketOf('2026-11-10', today)).toBe('1–30')
    expect(bucketOf('2026-11-09', today)).toBe('31–60')
    expect(bucketOf('2026-10-11', today)).toBe('31–60')
    expect(bucketOf('2026-10-10', today)).toBe('61–90')
    expect(bucketOf('2026-09-11', today)).toBe('61–90')
    expect(bucketOf('2026-09-10', today)).toBe('Over 90')
  })
  it('treats a missing or odd due date as not due', () => {
    expect(bucketOf('', '2026-12-10')).toBe('Not due')
    expect(bucketOf('soon', '2026-12-10')).toBe('Not due')
  })
  it('reads a timestamp by its date part', () => {
    expect(bucketOf('2026-12-01T00:00:00', '2026-12-10')).toBe('1–30')
  })
})

describe('groupAging', () => {
  it('adds each party\'s outstanding in cents per bucket, with totals and a grand total', () => {
    const g = groupAging([
      row({ docNo: 'I-1', dueDate: '2026-12-20', outstanding: 10.1 }),
      row({ docNo: 'I-2', dueDate: '2026-12-01', outstanding: 0.2 }),
      row({ docNo: 'I-3', dueDate: '2026-12-02', outstanding: 5 }),
      row({ partyCode: 'A0', partyName: 'Zero', docNo: 'I-4', dueDate: '2026-01-01', outstanding: 7 }),
    ], '2026-12-10')
    expect(AGING_BUCKETS).toHaveLength(5)
    expect(g.parties.map(p => p.partyCode)).toEqual(['A0', 'C1'])
    const c1 = g.parties[1]
    expect(c1.buckets).toEqual([1010, 520, 0, 0, 0])
    expect(c1.total).toBe(1530)
    expect(c1.docs.map(d => [d.docNo, d.bucket])).toEqual([['I-2', '1–30'], ['I-3', '1–30'], ['I-1', 'Not due']])
    expect(g.parties[0].buckets).toEqual([0, 0, 0, 0, 700])
    expect(g.totals).toEqual([1010, 520, 0, 0, 700])
    expect(g.total).toBe(2230)
  })
  it('falls back to the document date when there is no due date, and skips rows with nothing owed', () => {
    const g = groupAging([row({ dueDate: '', docDate: '2026-12-10', outstanding: 3 }), row({ docNo: 'I-9', outstanding: 0 })], '2026-12-10')
    expect(g.parties).toHaveLength(1)
    expect(g.total).toBe(300)
  })
  it('is empty for no rows', () => {
    expect(groupAging([], '2026-12-10')).toEqual({ parties: [], totals: [0, 0, 0, 0, 0], total: 0 })
  })
})
