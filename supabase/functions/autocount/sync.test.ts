import { describe, expect, it, vi } from 'vitest'
import type { AcReply } from './client.ts'
import { SYNC_KINDS, syncAll, syncKind, type MasterRow, type SyncPorts } from './sync.ts'

const NOW = '2026-12-09T19:00:00.000Z'
const page = (rows: unknown[], totalCount: number = rows.length): AcReply => ({ kind: 'ok', status: 200, body: { data: rows, totalCount }, location: null })

function ports(call: SyncPorts['call'], active = 0) {
  const saved: MasterRow[] = []
  return {
    saved,
    call: vi.fn(call),
    activeCount: vi.fn(async () => active),
    upsert: vi.fn(async (rows: MasterRow[]) => { saved.push(...rows) }),
    retire: vi.fn(async () => {}),
    sleep: vi.fn(async () => {}),
  }
}

describe('syncKind', () => {
  it('copies leaf accounts through the POST search', async () => {
    const p = ports(async () => page([{ AccNo: '904-0000', Description: 'SALARIES', AccType: 'EP' }, { accNo: '410-0000', description: 'ACCRUALS' }]))
    expect(await syncKind(p, 'account', NOW)).toBe(2)
    expect(p.call).toHaveBeenCalledWith('POST', '/account/listing', { leafOnly: true, page: 1 }, {})
    expect(p.saved.map(r => [r.kind, r.code, r.name, r.is_active, r.source, r.synced_at])).toEqual([
      ['account', '904-0000', 'SALARIES', true, 'autocount', NOW],
      ['account', '410-0000', 'ACCRUALS', true, 'autocount', NOW],
    ])
    expect(p.retire).toHaveBeenCalledWith('account', NOW)
  })

  it('asks for active customers only, so the rest are retired', async () => {
    const p = ports(async () => page([{ AccNo: '300-B002', CompanyName: 'Byond Walls Sdn Bhd' }]))
    await syncKind(p, 'debtor', NOW)
    expect(p.call).toHaveBeenCalledWith('GET', '/debtor/listing', { activeOnly: true, page: 1 }, undefined)
    expect(p.saved[0]).toMatchObject({ kind: 'debtor', code: '300-B002', name: 'Byond Walls Sdn Bhd', is_active: true })
  })

  it('reads products from their nested record and keeps only status A as active', async () => {
    const p = ports(async () => page([
      { product: { productCode: 'BEAN01', productName: 'House Blend 500g', status: 'A' } },
      { product: { productCode: 'OLD01', productName: 'Old', status: 'D' } },
    ]))
    await syncKind(p, 'product', NOW)
    expect(p.call).toHaveBeenCalledWith('POST', '/product/listing', {}, { page: 1 })
    expect(p.saved.map(r => [r.code, r.is_active])).toEqual([['BEAN01', true], ['OLD01', false]])
  })

  it('reads every page, pausing between them, and skips rows with no code', async () => {
    const full = Array.from({ length: 100 }, (_, i) => ({ deptNo: `D${i}`, description: `Dept ${i}` }))
    const call = vi.fn().mockResolvedValueOnce(page(full, 102)).mockResolvedValueOnce(page([{ deptNo: 'LAST', description: 'Last' }, { description: 'no code' }]))
    const p = ports(call)
    expect(await syncKind(p, 'department', NOW)).toBe(101)
    expect(call).toHaveBeenCalledTimes(2)
    expect(call.mock.calls[1][2]).toEqual({ leafOnly: true, activeOnly: true, page: 2 })
    expect(p.sleep).toHaveBeenCalledTimes(1)
  })

  it('does not take a short page for the last page', async () => {
    const call = vi.fn()
      .mockResolvedValueOnce(page([{ deptNo: 'A', description: 'a' }, { deptNo: 'B', description: 'b' }], 3))
      .mockResolvedValueOnce(page([{ deptNo: 'C', description: 'c' }], 3))
    const p = ports(call)
    expect(await syncKind(p, 'department', NOW)).toBe(3)
    expect(call).toHaveBeenCalledTimes(2)
    expect(p.retire).toHaveBeenCalledTimes(1)
  })

  it('rejects a reply with no data array, and retires nothing', async () => {
    const p = ports(async (): Promise<AcReply> => ({ kind: 'ok', status: 200, body: null, location: null }))
    await expect(syncKind(p, 'department', NOW)).rejects.toThrow('unexpected listing reply')
    expect(p.retire).not.toHaveBeenCalled()
  })

  it('rejects when the page cap is reached, and retires nothing', async () => {
    const rows = Array.from({ length: 100 }, (_, i) => ({ deptNo: `D${i}`, description: 'x' }))
    const p = ports(async () => page(rows, 99999))
    await expect(syncKind(p, 'department', NOW)).rejects.toThrow('too many pages')
    expect(p.retire).not.toHaveBeenCalled()
  })

  it('fails when a page has rows but none maps to a code, and retires nothing', async () => {
    const p = ports(async () => page([{ somethingElse: 1 }]))
    await expect(syncKind(p, 'account', NOW)).rejects.toThrow('no usable rows in the listing reply')
    expect(p.upsert).not.toHaveBeenCalled()
    expect(p.retire).not.toHaveBeenCalled()
  })

  it('keeps the last row of a code that appears twice in one page', async () => {
    const p = ports(async () => page([
      { deptNo: 'A', description: 'first' }, { deptNo: 'B', description: 'b' }, { deptNo: 'A', description: 'second' },
    ]))
    expect(await syncKind(p, 'department', NOW)).toBe(2)
    expect(p.upsert).toHaveBeenCalledTimes(1)
    expect(p.saved.map(r => [r.code, r.name])).toEqual([['B', 'b'], ['A', 'second']])
  })

  it('fails when the listing ends before totalCount rows were read, and retires nothing', async () => {
    const call = vi.fn()
      .mockResolvedValueOnce(page([{ deptNo: 'A', description: 'a' }], 3))
      .mockResolvedValueOnce(page([], 3))
    const p = ports(call)
    await expect(syncKind(p, 'department', NOW)).rejects.toThrow('listing ended early')
    expect(p.retire).not.toHaveBeenCalled()
  })

  it('keeps the existing list when AutoCount returns no rows but some are active here', async () => {
    const p = ports(async () => page([]), 12)
    await expect(syncKind(p, 'account', NOW)).rejects.toThrow('AutoCount returned no rows; kept the existing list')
    expect(p.activeCount).toHaveBeenCalledWith('account')
    expect(p.retire).not.toHaveBeenCalled()
  })

  it('accepts an empty list when nothing is active here either', async () => {
    const p = ports(async () => page([]), 0)
    expect(await syncKind(p, 'location', NOW)).toBe(0)
    expect(p.retire).toHaveBeenCalledWith('location', NOW)
  })

  it('retires nothing when AutoCount refuses, so a bad key cannot empty the lists', async () => {
    const p = ports(async (): Promise<AcReply> => ({ kind: 'auth', message: '401 Unauthorized.' }))
    await expect(syncKind(p, 'creditor', NOW)).rejects.toThrow('401 Unauthorized.')
    expect(p.retire).not.toHaveBeenCalled()
  })
})

describe('syncAll', () => {
  it('syncs every kind and reports the ones that failed without stopping the rest', async () => {
    const p = ports(async (_m, path): Promise<AcReply> =>
      path === '/location/listing' ? { kind: 'unknown', message: 'HTTP 502' } : page([{ accNo: 'X', deptNo: 'X', paymentMethod: 'CASH', description: 'x', companyName: 'x', product: { productCode: 'X', productName: 'x', status: 'A' } }]))
    const r = await syncAll(p, NOW)
    expect(Object.keys(r.counts).sort()).toEqual(SYNC_KINDS.filter(k => k !== 'location').slice().sort())
    expect(r.errors).toEqual({ location: 'HTTP 502' })
  })
})
