// src/features/pos/order/billReward.ts
/** A member's reward on a bill at the counter (spec 2026-12-09-loyalty-rewards-design.md §5 "Staff (POS)", §6):
 *  pos_bill_rewards / pos_reward_send / pos_reward_apply / pos_reward_remove
 *  (migration-2026-12-09-loyalty-rewards.sql) and the Edge Function member-auth's redeem_send. All need the
 *  till's staff session at the bill's outlet. */
import { supabase } from '../../../shared/lib/supabase'
import { readableError } from '../checkout/rpcResult'

export interface RewardLine { itemId: string; name: string; unitPriceSen: number; offSen: number }
export interface RewardSlot { slotNo: number; label: string; capSen: number; lines: RewardLine[] }
export interface BillRewardOption { id: string; name: string; kind: 'points' | 'birthday'; pointsCost: number; ready: boolean; missing: number; slots: RewardSlot[] }
export interface AppliedReward { redemptionId: string; rewardId: string; rewardName: string; kind: 'points' | 'birthday'; pointsCost: number; amountSen: number }
export interface BillRewards { enabled: boolean; member: { memberId: string; phone: string; points: number } | null; applied: AppliedReward[]; rewards: BillRewardOption[] }
export type RewardResult = { ok: true; points: number } | { ok: false; error: string }

/** A ready reward whose slot has no eligible line on the bill. */
export const NO_LINE = (label: string) => `No ${label.toLowerCase()} on this bill yet.`
/** The bill action's notes: offline, and on a bill without a member (pos_reward_apply's words). */
export const REWARD_OFFLINE = 'Reward needs a connection'
export const ADD_MEMBER_FIRST = 'Add the member first.'

/** redeem_send's reasons, in the cashier's words (spec §9 "WhatsApp send fails"). */
export const SEND_GONE = "Couldn't send the code. Try again."
export const SEND_BUSY = 'Too many codes right now. Ask the member to open their points on the table QR.'
export const SEND_FAILED = "Couldn't send the code. Ask the member to open their points on the table QR."

/** pos_reward_apply's refusals about the code itself (its exact words): the code boxes start again. Any other
 *  refusal means the bill, the member or the reward changed underneath: the dialog reads them again. */
export const CODE_REFUSALS: readonly string[] = [
  'That code is not right.',
  'That code has expired. Ask the member for a new code.',
  'Ask the member for a new code.',
]
export const isCodeRefusal = (error: string): boolean => CODE_REFUSALS.includes(error)
/** pos_reward_apply's answer when the code is right but for another of the member's rewards ("That code is for Any
 *  drink. Pick that reward."; given only for a right code, and no try is counted). Not a code refusal: the dialog goes
 *  back to the rewards with the sentence and keeps the typed code for the reward the cashier picks next. */
export const isOtherRewardCode = (error: string): boolean => /^That code is for .+\. Pick that reward\.$/.test(error)

const UNEXPECTED = 'Unexpected reply from the server'

/** The server's words, or plain words for a request that got no reply (never the browser's "Load failed"). */
function fail(error: { message: string } | null): never {
  throw new Error(readableError(error?.message ?? 'Unknown error'))
}

const isObj = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x)
const arr = (x: unknown): Record<string, unknown>[] => (Array.isArray(x) ? x.filter(isObj) : [])
const kindOf = (x: unknown): 'points' | 'birthday' => (x === 'birthday' ? 'birthday' : 'points')

function parse(data: unknown): BillRewards {
  if (!isObj(data) || typeof data.enabled !== 'boolean') throw new Error(UNEXPECTED)
  const m = isObj(data.member) && typeof data.member.memberId === 'string' && typeof data.member.phone === 'string'
    ? { memberId: data.member.memberId, phone: data.member.phone, points: Number(data.member.points ?? 0) }
    : null
  return {
    enabled: data.enabled,
    member: m,
    applied: arr(data.applied).map((a) => ({
      redemptionId: String(a.redemptionId), rewardId: String(a.rewardId), rewardName: String(a.rewardName ?? ''),
      kind: kindOf(a.kind), pointsCost: Number(a.pointsCost ?? 0), amountSen: Number(a.amountSen ?? 0),
    })),
    rewards: arr(data.rewards).map((r) => ({
      id: String(r.id), name: String(r.name ?? ''), kind: kindOf(r.kind), pointsCost: Number(r.pointsCost ?? 0),
      ready: r.ready === true, missing: Number(r.missing ?? 0),
      slots: arr(r.slots).map((s) => ({
        slotNo: Number(s.slotNo), label: String(s.label ?? ''), capSen: Number(s.capSen ?? 0),
        lines: arr(s.lines).map((l) => ({
          itemId: String(l.itemId), name: String(l.name ?? ''), unitPriceSen: Number(l.unitPriceSen ?? 0), offSen: Number(l.offSen ?? 0),
        })),
      })),
    })),
  }
}

