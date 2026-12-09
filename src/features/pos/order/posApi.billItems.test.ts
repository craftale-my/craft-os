import { beforeEach, describe, expect, it, vi } from 'vitest'

// fetchBillItems on a database with and without the loyalty migration (loyalty spec §9 "Front end before SQL")
const h = vi.hoisted(() => ({
  replies: [] as { data: unknown; error: { message: string; code?: string } | null }[],
  selects: [] as string[],
}))
vi.mock('../../../shared/lib/supabase', () => ({
  supabase: {
    from: () => ({
      select: (cols: string) => {
        h.selects.push(cols)
        return { eq: () => Promise.resolve(h.replies.shift() ?? { data: [], error: null }) }
      },
    }),
  },
}))

import { fetchBillItems } from './posApi'

const row = (id: string, over: Record<string, unknown> = {}) => ({ id, name_snapshot: id, orders: { placed_at: '2026-12-09T02:00:00Z' }, ...over })
// the error PostgREST returns for a select of a column the table does not have (read on the real API)
const undefinedColumn = { code: '42703', message: 'column order_items.reward_redemption_id does not exist' }

describe('fetchBillItems', () => {
  beforeEach(() => { h.replies = []; h.selects = [] })

  it('reads reward_redemption_id with the items', async () => {
    h.replies.push({ data: [row('a', { reward_redemption_id: 'x' })], error: null })
    const rows = await fetchBillItems('b1')
    expect(h.selects).toHaveLength(1)
    expect(h.selects[0]).toContain('reward_redemption_id')
    expect(rows[0].reward_redemption_id).toBe('x')
  })
  it('a database without the column: read once more without it, every line holding no reward', async () => {
    h.replies.push({ data: null, error: undefinedColumn }, { data: [row('a')], error: null })
    const rows = await fetchBillItems('b1')
    expect(h.selects).toHaveLength(2)
    expect(h.selects[1]).not.toContain('reward_redemption_id')
    expect(h.selects[1]).toContain('discount_reason')
    expect(rows).toEqual([{ ...row('a'), reward_redemption_id: null }])
  })
  it('the second read failing too throws its words', async () => {
    h.replies.push({ data: null, error: undefinedColumn }, { data: null, error: { message: 'permission denied', code: '42501' } })
    await expect(fetchBillItems('b1')).rejects.toThrow('permission denied')
  })
  it('any other error throws as before, with no second read', async () => {
    h.replies.push({ data: null, error: { message: 'TypeError: Load failed' } })
    await expect(fetchBillItems('b1')).rejects.toThrow('TypeError: Load failed')
    h.replies.push({ data: null, error: { message: 'column order_items.reward_redemption_id does not exist', code: 'XX000' } })
    await expect(fetchBillItems('b1')).rejects.toThrow('does not exist')
    expect(h.selects).toHaveLength(2)
  })
})
