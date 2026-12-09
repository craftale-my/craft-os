// @vitest-environment jsdom
// A member's reward on a bill at the counter, driven through the order screen (loyalty spec §5 "Staff (POS)"):
// bill actions → Reward → the dialog; Remove reward asks first, and asks which one on a bill holding two.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { AppliedReward, BillRewards } from './billReward'
import type { OpenBillRow, TableRow } from './posApi'

const h = vi.hoisted(() => ({
  fetchBillMember: vi.fn(),
  fetchBillRewards: vi.fn(),
  applyReward: vi.fn(),
  removeReward: vi.fn(),
  sendRewardCode: vi.fn(),
}))
vi.mock('./billMember', async (orig) => ({
  ...(await orig<typeof import('./billMember')>()),
  fetchBillMember: (id: string) => h.fetchBillMember(id),
}))
vi.mock('./billReward', async (orig) => ({
  ...(await orig<typeof import('./billReward')>()),
  fetchBillRewards: (id: string) => h.fetchBillRewards(id),
  applyReward: (...a: unknown[]) => h.applyReward(...a),
  removeReward: (...a: unknown[]) => h.removeReward(...a),
  sendRewardCode: (...a: unknown[]) => h.sendRewardCode(...a),
}))
vi.mock('./posApi', () => ({
  fetchBillItems: vi.fn(async () => []),
  fetchBranchCatalogs: vi.fn(async () => ({ catalogs: [], assignments: [] })),
  fetchMenuPicks: vi.fn(async () => null),
  fetchPadProductInfo: vi.fn(async () => new Map()),
  setSoldOut: vi.fn(), setTablePaused: vi.fn(), clearQrCart: vi.fn(),
}))
vi.mock('./usePadMenu', () => ({ usePadMenu: () => ({ menu: { categories: [] }, error: null, reload: async () => undefined }) }))
vi.mock('./usePadWindows', () => ({ usePadWindows: () => ({ windows: [], now: Date.now(), check: async () => null }) }))
vi.mock('../checkout/checkoutApi', () => ({}))
vi.mock('../checkout/ApprovalDialog', () => ({ default: () => null }))

import OrderScreen from './OrderScreen'

afterEach(cleanup)

const tables: TableRow[] = [{ id: 't1', label: 'T1', qr_token: 'a', qr_paused: false, is_active: true, sort_order: 1, area: null }]
const bills: OpenBillRow[] = [{
  id: 'b1', bill_no: '261209-001', table_id: 't1', order_type: 'dine_in', pax: 2, opened_at: '2026-12-09T02:00:00Z',
  discount_kind: null, discount_value: null, discount_reason: null,
}]
const member = { memberId: 'm', phone: '+60123456789', points: 128 }
const drink: AppliedReward = { redemptionId: 'x1', rewardId: 'r2', rewardName: 'Any drink', kind: 'points', pointsCost: 150, amountSen: 1400 }
const cake: AppliedReward = { redemptionId: 'x2', rewardId: 'bd', rewardName: 'Birthday dessert', kind: 'birthday', pointsCost: 0, amountSen: 1500 }
const rewards = (over: Partial<BillRewards> = {}): BillRewards => ({
  enabled: true, member, applied: [], rewards: [{ id: 'r1', name: 'RM 3 off a drink', kind: 'points', pointsCost: 50, ready: true, missing: 0,
    slots: [{ slotNo: 1, label: 'Drink', capSen: 300, lines: [{ itemId: 'a', name: 'Iced Latte', unitPriceSen: 1400, offSen: 300 }] }] }],
  ...over,
})
const noop = () => {}
const onChanged = vi.fn(async () => {})
const screenFor = (online = true) => (
  <OrderScreen branchId="br" target={{ kind: 'table', tableId: 't1', pax: null }} tables={tables} bills={bills} summaries={new Map()}
    refreshKey={0} billing={null} shiftOpen lastCatalogs={null} onSplit={noop} online={online}
    submit={async () => ({ clientOrderId: 'x', rejectedReason: null }) as never} onCatalogs={noop} onTarget={noop} onBack={noop}
    onSent={noop} onPay={noop} onSendAndPay={async () => {}} onChanged={onChanged} onDraftCount={noop} onSending={noop} />
)
const actionsMenu = () => { fireEvent.click(screen.getByRole('button', { name: 'Bill actions' })) }
/** The screen once the bill's rewards and member are read: the bill actions show what they say. */
async function ready(n = 1) {
  await waitFor(() => expect(h.fetchBillRewards).toHaveBeenCalledTimes(n))
  await waitFor(() => expect(h.fetchBillMember).toHaveBeenCalled())
  await screen.findByRole('region', { name: 'Bill' })
}
/** Opens the bill actions once they show `name` (the reads behind them have landed). */
async function menuWith(name: string) {
  await waitFor(() => {
    cleanupMenu()
    actionsMenu()
    expect(item(name)).toBeTruthy()
  })
}
const cleanupMenu = () => { const close = screen.queryByRole('button', { name: 'Close bill actions' }); if (close) fireEvent.click(close) }
const item = (name: string) => screen.queryByRole('menuitem', { name: new RegExp(`^${name}`) }) as HTMLButtonElement | null

