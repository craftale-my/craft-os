// src/qr/member/memberApi.ts
/** The member calls of the QR page (spec 2026-11-22-members-phone-points-design.md §5): the Edge Function
 *  `member-auth` for the sign-in code, and the anon RPCs `member_me`, `member_sign_out`, `member_link_table`,
 *  `member_public_settings` (supabase/migration-2026-11-23-members.sql); Craft Rewards (spec
 *  2026-12-09-loyalty-rewards-design.md §5, §6): `member_rewards_list`, `member_redeem_start`,
 *  `member_redeem_cancel`, `member_set_birthday` (supabase/migration-2026-12-09-loyalty-rewards.sql). */
import type { SupabaseClient } from '@supabase/supabase-js'
import { qrClient } from '../qrClient'

/** Why a request or a verify did not go through. `network` = no reply at all. */
export type RequestReason = 'invalid_phone' | 'rate' | 'busy' | 'unavailable' | 'network'
export type VerifyReason = 'wrong' | 'expired' | 'locked' | 'invalid_phone' | 'unavailable' | 'network'
export type RequestReply = { ok: true } | { ok: false; reason: RequestReason }
export type VerifyReply = { ok: true; token: string } | { ok: false; reason: VerifyReason }

/** `reason`: the server sends it only for `bonus` (welcome / returning) and `redeem` / `redeem_return` (the reward's name) */
export interface MemberEntry { at: string; branchName: string | null; points: number; kind: string; reason: string | null }
/** `rewardsEnabled`: false from a server before the rewards SQL; `expiryMonths`: the owner's points expiry, 0 = never
 *  (also 0 from a server before the final rewards fixes) */
export interface MemberMe { phoneMasked: string; points: number; rate: number; rewardsEnabled: boolean; expiryMonths: number; entries: MemberEntry[] }
export interface MemberReward {
  id: string; name: string; kind: 'points' | 'birthday'; pointsCost: number; ready: boolean; missing: number
  slots: { slotNo: number; label: string; capSen: number }[]
}
/** `rewards` holds the birthday reward only while it is due and not yet used; `next`: the cheapest reward the
 *  balance does not cover, null when it covers them all */
export interface MemberRewards {
  enabled: boolean; points: number; rewards: MemberReward[]
  birthday: { set: boolean; day: number | null; month: number | null; due: boolean; used: boolean }
  next: { name: string; missing: number } | null
}
export type RedeemReason = 'off' | 'not_enough' | 'unknown_reward' | 'not_due' | 'network'
export type RedeemStart = { ok: true; code: string; expiresAt: string; rewardName: string; pointsCost: number } | { ok: false; reason: RedeemReason }
export type BirthdayReply = { ok: true } | { ok: false; reason: 'already_set' | 'invalid' }
export interface LinkReply { linked: boolean; phoneMasked: string | null }
/** `welcomePoints` / `rewardsEnabled`: 0 / false from a server before the rewards SQL */
export interface MemberSettings { qrEnabled: boolean; rate: number; welcomePoints: number; rewardsEnabled: boolean }

export interface MemberApi {
  /** `tableToken`: the QR table the guest is at (a code is asked from a live table) */
  requestCode(phone: string, tableToken: string): Promise<RequestReply>
  verifyCode(phone: string, code: string): Promise<VerifyReply>
  /** null: the token names no live member (unknown, expired, deleted) */
  memberMe(token: string): Promise<MemberMe | null>
  memberSignOut(token: string): Promise<void>
  /** null: a dead member token. Links only a guest who has an ordered item on the open bill. */
  memberLinkTable(tableToken: string, memberToken: string, guestId: string): Promise<LinkReply | null>
  memberPublicSettings(): Promise<MemberSettings>
  /** null: a dead member token */
  memberRewards(token: string): Promise<MemberRewards | null>
  /** a new 5-minute code (the member's older codes stop working); null: a dead member token; no reply: `network` */
  redeemStart(token: string, rewardId: string): Promise<RedeemStart | null>
  /** every pending code of the member stops working */
  redeemCancel(token: string): Promise<void>
  /** once per member; null: a dead member token */
  setBirthday(token: string, day: number, month: number): Promise<BirthdayReply | null>
}