/** The Reward dialog's data: the switch, the bill's member, what is applied, and every reward with its lines. */
export async function fetchBillRewards(billId: string): Promise<BillRewards> {
  const { data, error } = await supabase.rpc('pos_bill_rewards', { p_bill_id: billId })
  if (error) fail(error)
  return parse(data)
}

/** "Send code to WhatsApp": pos_reward_send makes a pending redemption, then member-auth gives it a code and
 *  sends it. A failed send voids that redemption, so every Send asks pos_reward_send for a new one. */
export async function sendRewardCode(billId: string, rewardId: string): Promise<{ ok: true } | { ok: false; error: string }> {
  const { data, error } = await supabase.rpc('pos_reward_send', { p_bill_id: billId, p_reward_id: rewardId })
  if (error) fail(error)
  if (!isObj(data) || typeof data.ok !== 'boolean') throw new Error(UNEXPECTED)
  if (!data.ok) return { ok: false, error: typeof data.error === 'string' && data.error ? data.error : SEND_FAILED }
  if (typeof data.redemptionId !== 'string') throw new Error(UNEXPECTED)
  const key = import.meta.env.VITE_SUPABASE_ANON_KEY as string
  let reply: unknown = null
  try {
    const res = await fetch(`${import.meta.env.VITE_SUPABASE_URL as string}/functions/v1/member-auth`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', apikey: key, Authorization: `Bearer ${key}` },
      body: JSON.stringify({ action: 'redeem_send', redemption: data.redemptionId }),
    })
    reply = await res.json()
  } catch { reply = null }                                    // no reply, or a reply that is not JSON
  if (isObj(reply) && reply.ok === true) return { ok: true }
  const reason = isObj(reply) ? reply.reason : null
  return { ok: false, error: reason === 'gone' ? SEND_GONE : reason === 'busy' ? SEND_BUSY : SEND_FAILED }
}

/** pos_reward_apply: {ok:false, error} for what the cashier can fix (a wrong or expired code keeps its try
 *  count that way); anything else is raised and thrown with the server's words. */
export async function applyReward(billId: string, rewardId: string, itemIds: string[], code: string): Promise<RewardResult> {
  const { data, error } = await supabase.rpc('pos_reward_apply', { p_bill_id: billId, p_reward_id: rewardId, p_item_ids: itemIds, p_code: code })
  if (error) fail(error)
  if (!isObj(data) || typeof data.ok !== 'boolean') throw new Error(UNEXPECTED)
  if (data.ok) return { ok: true, points: Number(data.points ?? 0) }
  return { ok: false, error: typeof data.error === 'string' && data.error ? data.error : 'Not applied' }
}

/** pos_reward_remove: clears the reward's lines and gives the points back (a retry is ok). */
export async function removeReward(billId: string, redemptionId: string): Promise<void> {
  const { error } = await supabase.rpc('pos_reward_remove', { p_bill_id: billId, p_redemption_id: redemptionId })
  if (error) fail(error)
}

/** the line each slot starts on: the only eligible line, else null */
export const preselect = (slots: RewardSlot[]): (string | null)[] =>
  slots.map((s) => (s.lines.length === 1 ? s.lines[0].itemId : null))

/** a reward can be offered now: ready, every slot has a line, and no applied reward of its kind */
export const offerable = (r: BillRewardOption, applied: AppliedReward[]): boolean =>
  r.ready && r.slots.every((s) => s.lines.length > 0) && !applied.some((a) => a.kind === r.kind)
