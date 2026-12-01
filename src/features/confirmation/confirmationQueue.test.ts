import { describe, it, expect } from 'vitest'
import { buildConfirmationQueue, formatTenure } from './confirmationQueue'

const now = new Date('2026-12-01T12:00:00')
const base = { status: 'active' as const, is_active: true, confirmation_date: null as string | null }
const p = (id: string, joined_at: string | null, extra: Partial<typeof base> = {}) =>
  ({ id, name: id, joined_at, ...base, ...extra })

describe('buildConfirmationQueue', () => {
  it('splits unconfirmed active staff at 90 days, oldest first', () => {
    const q = buildConfirmationQueue([
      p('new', '2026-11-20'),
      p('old', '2026-07-28'),
      p('edge', '2026-09-02'),   // exactly 90 days
      p('mid', '2026-08-15'),
    ], now)
    expect(q.due.map(r => r.staff.id)).toEqual(['old', 'mid', 'edge'])
    expect(q.probation.map(r => r.staff.id)).toEqual(['new'])
  })

  it('leaves out confirmed, resigned and deactivated staff', () => {
    const q = buildConfirmationQueue([
      p('confirmed', '2026-01-01', { confirmation_date: '2026-04-01' }),
      p('resigned', '2026-01-01', { status: 'resigned' as never }),
      p('off', '2026-01-01', { is_active: false }),
    ], now)
    expect(q.due).toEqual([])
    expect(q.probation).toEqual([])
  })

  it('puts staff with no join date in due', () => {
    const q = buildConfirmationQueue([p('nojoin', null)], now)
    expect(q.due.map(r => r.staff.id)).toEqual(['nojoin'])
  })
})

describe('formatTenure', () => {
  it('reads as months, weeks or days', () => {
    expect(formatTenure(126)).toBe('4 mo')
    expect(formatTenure(20)).toBe('2 wk')
    expect(formatTenure(1)).toBe('1 day')
    expect(formatTenure(Infinity)).toBe('Join date unknown')
  })
})
