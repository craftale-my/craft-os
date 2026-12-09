import { describe, it, expect } from 'vitest'
import { calcAlBalance, pickPhGrantsFifo } from './leave'

describe('calcAlBalance', () => {
  it('sums the ledger and subtracts approved days', () => {
    const entries = [{ amount: 0.667 }, { amount: 0.667 }, { amount: 0.667 }]
    const { balance, available } = calcAlBalance(entries, 1, 0)
    expect(balance).toBe(1.0)   // 2.001 - 1 = 1.001 → round1 = 1.0
    expect(available).toBe(1.0)
  })

  it('subtracts pending days from available but not from balance', () => {
    const { balance, available } = calcAlBalance([{ amount: 4 }], 0, 2)
    expect(balance).toBe(4.0)
    expect(available).toBe(2.0)
  })

  it('handles forfeits (negative entries)', () => {
    const { balance } = calcAlBalance([{ amount: 8 }, { amount: -4 }], 0, 0)
    expect(balance).toBe(4.0)
  })

  it('returns zeros for an empty ledger', () => {
    expect(calcAlBalance([], 0, 0)).toEqual({ balance: 0, available: 0 })
  })
})

describe('pickPhGrantsFifo', () => {
  const g = (id: string, expires_at: string) => ({ id, expires_at })

  it('picks the earliest-expiring grants first', () => {
    const grants = [g('late', '2026-12-01'), g('soon', '2026-08-01'), g('mid', '2026-10-01')]
    expect(pickPhGrantsFifo(grants, 2)?.map(x => x.id)).toEqual(['soon', 'mid'])
  })

  it('returns null when there are not enough grants', () => {
    expect(pickPhGrantsFifo([g('a', '2026-08-01')], 2)).toBeNull()
  })

  it('does not mutate the input order', () => {
    const grants = [g('late', '2026-12-01'), g('soon', '2026-08-01')]
    pickPhGrantsFifo(grants, 1)
    expect(grants[0].id).toBe('late')
  })
})

import { alDaysApproved, alDaysPending, splitEmergencyLeave, daysForService, leaveAttachmentPath } from './leave'

describe('annual leave spent and reserved', () => {
  const reqs = [
    { leave_type: 'annual', status: 'approved', total_days: 2 },
    { leave_type: 'annual', status: 'approved', total_days: 0.5 },
    { leave_type: 'emergency', status: 'approved', total_days: 2, al_days: 1.5 },
    { leave_type: 'medical', status: 'approved', total_days: 3 },
    { leave_type: 'annual', status: 'pending', total_days: 1 },
    { leave_type: 'emergency', status: 'pending', total_days: 0.5 },
    { leave_type: 'annual', status: 'rejected', total_days: 4 },
  ]
  it('counts annual in full and only the annual part of emergency leave', () => {
    expect(alDaysApproved(reqs)).toBe(4)
  })
  it('reserves pending annual and emergency requests in full', () => {
    expect(alDaysPending(reqs)).toBe(1.5)
  })
})

describe('splitEmergencyLeave', () => {
  it('takes it all from annual leave when the balance covers it', () => {
    expect(splitEmergencyLeave(2, 5.3)).toEqual({ alDays: 2, unpaidDays: 0 })
  })
  it('uses the balance in half-day steps and leaves the rest unpaid', () => {
    expect(splitEmergencyLeave(2, 1.3)).toEqual({ alDays: 1, unpaidDays: 1 })
    expect(splitEmergencyLeave(0.5, 0.4)).toEqual({ alDays: 0, unpaidDays: 0.5 })
  })
  it('is fully unpaid with no balance or a negative one', () => {
    expect(splitEmergencyLeave(1, 0)).toEqual({ alDays: 0, unpaidDays: 1 })
    expect(splitEmergencyLeave(1, -2)).toEqual({ alDays: 0, unpaidDays: 1 })
  })
})

describe('daysForService', () => {
  const bands: [number, number, number] = [8, 12, 16]
  const on = new Date(2026, 11, 10)
  it('picks the band from completed years', () => {
    expect(daysForService('2025-06-01', bands, on)).toBe(8)
    expect(daysForService('2024-12-11', bands, on)).toBe(8)
    expect(daysForService('2024-12-10', bands, on)).toBe(12)
    expect(daysForService('2021-12-10', bands, on)).toBe(16)
    expect(daysForService(null, bands, on)).toBe(8)
  })
})

describe('leaveAttachmentPath', () => {
  it('keeps a stored path as it is', () => {
    expect(leaveAttachmentPath('abc/1700.jpg')).toBe('abc/1700.jpg')
  })
  it('pulls the path out of an old public URL', () => {
    expect(leaveAttachmentPath('https://x.supabase.co/storage/v1/object/public/leave-attachments/abc/17%2000.jpg'))
      .toBe('abc/17 00.jpg')
  })
})
