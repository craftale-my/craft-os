// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import RewardDialog from './RewardDialog'
import type { BillRewardOption, BillRewards, RewardLine, RewardResult } from './billReward'

afterEach(() => { cleanup(); vi.useRealTimers() })

const line = (id: string, name = 'Iced Latte', price = 1400, off = 300): RewardLine => ({ itemId: id, name, unitPriceSen: price, offSen: off })
const rm3: BillRewardOption = { id: 'r1', name: 'RM 3 off a drink', kind: 'points', pointsCost: 50, ready: true, missing: 0,
  slots: [{ slotNo: 1, label: 'Drink', capSen: 300, lines: [line('a')] }] }
const anyDrink: BillRewardOption = { id: 'r2', name: 'Any drink', kind: 'points', pointsCost: 150, ready: false, missing: 22,
  slots: [{ slotNo: 1, label: 'Drink', capSen: 1800, lines: [line('a', 'Iced Latte', 1400, 1400)] }] }
const data = (over: Partial<BillRewards> = {}): BillRewards => ({
  enabled: true, member: { memberId: 'm', phone: '+60123456789', points: 128 }, applied: [], rewards: [rm3, anyDrink], ...over,
})

type Props = {
  load?: () => Promise<BillRewards>
  onSend?: (id: string) => Promise<{ ok: true } | { ok: false; error: string }>
  onApply?: (id: string, items: string[], code: string) => Promise<RewardResult>
  now?: () => number
}
function open(p: Props = {}) {
  const load = vi.fn(p.load ?? (async () => data()))
  const onSend = vi.fn(p.onSend ?? (async () => ({ ok: true as const })))
  const onApply = vi.fn(p.onApply ?? (async () => ({ ok: true as const, points: 78 })))
  const onClose = vi.fn()
  render(<RewardDialog billNo="261209-001" load={load} onSend={onSend} onApply={onApply} onClose={onClose} now={p.now} />)
  return { load, onSend, onApply, onClose }
}
const codeInput = () => screen.getByLabelText('6-digit code') as HTMLInputElement
const applyBtn = () => screen.getByRole('button', { name: 'Apply' }) as HTMLButtonElement
const rewardBtn = (name: string) => screen.getByRole('button', { name: new RegExp(`^${name}`) }) as HTMLButtonElement