beforeEach(() => {
  h.fetchBillMember.mockReset().mockResolvedValue({ memberId: 'm', phone: '+60123456789', points: 128 })
  h.fetchBillRewards.mockReset().mockResolvedValue(rewards())
  h.applyReward.mockReset().mockResolvedValue({ ok: true, points: 78 })
  h.removeReward.mockReset().mockResolvedValue(undefined)
  h.sendRewardCode.mockReset().mockResolvedValue({ ok: true })
  onChanged.mockClear()
})

describe('OrderScreen — Reward', () => {
  it('Reward → the dialog → Apply: the bill is read again and the dialog closes', async () => {
    render(screenFor())
    await menuWith('Reward')
    fireEvent.click(item('Reward') as HTMLButtonElement)
    fireEvent.click(await screen.findByRole('button', { name: /^RM 3 off a drink/ }))
    fireEvent.change(screen.getByLabelText('6-digit code'), { target: { value: '482913' } })
    const reads = h.fetchBillRewards.mock.calls.length
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }))
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Reward' })).toBeNull())
    expect(h.applyReward).toHaveBeenCalledWith('b1', 'r1', ['a'], '482913')
    await waitFor(() => expect(h.fetchBillRewards.mock.calls.length).toBeGreaterThan(reads))
    expect(onChanged).toHaveBeenCalled()
  })

  it('an Apply with no reply reads the bill again before the dialog shows the error', async () => {
    h.applyReward.mockRejectedValue(new Error('No reply from the server. Check the internet connection and try again.'))
    render(screenFor())
    await menuWith('Reward')
    fireEvent.click(item('Reward') as HTMLButtonElement)
    fireEvent.click(await screen.findByRole('button', { name: /^RM 3 off a drink/ }))
    fireEvent.change(screen.getByLabelText('6-digit code'), { target: { value: '482913' } })
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }))
    expect((await screen.findByRole('alert')).textContent).toBe('No reply from the server. Check the internet connection and try again.')
    expect(onChanged).toHaveBeenCalled()
    await waitFor(() => expect(h.fetchBillRewards.mock.calls.length).toBeGreaterThan(1))
    expect(screen.getByRole('dialog', { name: 'Reward' })).toBeTruthy()
  })

  it('no Reward while rewards are off; off with its note offline and without a member', async () => {
    h.fetchBillRewards.mockResolvedValue(rewards({ enabled: false }))
    render(screenFor())
    await ready()
    await menuWith('Member')
    expect(item('Reward')).toBeNull()
    cleanup()
    h.fetchBillRewards.mockResolvedValue(rewards())
    render(screenFor(false))
    await menuWith('Reward')
    expect(item('Reward')?.disabled).toBe(true)
    expect(item('Reward')?.textContent).toContain('Reward needs a connection')
    cleanup()
    h.fetchBillMember.mockResolvedValue(null)
    render(screenFor())
    await waitFor(() => {
      cleanupMenu(); actionsMenu()
      expect(item('Reward')?.textContent).toContain('Add the member first.')
    })
    expect(item('Reward')?.disabled).toBe(true)
    expect(item('Reward')?.textContent).toContain('Add the member first.')
  })

  it('Remove reward in place of Reward: asks first, with the points that go back', async () => {
    h.fetchBillRewards.mockResolvedValue(rewards({ applied: [drink] }))
    render(screenFor())
    await menuWith('Remove reward')
    expect(item('Reward$')).toBeNull()
    fireEvent.click(item('Remove reward') as HTMLButtonElement)
    expect(screen.getByRole('dialog', { name: 'Remove this reward? 150 points go back to the member.' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Remove reward' }))
    await waitFor(() => expect(h.removeReward).toHaveBeenCalledWith('b1', 'x1'))
  })

  it('a bill with a points reward and the birthday dessert asks which one first', async () => {
    h.fetchBillRewards.mockResolvedValue(rewards({ applied: [drink, cake] }))
    render(screenFor())
    await menuWith('Remove reward')
    fireEvent.click(item('Remove reward') as HTMLButtonElement)
    expect(screen.getByRole('menu', { name: 'Rewards on this bill' })).toBeTruthy()
    fireEvent.click(item('Birthday dessert') as HTMLButtonElement)
    fireEvent.click(screen.getByRole('button', { name: 'Remove reward' }))
    await waitFor(() => expect(h.removeReward).toHaveBeenCalledWith('b1', 'x2'))
  })

  it('the birthday dessert stays available next to Remove reward while it is due', async () => {
    h.fetchBillRewards.mockResolvedValue(rewards({ applied: [drink], rewards: [
      { id: 'bd', name: 'Birthday dessert', kind: 'birthday', pointsCost: 0, ready: true, missing: 0, slots: [] },
    ] }))
    render(screenFor())
    await menuWith('Remove reward')
    expect(item('Reward$')).toBeTruthy()
  })
})
