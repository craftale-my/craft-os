import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { PublicHoliday, Staff } from '../types'

const h = vi.hoisted(() => {
  const state = {
    result: { data: [], error: null } as { data: unknown; error: unknown },
    reject: false,
  }
  const query: Record<string, unknown> = {}
  query.select = () => query
  query.gte = () => query
  query.lte = () => query
  query.order = () => query
  query.then = (ok: (v: unknown) => unknown, fail?: (e: unknown) => unknown) =>
    (state.reject ? Promise.reject(new Error('network down')) : Promise.resolve(state.result)).then(ok, fail)
  return { state, supabase: { from: () => query } }
})

vi.mock('./supabase', () => ({ supabase: h.supabase }))

const { toPublicHoliday, loadPublicHolidays, headerHoliday } = await import('./public-holidays')

beforeEach(() => {
  h.state.result = { data: [], error: null }
  h.state.reject = false
})

describe('toPublicHoliday', () => {
  it('flattens the outlet rows into branch_ids', () => {
    expect(toPublicHoliday({
      id: 'h1', date: '2027-05-01', name: 'Labour Day',
      public_holiday_branches: [{ branch_id: 'b1' }, { branch_id: 'b2' }],
    })).toEqual({ id: 'h1', date: '2027-05-01', name: 'Labour Day', branch_ids: ['b1', 'b2'] })
  })

  it('gives an empty list when no outlets came back', () => {
    expect(toPublicHoliday({ id: 'h1', date: '2027-05-01', name: 'Labour Day', public_holiday_branches: null }).branch_ids)
      .toEqual([])
  })
})

describe('loadPublicHolidays', () => {
  it('returns the mapped holidays on success', async () => {
    h.state.result = {
      data: [{ id: 'h1', date: '2027-05-01', name: 'Labour Day', public_holiday_branches: [{ branch_id: 'b1' }] }],
      error: null,
    }
    expect(await loadPublicHolidays('2027-01-01', '2027-12-31')).toEqual([
      { id: 'h1', date: '2027-05-01', name: 'Labour Day', branch_ids: ['b1'] },
    ])
  })

  it('returns null when the query reports an error', async () => {
    h.state.result = { data: null, error: { message: 'boom' } }
    expect(await loadPublicHolidays('2027-01-01', '2027-12-31')).toBeNull()
  })

  it('returns null when the query rejects', async () => {
    h.state.reject = true
    expect(await loadPublicHolidays('2027-01-01', '2027-12-31')).toBeNull()
  })
})

describe('headerHoliday', () => {
  const labour: PublicHoliday = { id: 'h1', date: '2027-05-01', name: 'Labour Day', branch_ids: ['b1'] }
  const staff = [
    { id: 's1', branch: 'Cheras', branch_id: 'b1' },
    { id: 's2', branch: 'Kepong', branch_id: 'b2' },
  ] as unknown as Staff[]

  it('shows any holiday when all outlets are shown', () => {
    expect(headerHoliday([labour], '2027-05-01', '', staff)).toBe(labour)
  })
  it('shows the holiday when the filtered outlet is listed', () => {
    expect(headerHoliday([labour], '2027-05-01', 'Cheras', staff)).toBe(labour)
  })
  it('shows nothing when the filtered outlet is not listed', () => {
    expect(headerHoliday([labour], '2027-05-01', 'Kepong', staff)).toBeNull()
  })
  it('shows nothing when the filtered outlet has no staff', () => {
    expect(headerHoliday([labour], '2027-05-01', 'Puchong', staff)).toBeNull()
  })
})