describe('RewardDialog', () => {
  it('Loading… while the read is pending; a failed read says so and Retry reads again', async () => {
    let fail: (e: Error) => void = () => {}
    const { load } = open({ load: vi.fn()
      .mockImplementationOnce(() => new Promise<BillRewards>((_, rej) => { fail = rej }))
      .mockImplementationOnce(async () => data()) })
    expect(screen.getByRole('status').textContent).toBe('Loading…')
    await act(async () => { fail(new Error('Load failed')) })
    expect(screen.getByRole('alert').textContent).toBe("Couldn't read the rewards.")
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    expect(load).toHaveBeenCalledTimes(2)
    await screen.findByText('Member ••6789 · 128 points')
  })

  it('the member and the rewards: ready ones tappable, the rest greyed with the points missing', async () => {
    open()
    expect(await screen.findByRole('heading', { name: 'Reward' })).toBeTruthy()
    expect(screen.getByText('Member ••6789 · 128 points')).toBeTruthy()
    expect(rewardBtn('RM 3 off a drink').disabled).toBe(false)
    const any = rewardBtn('Any drink')
    expect(any.disabled).toBe(true)
    expect(within(any).getByText('22 more')).toBeTruthy()
  })

  it('a ready reward with no line on the bill is greyed with what is missing', async () => {
    open({ load: async () => data({ rewards: [{ ...rm3, slots: [{ ...rm3.slots[0], lines: [] }] }] }) })
    const b = await screen.findByRole('button', { name: /^RM 3 off a drink/ }) as HTMLButtonElement
    expect(b.disabled).toBe(true)
    expect(within(b).getByText('No drink on this bill yet.')).toBeTruthy()
  })

  it('the birthday dessert is listed first', async () => {
    const bday: BillRewardOption = { id: 'bd', name: 'Birthday dessert', kind: 'birthday', pointsCost: 0, ready: true, missing: 0,
      slots: [{ slotNo: 1, label: 'Cake', capSen: 1500, lines: [line('c', 'Cheesecake', 1500, 1500)] }] }
    open({ load: async () => data({ rewards: [rm3, anyDrink, bday] }) })
    await screen.findByText('Member ••6789 · 128 points')
    const names = screen.getAllByRole('button').map((b) => b.textContent ?? '').filter((t) => /Birthday|RM 3|Any drink/.test(t))
    expect(names[0]).toMatch(/^Birthday dessert/)
  })

  it('one slot with one eligible line goes straight to the code', async () => {
    open()
    fireEvent.click(await screen.findByRole('button', { name: /^RM 3 off a drink/ }))
    expect(screen.getByText("Enter the member's code")).toBeTruthy()
    expect(screen.getByText('RM 3 off a drink · Iced Latte · −RM 3.00 · 50 points')).toBeTruthy()
  })

  it('two eligible lines: radio buttons, Next only once one is chosen', async () => {
    const { onApply } = open({ load: async () => data({ rewards: [{ ...rm3, slots: [{ ...rm3.slots[0], lines: [line('a'), line('b', 'Mocha', 1500)] }] }] }) })
    fireEvent.click(await screen.findByRole('button', { name: /^RM 3 off a drink/ }))
    const next = screen.getByRole('button', { name: 'Next' }) as HTMLButtonElement
    expect(next.disabled).toBe(true)
    expect(screen.getByRole('radio', { name: 'Iced Latte · RM 14.00' })).toBeTruthy()
    fireEvent.click(screen.getByRole('radio', { name: 'Mocha · RM 15.00' }))
    expect(next.disabled).toBe(false)
    fireEvent.click(next)
    expect(screen.getByText('RM 3 off a drink · Mocha · −RM 3.00 · 50 points')).toBeTruthy()
    fireEvent.change(codeInput(), { target: { value: '111111' } })
    fireEvent.click(applyBtn())
    await waitFor(() => expect(onApply).toHaveBeenCalledWith('r1', ['b'], '111111'))
  })

  it('Apply waits for six digits; a pasted code fills them; a double tap applies once, then the dialog closes', async () => {
    let release: (r: RewardResult) => void = () => {}
    const { onApply, onClose } = open({ onApply: () => new Promise<RewardResult>((r) => { release = r }) })
    fireEvent.click(await screen.findByRole('button', { name: /^RM 3 off a drink/ }))
    expect(applyBtn().disabled).toBe(true)
    fireEvent.change(codeInput(), { target: { value: '48291' } })
    expect(applyBtn().disabled).toBe(true)
    fireEvent.change(codeInput(), { target: { value: '482 913' } })
    expect(screen.getAllByTestId('code-box').map((b) => b.textContent).join('')).toBe('482913')
    expect(applyBtn().disabled).toBe(false)
    const b = applyBtn()
    fireEvent.click(b)
    fireEvent.click(b)
    expect(onApply).toHaveBeenCalledTimes(1)
    expect(b.textContent).toBe('Applying…')
    expect(onApply).toHaveBeenCalledWith('r1', ['a'], '482913')
    await act(async () => { release({ ok: true, points: 78 }) })
    expect(onClose).toHaveBeenCalledOnce()
  })

  it('a wrong code: the sentence in an alert, the boxes empty, focus back on the code', async () => {
    const { onClose } = open({ onApply: async () => ({ ok: false, error: 'That code is not right.' }) })
    fireEvent.click(await screen.findByRole('button', { name: /^RM 3 off a drink/ }))
    fireEvent.change(codeInput(), { target: { value: '000000' } })
    ;(screen.getByRole('button', { name: 'Back' }) as HTMLButtonElement).focus()
    fireEvent.click(applyBtn())
    expect((await screen.findByRole('alert')).textContent).toBe('That code is not right.')
    expect(codeInput().value).toBe('')
    await waitFor(() => expect(document.activeElement).toBe(codeInput()))
    expect(onClose).not.toHaveBeenCalled()
  })

  it.each([
    'That code is not right.',
    'That code has expired. Ask the member for a new code.',
    'Ask the member for a new code.',
  ])('a code refusal (%s) empties the boxes and stays on the code', async (sentence) => {
    const { load } = open({ onApply: async () => ({ ok: false, error: sentence }) })
    fireEvent.click(await screen.findByRole('button', { name: /^RM 3 off a drink/ }))
    fireEvent.change(codeInput(), { target: { value: '000000' } })
    fireEvent.click(applyBtn())
    expect((await screen.findByRole('alert')).textContent).toBe(sentence)
    expect(codeInput().value).toBe('')
    expect(load).toHaveBeenCalledTimes(1)
  })

  it('any other refusal: the sentence, the rewards read again, back to the pick with the new data', async () => {
    const fresh = data({ member: { memberId: 'm', phone: '+60123456789', points: 90 }, rewards: [{ ...rm3, slots: [{ ...rm3.slots[0], lines: [] }] }] })
    const { load } = open({
      load: vi.fn().mockResolvedValueOnce(data()).mockResolvedValueOnce(fresh),
      onApply: async () => ({ ok: false, error: 'That item cannot take this reward.' }),
    })
    fireEvent.click(await screen.findByRole('button', { name: /^RM 3 off a drink/ }))
    fireEvent.change(codeInput(), { target: { value: '123456' } })
    fireEvent.click(applyBtn())
    await screen.findByText('Member ••6789 · 90 points')
    expect(load).toHaveBeenCalledTimes(2)
    expect(screen.getByRole('alert').textContent).toBe('That item cannot take this reward.')
    expect(screen.queryByLabelText('6-digit code')).toBeNull()
    const b = screen.getByRole('button', { name: /^RM 3 off a drink/ }) as HTMLButtonElement
    expect(b.disabled).toBe(true)
    expect(within(b).getByText('No drink on this bill yet.')).toBeTruthy()
  })

  it('the right code for another reward: back to the pick with the sentence; the code is kept for the reward picked next', async () => {
    const anyReady: BillRewardOption = { ...anyDrink, ready: true, missing: 0 }
    const onApply = vi.fn()
      .mockResolvedValueOnce({ ok: false, error: 'That code is for Any drink. Pick that reward.' })
      .mockResolvedValueOnce({ ok: true, points: 0 })
    const { load, onClose } = open({ load: async () => data({ rewards: [rm3, anyReady] }), onApply })
    fireEvent.click(await screen.findByRole('button', { name: /^RM 3 off a drink/ }))
    fireEvent.change(codeInput(), { target: { value: '482913' } })
    fireEvent.click(applyBtn())
    expect((await screen.findByRole('alert')).textContent).toBe('That code is for Any drink. Pick that reward.')
    expect(screen.queryByLabelText('6-digit code')).toBeNull()
    await waitFor(() => expect(load).toHaveBeenCalledTimes(2))
    fireEvent.click(await screen.findByRole('button', { name: /^Any drink/ }))
    expect(codeInput().value).toBe('482913')
    expect(screen.queryByRole('alert')).toBeNull()
    fireEvent.click(applyBtn())
    await waitFor(() => expect(onApply).toHaveBeenLastCalledWith('r2', ['a'], '482913'))
    expect(onClose).toHaveBeenCalledOnce()
  })

  it('a kept code is used once: Back from the code step, then a reward again, starts empty', async () => {
    const anyReady: BillRewardOption = { ...anyDrink, ready: true, missing: 0 }
    open({ load: async () => data({ rewards: [rm3, anyReady] }),
      onApply: async () => ({ ok: false, error: 'That code is for Any drink. Pick that reward.' }) })
    fireEvent.click(await screen.findByRole('button', { name: /^RM 3 off a drink/ }))
    fireEvent.change(codeInput(), { target: { value: '482913' } })
    fireEvent.click(applyBtn())
    fireEvent.click(await screen.findByRole('button', { name: /^Any drink/ }))
    expect(codeInput().value).toBe('482913')
    fireEvent.click(screen.getByRole('button', { name: 'Back' }))
    fireEvent.click(screen.getByRole('button', { name: /^Any drink/ }))
    expect(codeInput().value).toBe('')
  })

  it('any other refusal keeps no code', async () => {
    open({ onApply: async () => ({ ok: false, error: 'That code was already used.' }) })
    fireEvent.click(await screen.findByRole('button', { name: /^RM 3 off a drink/ }))
    fireEvent.change(codeInput(), { target: { value: '482913' } })
    fireEvent.click(applyBtn())
    expect((await screen.findByRole('alert')).textContent).toBe('That code was already used.')
    fireEvent.click(await screen.findByRole('button', { name: /^RM 3 off a drink/ }))
    expect(codeInput().value).toBe('')
  })

  it('a refusal the server raises is shown, and the dialog stays', async () => {
    const { onClose } = open({ onApply: async () => { throw new Error('This bill has a part payment. Pay the rest first.') } })
    fireEvent.click(await screen.findByRole('button', { name: /^RM 3 off a drink/ }))
    fireEvent.change(codeInput(), { target: { value: '123456' } })
    fireEvent.click(applyBtn())
    expect((await screen.findByRole('alert')).textContent).toBe('This bill has a part payment. Pay the rest first.')
    expect(onClose).not.toHaveBeenCalled()
    expect(applyBtn().disabled).toBe(false)
    expect(codeInput().value).toBe('123456')                        // the code may still be good: kept for a retry
  })

  it('Send code to WhatsApp: sent to the member\'s number, then Send again after 60 s', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    let t = 1_000_000
    const { onSend } = open({ now: () => t })
    fireEvent.click(await screen.findByRole('button', { name: /^RM 3 off a drink/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Send code to WhatsApp' }))
    await screen.findByText('Sent to +60 12-345 6789.')
    await act(async () => {})                                       // the countdown's interval starts in an effect
    expect(onSend).toHaveBeenCalledWith('r1')
    const again = () => screen.getByRole('button', { name: /Send again/ }) as HTMLButtonElement
    expect(again().disabled).toBe(true)
    expect(again().textContent).toBe('Send again in 60s')
    t += 20_000
    await act(async () => { vi.advanceTimersByTime(1000) })
    expect(again().textContent).toBe('Send again in 40s')
    t += 40_000
    await act(async () => { vi.advanceTimersByTime(1000) })
    expect(again().disabled).toBe(false)
    expect(again().textContent).toBe('Send again')
    expect(vi.getTimerCount()).toBe(0)                               // the countdown stops at 0
    fireEvent.click(again())
    await waitFor(() => expect(onSend).toHaveBeenCalledTimes(2))
  })

  it('a failed send says why and the button stays', async () => {
    open({ onSend: async () => ({ ok: false, error: "Couldn't send the code. Try again." }) })
    fireEvent.click(await screen.findByRole('button', { name: /^RM 3 off a drink/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Send code to WhatsApp' }))
    expect((await screen.findByRole('alert')).textContent).toBe("Couldn't send the code. Try again.")
    expect((screen.getByRole('button', { name: 'Send code to WhatsApp' }) as HTMLButtonElement).disabled).toBe(false)
  })

  it('a two-slot reward: Drink and Cake groups, the items in slot order', async () => {
    const combo: BillRewardOption = { id: 'r3', name: 'Drink + cake', kind: 'points', pointsCost: 300, ready: true, missing: 0, slots: [
      { slotNo: 1, label: 'Drink', capSen: 1800, lines: [line('a', 'Iced Latte', 1400, 1400), line('b', 'Mocha', 1500, 1500)] },
      { slotNo: 2, label: 'Cake', capSen: 1500, lines: [line('c', 'Cheesecake', 1500, 1500), line('d', 'Brownie', 1200, 1200)] },
    ] }
    const { onApply } = open({ load: async () => data({ member: { memberId: 'm', phone: '+60123456789', points: 400 }, rewards: [combo] }) })
    fireEvent.click(await screen.findByRole('button', { name: /^Drink \+ cake/ }))
    const drinks = screen.getByRole('radiogroup', { name: 'Drink' })
    const cakes = screen.getByRole('radiogroup', { name: 'Cake' })
    fireEvent.click(within(cakes).getByRole('radio', { name: 'Brownie · RM 12.00' }))
    fireEvent.click(within(drinks).getByRole('radio', { name: 'Iced Latte · RM 14.00' }))
    fireEvent.click(screen.getByRole('button', { name: 'Next' }))
    expect(screen.getByText('Drink + cake · Iced Latte + Brownie · −RM 26.00 · 300 points')).toBeTruthy()
    fireEvent.change(codeInput(), { target: { value: '654321' } })
    fireEvent.click(applyBtn())
    await waitFor(() => expect(onApply).toHaveBeenCalledWith('r3', ['a', 'd'], '654321'))
  })

  it('Escape and ✕ close; a dialog labelled by its title', async () => {
    const { onClose } = open()
    const dlg = await screen.findByRole('dialog', { name: 'Reward' })
    fireEvent.keyDown(dlg, { key: 'Escape' })
    expect(onClose).toHaveBeenCalledTimes(1)
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    expect(onClose).toHaveBeenCalledTimes(2)
  })

  it('Rewards off, or no member on the bill: says so, nothing to pick', async () => {
    open({ load: async () => data({ member: null }) })
    expect(await screen.findByText('Add the member first.')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /^RM 3 off a drink/ })).toBeNull()
    cleanup()
    open({ load: async () => data({ enabled: false }) })
    expect(await screen.findByText('Rewards are switched off.')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /^RM 3 off a drink/ })).toBeNull()
  })
})
