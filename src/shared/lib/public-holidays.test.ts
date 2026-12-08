import { describe, it, expect, vi } from 'vitest'

vi.mock('./supabase', () => ({ supabase: {} }))

const { toPublicHoliday } = await import('./public-holidays')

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
