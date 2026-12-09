import { describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { makeMemberApi } from './memberApi'

const URL = 'https://x.supabase.co/functions/v1/member-auth'
const reply = (json: unknown) => vi.fn(async () => new Response(JSON.stringify(json), { status: 200 }))
function rpcClient(r: { data?: unknown; error?: { message: string } }) {
  const rpc = vi.fn(async () => ({ data: r.data ?? null, error: r.error ?? null }))
  return { rpc, client: { rpc } as unknown as SupabaseClient }
}
const noRpc = { rpc: vi.fn() } as unknown as SupabaseClient

describe('member-auth calls', () => {
  it('request posts the action, phone and table token with the anon key, and maps ok', async () => {
    const f = reply({ ok: true })
    const api = makeMemberApi(noRpc, URL, 'anon', f as unknown as typeof fetch)
    expect(await api.requestCode('+60123456789', 'TABLETOK')).toEqual({ ok: true })
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe(URL)
    expect(JSON.parse(String(init.body))).toEqual({ action: 'request', phone: '+60123456789', table: 'TABLETOK' })
    expect((init.headers as Record<string, string>).apikey).toBe('anon')
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer anon')
  })
  it.each(['invalid_phone', 'rate', 'busy', 'unavailable'])('request reason %s comes through', async (reason) => {
    const api = makeMemberApi(noRpc, URL, 'anon', reply({ ok: false, reason }) as unknown as typeof fetch)
    expect(await api.requestCode('x', 't')).toEqual({ ok: false, reason })
  })
  it('no reply is network; a 500 or an unknown reason is unavailable', async () => {
    const down = vi.fn(async () => { throw new TypeError('Load failed') })
    expect(await makeMemberApi(noRpc, URL, 'a', down as unknown as typeof fetch).requestCode('x', 't')).toEqual({ ok: false, reason: 'network' })
    expect(await makeMemberApi(noRpc, URL, 'a', down as unknown as typeof fetch).verifyCode('x', '1')).toEqual({ ok: false, reason: 'network' })
    const bad = vi.fn(async () => new Response('oops', { status: 500 }))
    expect(await makeMemberApi(noRpc, URL, 'a', bad as unknown as typeof fetch).requestCode('x', 't')).toEqual({ ok: false, reason: 'unavailable' })
    expect(await makeMemberApi(noRpc, URL, 'a', reply({ ok: false, reason: 'weird' }) as unknown as typeof fetch).verifyCode('x', '1'))
      .toEqual({ ok: false, reason: 'unavailable' })
  })
  it('verify returns the token, or the reason', async () => {
    const f = reply({ ok: true, token: 'tok' })
    expect(await makeMemberApi(noRpc, URL, 'a', f as unknown as typeof fetch).verifyCode('+60123456789', '123456')).toEqual({ ok: true, token: 'tok' })
    const body = JSON.parse(String((f.mock.calls[0] as unknown as [string, RequestInit])[1].body))
    expect(body).toMatchObject({ action: 'verify', phone: '+60123456789', code: '123456' })
    for (const reason of ['wrong', 'expired', 'locked']) {
      expect(await makeMemberApi(noRpc, URL, 'a', reply({ ok: false, reason }) as unknown as typeof fetch).verifyCode('x', '1')).toEqual({ ok: false, reason })
    }
  })
})

describe('member RPCs', () => {
  it('member_me parses, and null stays null', async () => {
    const { rpc, client } = rpcClient({ data: { phoneMasked: '+60 ••• ••6789', points: 120, rate: '1.00', entries: [{ at: '2026-11-22T10:00:00Z', branchName: 'Craft Cafe Cheras', points: 42, kind: 'earn' }] } })
    const me = await makeMemberApi(client, URL, 'a').memberMe('tok')
    expect(rpc).toHaveBeenCalledWith('member_me', { p_token: 'tok' })
    // a server before the rewards SQL: no rewardsEnabled, no reason
    expect(me).toEqual({ phoneMasked: '+60 ••• ••6789', points: 120, rate: 1, rewardsEnabled: false, expiryMonths: 0, entries: [{ at: '2026-11-22T10:00:00Z', branchName: 'Craft Cafe Cheras', points: 42, kind: 'earn', reason: null }] })
    expect(await makeMemberApi(rpcClient({ data: null }).client, URL, 'a').memberMe('tok')).toBeNull()
  })
  it('settings pass welcomePoints and rewardsEnabled', async () => {
    const { client } = rpcClient({ data: { qrEnabled: true, rate: 1, welcomePoints: 30, rewardsEnabled: true } })
    expect(await makeMemberApi(client, URL, 'a').memberPublicSettings()).toEqual({ qrEnabled: true, rate: 1, welcomePoints: 30, rewardsEnabled: true })
  })
  it('member_link_table sends table token, guest id and member token', async () => {
    const { rpc, client } = rpcClient({ data: { linked: false, phoneMasked: '+60 ••• ••1234' } })
    expect(await makeMemberApi(client, URL, 'a').memberLinkTable('T', 'M', 'G')).toEqual({ linked: false, phoneMasked: '+60 ••• ••1234' })
    expect(rpc).toHaveBeenCalledWith('member_link_table', { p_table_token: 'T', p_guest_id: 'G', p_member_token: 'M' })
    expect(await makeMemberApi(rpcClient({ data: null }).client, URL, 'a').memberLinkTable('T', 'M', 'G')).toBeNull()
  })
  it('an RPC error throws; settings parse', async () => {
    await expect(makeMemberApi(rpcClient({ error: { message: 'gone' } }).client, URL, 'a').memberPublicSettings()).rejects.toThrow('gone')
    const { rpc, client } = rpcClient({ data: { qrEnabled: true, rate: 1 } })
    expect(await makeMemberApi(client, URL, 'a').memberPublicSettings()).toEqual({ qrEnabled: true, rate: 1, welcomePoints: 0, rewardsEnabled: false })
    await makeMemberApi(client, URL, 'a').memberSignOut('tok')
    expect(rpc).toHaveBeenLastCalledWith('member_sign_out', { p_token: 'tok' })
  })
})

const rewardsReply = {
  enabled: true, points: 128,
  rewards: [
    { id: 'r1', name: 'RM 3 off a drink', kind: 'points', pointsCost: 50, ready: true, missing: 0, slots: [{ slotNo: 1, label: 'Drink', capSen: 300 }] },
    { id: 'r2', name: 'Any drink', kind: 'points', pointsCost: 150, ready: false, missing: 22, slots: [{ slotNo: 1, label: 'Drink', capSen: 1800 }] },
  ],
  birthday: { set: true, day: 14, month: 3, due: false, used: false },
  next: { name: 'Any drink', missing: 22 },
}

describe('reward RPCs', () => {
  it('member_me passes rewardsEnabled, expiryMonths and each entry\'s reason', async () => {
    const { client } = rpcClient({ data: { phoneMasked: 'm', points: 30, rate: 1, rewardsEnabled: true, expiryMonths: 12,
      entries: [{ at: '2026-12-06T04:00:00Z', branchName: null, points: 30, kind: 'bonus', reason: 'welcome' }] } })
    expect(await makeMemberApi(client, URL, 'a').memberMe('tok')).toEqual({ phoneMasked: 'm', points: 30, rate: 1, rewardsEnabled: true, expiryMonths: 12,
      entries: [{ at: '2026-12-06T04:00:00Z', branchName: null, points: 30, kind: 'bonus', reason: 'welcome' }] })
  })
  it('member_rewards_list parses; null stays null; a malformed reply throws', async () => {
    const { rpc, client } = rpcClient({ data: rewardsReply })
    expect(await makeMemberApi(client, URL, 'a').memberRewards('tok')).toEqual(rewardsReply)
    expect(rpc).toHaveBeenCalledWith('member_rewards_list', { p_token: 'tok' })
    expect(await makeMemberApi(rpcClient({ data: null }).client, URL, 'a').memberRewards('tok')).toBeNull()
    await expect(makeMemberApi(rpcClient({ data: { enabled: 'yes' } }).client, URL, 'a').memberRewards('tok')).rejects.toThrow('Unexpected reply from the server')
    await expect(makeMemberApi(rpcClient({ data: { ...rewardsReply, rewards: 'none' } }).client, URL, 'a').memberRewards('tok')).rejects.toThrow('Unexpected reply from the server')
    // with every reward affordable next is null; a missing birthday reads as not set
    const { client: c2 } = rpcClient({ data: { enabled: false, points: 0, rewards: [], birthday: null, next: null } })
    expect(await makeMemberApi(c2, URL, 'a').memberRewards('tok')).toEqual({ enabled: false, points: 0, rewards: [],
      birthday: { set: false, day: null, month: null, due: false, used: false }, next: null })
  })
  it('member_redeem_start returns the code, or the reason; null for a dead token; no reply is network', async () => {
    const ok = { ok: true, code: '482913', expiresAt: '2026-12-09T10:05:00+00:00', rewardName: 'Any drink', pointsCost: 150 }
    const { rpc, client } = rpcClient({ data: ok })
    expect(await makeMemberApi(client, URL, 'a').redeemStart('tok', 'r2')).toEqual(ok)
    expect(rpc).toHaveBeenCalledWith('member_redeem_start', { p_token: 'tok', p_reward_id: 'r2' })
    for (const reason of ['off', 'not_enough', 'unknown_reward', 'not_due']) {
      expect(await makeMemberApi(rpcClient({ data: { ok: false, reason } }).client, URL, 'a').redeemStart('tok', 'r2')).toEqual({ ok: false, reason })
    }
    expect(await makeMemberApi(rpcClient({ data: null }).client, URL, 'a').redeemStart('tok', 'r2')).toBeNull()
    expect(await makeMemberApi(rpcClient({ error: { message: 'Failed to fetch' } }).client, URL, 'a').redeemStart('tok', 'r2')).toEqual({ ok: false, reason: 'network' })
    await expect(makeMemberApi(rpcClient({ data: { ok: true, code: 482913 } }).client, URL, 'a').redeemStart('tok', 'r2')).rejects.toThrow('Unexpected reply from the server')
    await expect(makeMemberApi(rpcClient({ data: { ok: false, reason: 'weird' } }).client, URL, 'a').redeemStart('tok', 'r2')).rejects.toThrow('Unexpected reply from the server')
  })
  it('member_redeem_cancel sends the token; an error throws', async () => {
    const { rpc, client } = rpcClient({ data: null })
    await makeMemberApi(client, URL, 'a').redeemCancel('tok')
    expect(rpc).toHaveBeenCalledWith('member_redeem_cancel', { p_token: 'tok' })
    await expect(makeMemberApi(rpcClient({ error: { message: 'gone' } }).client, URL, 'a').redeemCancel('tok')).rejects.toThrow('gone')
  })
  it('member_set_birthday sends day and month; ok, the reason, null for a dead token, a malformed reply throws', async () => {
    const { rpc, client } = rpcClient({ data: { ok: true } })
    expect(await makeMemberApi(client, URL, 'a').setBirthday('tok', 14, 3)).toEqual({ ok: true })
    expect(rpc).toHaveBeenCalledWith('member_set_birthday', { p_token: 'tok', p_day: 14, p_month: 3 })
    for (const reason of ['already_set', 'invalid']) {
      expect(await makeMemberApi(rpcClient({ data: { ok: false, reason } }).client, URL, 'a').setBirthday('tok', 31, 2)).toEqual({ ok: false, reason })
    }
    expect(await makeMemberApi(rpcClient({ data: null }).client, URL, 'a').setBirthday('tok', 1, 1)).toBeNull()
    await expect(makeMemberApi(rpcClient({ data: { done: 1 } }).client, URL, 'a').setBirthday('tok', 1, 1)).rejects.toThrow('Unexpected reply from the server')
  })
})
