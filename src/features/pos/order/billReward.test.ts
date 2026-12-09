import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  replies: [] as { data: unknown; error: { message: string } | null }[],
  calls: [] as [string, unknown][],
}))
vi.mock('../../../shared/lib/supabase', () => ({
  supabase: {
    rpc: (fn: string, args: unknown) => {
      h.calls.push([fn, args])
      return Promise.resolve(h.replies.shift() ?? { data: null, error: null })
    },
  },
}))

import {
  ADD_MEMBER_FIRST, NO_LINE, REWARD_OFFLINE, applyReward, fetchBillRewards, isCodeRefusal, isOtherRewardCode, offerable, preselect,
  removeReward, sendRewardCode,
  type BillRewardOption, type RewardLine, type RewardSlot,
} from './billReward'

const drink = (id: string): RewardLine => ({ itemId: id, name: 'Iced Latte', unitPriceSen: 1400, offSen: 1400 })
const slot = (n: number, lines: RewardLine[]): RewardSlot => ({ slotNo: n, label: n === 1 ? 'Drink' : 'Cake', capSen: 1800, lines })

describe('billReward — pure helpers', () => {
  it('preselects a slot with exactly one eligible line', () => {
    expect(preselect([slot(1, [drink('a')]), slot(2, [])])).toEqual(['a', null])
    expect(preselect([slot(1, [drink('a'), drink('b')])])).toEqual([null])
  })
  it('offers a ready reward only when every slot has a line and its kind is unused', () => {
    const r: BillRewardOption = { id: 'r', name: 'Any drink', kind: 'points', pointsCost: 150, ready: true, missing: 0, slots: [slot(1, [drink('a')])] }
    expect(offerable(r, [])).toBe(true)
    expect(offerable({ ...r, ready: false, missing: 22 }, [])).toBe(false)
    expect(offerable({ ...r, slots: [slot(1, [])] }, [])).toBe(false)
    expect(offerable(r, [{ redemptionId: 'x', rewardId: 'q', rewardName: 'RM 3 off a drink', kind: 'points', pointsCost: 50, amountSen: 300 }])).toBe(false)
  })
  it('the right code for another reward is not a code refusal, and is told apart from the rest', () => {
    const sentence = 'That code is for Drink + cake. Pick that reward.'
    expect(isOtherRewardCode(sentence)).toBe(true)
    expect(isCodeRefusal(sentence)).toBe(false)
    for (const other of ['That code is not right.', 'That code was already used.', 'That code is for . Pick that reward.']) {
      expect(isOtherRewardCode(other)).toBe(false)
    }
  })
  it('says which part is missing', () => { expect(NO_LINE('Drink')).toBe('No drink on this bill yet.') })
  it('the notes of the bill action', () => {
    expect(REWARD_OFFLINE).toBe('Reward needs a connection')
    expect(ADD_MEMBER_FIRST).toBe('Add the member first.')
  })
})

