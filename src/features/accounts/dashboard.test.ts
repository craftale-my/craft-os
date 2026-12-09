import { describe, expect, it } from 'vitest'
import { asOfTime, toDashboardModel } from './dashboard'

const ANSWER = {
  asOf: '2026-12-10',
  sales: { total: 300.5, days: [{ date: '2026-12-08', total: 0 }, { date: '2026-12-09', total: 100 }, { date: '2026-12-10', total: 200.5 }] },
  receivable: { total: 1000, overdue: 250.25, count: 4 },
  payable: { total: 500, overdue: 0, count: 2, truncated: true },
  quotations: { pending: { count: 3, total: 90 }, won: { count: 1, total: 40.5 }, lost: { count: 0, total: 0 } },
}

describe('toDashboardModel', () => {
  it('converts to cents and scales the bars to the busiest day', () => {
    const m = toDashboardModel(ANSWER)
    expect(m.sales.total).toBe(30050)
    expect(m.sales.bars.map(b => b.cents)).toEqual([0, 10000, 20050])
    expect(m.sales.bars.map(b => b.pct)).toEqual([0, 50, 100].map((p, i) => (i === 1 ? Math.round(10000 / 20050 * 1000) / 10 : p)))
    expect(m.receivable).toEqual({ total: 100000, overdue: 25025, count: 4, truncated: false })
    expect(m.payable).toEqual({ total: 50000, overdue: 0, count: 2, truncated: true })
    expect(m.quotations.won).toEqual({ count: 1, total: 4050 })
  })

  it('keeps a non-zero day visible and copes with no sales at all', () => {
    const small = toDashboardModel({ ...ANSWER, sales: { total: 1000.01, days: [{ date: 'a', total: 0.01 }, { date: 'b', total: 1000 }] } })
    expect(small.sales.bars[0].pct).toBeGreaterThanOrEqual(2)
    const none = toDashboardModel({ ...ANSWER, sales: { total: 0, days: [{ date: 'a', total: 0 }] } })
    expect(none.sales.bars[0].pct).toBe(0)
  })

  it('reads the truncated flag of sales and quotations, missing as false', () => {
    const m = toDashboardModel(ANSWER)
    expect(m.salesTruncated).toBe(false)
    expect(m.quotationsTruncated).toBe(false)
    const t = toDashboardModel({ ...ANSWER, sales: { ...ANSWER.sales, truncated: true }, quotations: { ...ANSWER.quotations, truncated: true } })
    expect(t.salesTruncated).toBe(true)
    expect(t.quotationsTruncated).toBe(true)
  })

  it('is tolerant of a thin answer', () => {
    const m = toDashboardModel({} as never)
    expect(m.sales).toEqual({ total: 0, bars: [] })
    expect(m.quotations.pending).toEqual({ count: 0, total: 0 })
  })
})

describe('asOfTime', () => {
  it('gives local HH:mm for a timestamp and nothing for a bare date or rubbish', () => {
    expect(asOfTime(new Date(2026, 11, 10, 9, 5).toISOString())).toBe('09:05')
    expect(asOfTime(new Date(2026, 11, 10, 23, 59).toISOString())).toBe('23:59')
    expect(asOfTime('2026-12-10')).toBe('')
    expect(asOfTime('')).toBe('')
    expect(asOfTime('2026-12-10Tnope')).toBe('')
  })
})
