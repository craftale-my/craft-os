// src/features/pos/members/membersApi.ts
/** Back office → Members (members spec §3 "Owner (back office)"): the RPCs of migration-2026-11-23-members.sql.
 *  Reads need access_settings; adjust, delete, settings and earn problems need an active owner (the server checks). */
import { supabase } from '../../../shared/lib/supabase'

export const PAGE_SIZE = 50

export interface MemberRow { id: string; phone: string; points: number; joinedAt: string; lastVisitAt: string | null }
export interface MemberPage { total: number; rows: MemberRow[] }
export type LedgerKind = 'earn' | 'refund' | 'adjust' | 'bonus' | 'redeem' | 'redeem_return' | 'expire'
export interface LedgerEntry {
  id: string; at: string; kind: LedgerKind; points: number
  billId: string | null; billNo: string | null; branchName: string | null; reason: string | null; staffName: string | null
}
export interface MemberLedger {
  /** birthdayDay / birthdayMonth: Craft Rewards (absent from an older server) */
  member: MemberRow & { deletedAt: string | null; birthdayDay?: number | null; birthdayMonth?: number | null }
  entries: LedgerEntry[]
}
/** rewardsEnabled … expiryMonths: Craft Rewards (migration-2026-12-09-loyalty-rewards.sql) */
export interface MemberSettings {
  rate: number; qrEnabled: boolean; smsDailyCap: number; smsSentToday: number
  rewardsEnabled: boolean; welcomePoints: number; returningPoints: number; expiryMonths: number
}
export interface AdminRewardSlot { slotNo: number; label: string; capSen: number; categoryIds: string[] }
export interface AdminReward {
  id: string | null; name: string; kind: 'points' | 'birthday'; pointsCost: number; sortOrder: number; isActive: boolean; slots: AdminRewardSlot[]
}
export interface ReturningStats { total: number; joined: number }
export interface ReturningImport extends ReturningStats { accepted: number; refused: number }
export interface EarnFailure { id: string; billId: string; billNo: string | null; branchName: string | null; error: string; at: string }

async function call<T>(fn: string, args?: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.rpc(fn, args)
  if (error) throw new Error(error.message)
  return data as T
}

export async function searchMembers(query: string, page: number): Promise<MemberPage> {
  const d = await call<MemberPage | null>('member_search', { p_query: query, p_limit: PAGE_SIZE, p_offset: page * PAGE_SIZE })
  return { total: Number(d?.total ?? 0), rows: d?.rows ?? [] }
}

/** Null when the member is not found. */
export const fetchLedger = (memberId: string) => call<MemberLedger | null>('member_ledger', { p_member_id: memberId })

/** The new balance. */
export async function adjustPoints(memberId: string, points: number, reason: string): Promise<number> {
  const d = await call<{ points: number }>('member_adjust', { p_member_id: memberId, p_points: points, p_reason: reason })
  return Number(d.points)
}

export const deleteMember = (memberId: string) => call<void>('member_delete', { p_member_id: memberId })

export const fetchMemberSettings = () => call<MemberSettings>('member_settings_get')

export const saveMemberSettings = (s: { rate: number; qrEnabled: boolean; smsDailyCap: number }) =>
  call<MemberSettings>('member_settings_set', { p_rate: s.rate, p_qr_enabled: s.qrEnabled, p_sms_daily_cap: s.smsDailyCap })

export async function fetchEarnFailures(): Promise<EarnFailure[]> {
  return (await call<EarnFailure[] | null>('member_earn_failures_list')) ?? []
}

/** Owner: the earn problem is handled; it leaves the list. */
export const resolveEarnFailure = (id: string) => call<void>('member_earn_failure_resolve', { p_id: id })

// ── Craft Rewards (spec 2026-12-09-loyalty-rewards-design.md §5 Owner) ──────────────────────────────

/** Every reward, active or not (access_settings). */
export async function fetchRewards(): Promise<AdminReward[]> {
  return (await call<AdminReward[] | null>('member_rewards_admin_list')) ?? []
}

/** Owner: id null adds a points reward; the birthday reward is only edited. The saved reward. */
export const saveReward = (r: AdminReward) => call<AdminReward>('member_rewards_save', { p_reward: r })

/** Owner: the four reward settings. The whole settings row. */
export const saveRewardSettings = (s: { rewardsEnabled: boolean; welcomePoints: number; returningPoints: number; expiryMonths: number }) =>
  call<MemberSettings>('member_reward_settings_set', {
    p_rewards_enabled: s.rewardsEnabled, p_welcome_points: s.welcomePoints, p_returning_points: s.returningPoints, p_expiry_months: s.expiryMonths,
  })

/** Owner: the returning list (a Feedme member export). accepted = distinct valid numbers in this call, refused = entries
 *  the phone rule refused, total / joined = the whole list. */
export async function importReturning(phones: string[]): Promise<ReturningImport> {
  const d = await call<ReturningImport>('member_legacy_import', { p_phones: phones })
  return { accepted: Number(d.accepted), refused: Number(d.refused), total: Number(d.total), joined: Number(d.joined) }
}

export async function fetchReturningStats(): Promise<ReturningStats> {
  const d = await call<ReturningStats>('member_legacy_stats')
  return { total: Number(d.total), joined: Number(d.joined) }
}

/** Owner: a member's birthday; both null clears it. */
export const setMemberBirthday = (memberId: string, day: number | null, month: number | null) =>
  call<void>('member_birthday_set', { p_member_id: memberId, p_day: day, p_month: month })