describe('billReward — the RPCs', () => {
  const fetchMock = vi.fn()
  beforeEach(() => {
    h.replies = []; h.calls = []
    fetchMock.mockReset()
    vi.stubGlobal('fetch', fetchMock)
  })
  afterEach(() => { vi.unstubAllGlobals() })

  it('pos_bill_rewards: the dialog\'s data, numbers as numbers', async () => {
    h.replies.push({ data: {
      enabled: true,
      member: { memberId: 'm', phone: '+60123456789', points: 128 },
      applied: [{ redemptionId: 'x', rewardId: 'r0', rewardName: 'Any drink', kind: 'points', pointsCost: 150, amountSen: 1400 }],
      rewards: [{ id: 'r1', name: 'RM 3 off a drink', kind: 'points', pointsCost: 50, ready: true, missing: 0,
        slots: [{ slotNo: 1, label: 'Drink', capSen: 300, lines: [{ itemId: 'a', name: 'Iced Latte', unitPriceSen: 1400, offSen: 300 }] }] }],
    }, error: null })
    const r = await fetchBillRewards('b1')
    expect(h.calls[0]).toEqual(['pos_bill_rewards', { p_bill_id: 'b1' }])
    expect(r.enabled).toBe(true)
    expect(r.member).toEqual({ memberId: 'm', phone: '+60123456789', points: 128 })
    expect(r.applied[0].redemptionId).toBe('x')
    expect(r.rewards[0].slots[0].lines[0]).toEqual({ itemId: 'a', name: 'Iced Latte', unitPriceSen: 1400, offSen: 300 })
  })
  it('pos_bill_rewards: no member, nothing applied; an odd reply is off, a refusal keeps the server\'s words', async () => {
    h.replies.push({ data: { enabled: false, member: null, applied: [], rewards: [] }, error: null })
    expect(await fetchBillRewards('b1')).toEqual({ enabled: false, member: null, applied: [], rewards: [] })
    h.replies.push({ data: null, error: null })
    await expect(fetchBillRewards('b1')).rejects.toThrow('Unexpected reply from the server')
    h.replies.push({ data: null, error: { message: 'Bill not found' } })
    await expect(fetchBillRewards('b1')).rejects.toThrow('Bill not found')
    h.replies.push({ data: null, error: { message: 'TypeError: Load failed' } })
    await expect(fetchBillRewards('b1')).rejects.toThrow('No reply from the server.')
  })

  it('pos_reward_apply: ok with the balance, or the server\'s sentence', async () => {
    h.replies.push({ data: { ok: true, points: 78 }, error: null })
    expect(await applyReward('b1', 'r1', ['a'], '482913')).toEqual({ ok: true, points: 78 })
    expect(h.calls[0]).toEqual(['pos_reward_apply', { p_bill_id: 'b1', p_reward_id: 'r1', p_item_ids: ['a'], p_code: '482913' }])
    h.replies.push({ data: { ok: false, error: 'That code is not right.' }, error: null })
    expect(await applyReward('b1', 'r1', ['a'], '000000')).toEqual({ ok: false, error: 'That code is not right.' })
    h.replies.push({ data: null, error: { message: 'This bill has a part payment. Pay the rest first.' } })
    await expect(applyReward('b1', 'r1', ['a'], '000000')).rejects.toThrow('This bill has a part payment. Pay the rest first.')
  })

  it('pos_reward_remove', async () => {
    h.replies.push({ data: { ok: true, points: 128 }, error: null })
    await removeReward('b1', 'x')
    expect(h.calls[0]).toEqual(['pos_reward_remove', { p_bill_id: 'b1', p_redemption_id: 'x' }])
    h.replies.push({ data: null, error: { message: 'A reward can only be removed from an open bill.' } })
    await expect(removeReward('b1', 'x')).rejects.toThrow('A reward can only be removed from an open bill.')
  })

  const reply = (body: unknown) => Promise.resolve({ json: () => Promise.resolve(body) } as Response)
  it('sendRewardCode: pos_reward_send, then redeem_send to member-auth with the redemption', async () => {
    h.replies.push({ data: { ok: true, redemptionId: 'red1' }, error: null })
    fetchMock.mockReturnValueOnce(reply({ ok: true }))
    expect(await sendRewardCode('b1', 'r1')).toEqual({ ok: true })
    expect(h.calls[0]).toEqual(['pos_reward_send', { p_bill_id: 'b1', p_reward_id: 'r1' }])
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toMatch(/\/functions\/v1\/member-auth$/)
    expect(init.method).toBe('POST')
    expect(JSON.parse(init.body as string)).toEqual({ action: 'redeem_send', redemption: 'red1' })
    const headers = init.headers as Record<string, string>
    expect(headers['Content-Type']).toBe('application/json')
    expect(headers.apikey).toBeTruthy()
    expect(headers.Authorization).toBe(`Bearer ${headers.apikey}`)
  })
  it('sendRewardCode: the server\'s refusal is shown as it is and nothing is sent', async () => {
    h.replies.push({ data: { ok: false, error: 'Too many codes. Try again in a few minutes.' }, error: null })
    expect(await sendRewardCode('b1', 'r1')).toEqual({ ok: false, error: 'Too many codes. Try again in a few minutes.' })
    expect(fetchMock).not.toHaveBeenCalled()
  })
  it.each([
    ['gone', { ok: false, reason: 'gone' }, "Couldn't send the code. Try again."],
    ['busy', { ok: false, reason: 'busy' }, 'Too many codes right now. Ask the member to open their points on the table QR.'],
    ['unavailable', { ok: false, reason: 'unavailable' }, "Couldn't send the code. Ask the member to open their points on the table QR."],
    ['not JSON', 'oops', "Couldn't send the code. Ask the member to open their points on the table QR."],
  ])('redeem_send %s', async (_n, body, text) => {
    h.replies.push({ data: { ok: true, redemptionId: 'red1' }, error: null })
    fetchMock.mockReturnValueOnce(reply(body))
    expect(await sendRewardCode('b1', 'r1')).toEqual({ ok: false, error: text })
  })
  it('redeem_send with no reply at all', async () => {
    h.replies.push({ data: { ok: true, redemptionId: 'red1' }, error: null })
    fetchMock.mockReturnValueOnce(Promise.reject(new TypeError('Load failed')))
    expect(await sendRewardCode('b1', 'r1')).toEqual({ ok: false, error: "Couldn't send the code. Ask the member to open their points on the table QR." })
  })
})