const UNEXPECTED = 'Unexpected reply from the server'
const REQUEST_REASONS: readonly string[] = ['invalid_phone', 'rate', 'busy', 'unavailable']
const VERIFY_REASONS: readonly string[] = ['wrong', 'expired', 'locked', 'invalid_phone', 'unavailable']
const REDEEM_REASONS: readonly string[] = ['off', 'not_enough', 'unknown_reward', 'not_due']
const BIRTHDAY_REASONS: readonly string[] = ['already_set', 'invalid']
const intOrNull = (x: unknown): number | null => (typeof x === 'number' && Number.isInteger(x) ? x : null)
const isObj = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x)

/** `url` is the member-auth endpoint, `anonKey` the gateway's key; `fetcher` is injectable for tests. */
export function makeMemberApi(client: SupabaseClient, url: string, anonKey: string, fetcher: typeof fetch = (...a) => fetch(...a)): MemberApi {
  /** the function's JSON reply, 'network' when nothing came back, null for a reply that is not JSON */
  const post = async (body: unknown): Promise<Record<string, unknown> | 'network' | null> => {
    let res: Response
    try {
      res = await fetcher(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', apikey: anonKey, Authorization: `Bearer ${anonKey}` },
        body: JSON.stringify(body),
      })
    } catch { return 'network' }
    try { const j: unknown = await res.json(); return isObj(j) ? j : null } catch { return null }
  }
  const rpc = async (fn: string, args: Record<string, unknown>): Promise<unknown> => {
    const { data, error } = await client.rpc(fn, args)
    if (error) throw new Error(error.message)
    return data
  }
  return {
    async requestCode(phone, tableToken) {
      const j = await post({ action: 'request', phone, table: tableToken })
      if (j === 'network') return { ok: false, reason: 'network' }
      if (j?.ok === true) return { ok: true }
      const r = j?.reason
      return { ok: false, reason: typeof r === 'string' && REQUEST_REASONS.includes(r) ? r as RequestReason : 'unavailable' }
    },
    async verifyCode(phone, code) {
      const j = await post({ action: 'verify', phone, code, device: typeof navigator === 'undefined' ? undefined : navigator.userAgent })
      if (j === 'network') return { ok: false, reason: 'network' }
      if (j?.ok === true && typeof j.token === 'string' && j.token !== '') return { ok: true, token: j.token }
      const r = j?.reason
      return { ok: false, reason: typeof r === 'string' && VERIFY_REASONS.includes(r) ? r as VerifyReason : 'unavailable' }
    },
    async memberMe(token) {
      const d = await rpc('member_me', { p_token: token })
      if (d === null) return null
      if (!isObj(d) || typeof d.phoneMasked !== 'string' || typeof d.points !== 'number') throw new Error(UNEXPECTED)
      const entries = Array.isArray(d.entries) ? d.entries.filter(isObj).map((e) => ({
        at: String(e.at), branchName: typeof e.branchName === 'string' ? e.branchName : null,
        points: Number(e.points) || 0, kind: String(e.kind), reason: typeof e.reason === 'string' ? e.reason : null,
      })) : []
      return { phoneMasked: d.phoneMasked, points: d.points, rate: Number(d.rate) || 0, rewardsEnabled: d.rewardsEnabled === true,
        expiryMonths: Math.max(0, Math.floor(Number(d.expiryMonths) || 0)), entries }
    },
    async memberSignOut(token) { await rpc('member_sign_out', { p_token: token }) },
    async memberLinkTable(tableToken, memberToken, guestId) {
      const d = await rpc('member_link_table', { p_table_token: tableToken, p_guest_id: guestId, p_member_token: memberToken })
      if (d === null) return null
      if (!isObj(d) || typeof d.linked !== 'boolean') throw new Error(UNEXPECTED)
      return { linked: d.linked, phoneMasked: typeof d.phoneMasked === 'string' ? d.phoneMasked : null }
    },
    async memberPublicSettings() {
      const d = await rpc('member_public_settings', {})
      if (!isObj(d) || typeof d.qrEnabled !== 'boolean') throw new Error(UNEXPECTED)
      return { qrEnabled: d.qrEnabled, rate: Number(d.rate) || 0, welcomePoints: Math.max(0, Math.floor(Number(d.welcomePoints) || 0)), rewardsEnabled: d.rewardsEnabled === true }
    },
    async memberRewards(token) {
      const d = await rpc('member_rewards_list', { p_token: token })
      if (d === null) return null
      if (!isObj(d) || typeof d.enabled !== 'boolean' || typeof d.points !== 'number' || !Array.isArray(d.rewards)) throw new Error(UNEXPECTED)
      const rewards: MemberReward[] = d.rewards.map((w) => {
        if (!isObj(w) || typeof w.id !== 'string' || typeof w.name !== 'string' || (w.kind !== 'points' && w.kind !== 'birthday')
          || typeof w.pointsCost !== 'number' || typeof w.ready !== 'boolean' || !Array.isArray(w.slots)) throw new Error(UNEXPECTED)
        const slots = w.slots.map((s) => {
          if (!isObj(s) || typeof s.label !== 'string' || typeof s.capSen !== 'number') throw new Error(UNEXPECTED)
          return { slotNo: Number(s.slotNo) || 0, label: s.label, capSen: s.capSen }
        })
        return { id: w.id, name: w.name, kind: w.kind, pointsCost: w.pointsCost, ready: w.ready, missing: Math.max(0, Number(w.missing) || 0), slots }
      })
      const b = isObj(d.birthday) ? d.birthday : {}
      const n = d.next
      if (n !== null && n !== undefined && (!isObj(n) || typeof n.name !== 'string' || typeof n.missing !== 'number')) throw new Error(UNEXPECTED)
      return {
        enabled: d.enabled, points: d.points, rewards,
        birthday: { set: b.set === true, day: intOrNull(b.day), month: intOrNull(b.month), due: b.due === true, used: b.used === true },
        next: isObj(n) ? { name: n.name as string, missing: n.missing as number } : null,
      }
    },
    async redeemStart(token, rewardId) {
      let d: unknown
      try { d = await rpc('member_redeem_start', { p_token: token, p_reward_id: rewardId }) } catch { return { ok: false, reason: 'network' } }
      if (d === null) return null
      if (isObj(d) && d.ok === true && typeof d.code === 'string' && /^[0-9]{6}$/.test(d.code) && typeof d.expiresAt === 'string'
        && typeof d.rewardName === 'string' && typeof d.pointsCost === 'number') {
        return { ok: true, code: d.code, expiresAt: d.expiresAt, rewardName: d.rewardName, pointsCost: d.pointsCost }
      }
      if (isObj(d) && d.ok === false && typeof d.reason === 'string' && REDEEM_REASONS.includes(d.reason)) return { ok: false, reason: d.reason as RedeemReason }
      throw new Error(UNEXPECTED)
    },
    async redeemCancel(token) { await rpc('member_redeem_cancel', { p_token: token }) },
    async setBirthday(token, day, month) {
      const d = await rpc('member_set_birthday', { p_token: token, p_day: day, p_month: month })
      if (d === null) return null
      if (isObj(d) && d.ok === true) return { ok: true }
      if (isObj(d) && d.ok === false && typeof d.reason === 'string' && BIRTHDAY_REASONS.includes(d.reason)) return { ok: false, reason: d.reason as 'already_set' | 'invalid' }
      throw new Error(UNEXPECTED)
    },
  }
}

/** The page's instance: the endpoint comes from the same project settings as the Supabase client. */
export const memberApi: MemberApi = makeMemberApi(
  qrClient,
  `${import.meta.env.VITE_SUPABASE_URL as string}/functions/v1/member-auth`,
  import.meta.env.VITE_SUPABASE_ANON_KEY as string,
)
