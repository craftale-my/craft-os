/** Craft Rewards on the QR page (spec 2026-12-09-loyalty-rewards-design.md §5): the words and numbers of the member
 *  sheet's rewards, kept pure so they are tested on their own. */
import type { MemberEntry, MemberReward } from './memberApi'

/** a redeem code lasts this long (member_redeem_start) */
export const CODE_SECONDS = 300

const rm = (sen: number) => (sen % 100 === 0 ? `RM ${sen / 100}` : `RM ${(sen / 100).toFixed(2)}`)

/** The bar to the next reward the balance does not cover (`next` from member_rewards_list). */
export function progress(points: number, next: { name: string; missing: number } | null): { fraction: number; text: string } {
  if (!next) return { fraction: 1, text: 'You can use any reward.' }
  const cost = points + next.missing
  return { fraction: cost > 0 ? Math.max(0, Math.min(1, points / cost)) : 0, text: `${next.missing} pts to ${next.name}` }
}

/** One line under a reward's name, from its slots' caps. */
export function rewardDetail(r: MemberReward): string {
  if (r.kind === 'birthday') return 'With any purchase'
  if (r.slots.length === 2 && r.slots[0].capSen === r.slots[1].capSen) {
    return `${r.slots[0].label} and ${r.slots[1].label.toLowerCase()}, up to ${rm(r.slots[0].capSen)} each`
  }
  return r.slots.map((s) => `Up to ${rm(s.capSen)}`).join(' + ')
}

/** The words of a ledger line between its date and its points. `earn`, `refund`, `adjust` and anything else keep
 *  what the sheet showed before rewards: the outlet's name, or nothing. */
export function entryWords(e: MemberEntry): string {
  if (e.kind === 'bonus') return e.reason === 'returning' ? 'Welcome back bonus' : 'Welcome bonus'
  if (e.kind === 'redeem') return e.reason ?? 'Reward'
  if (e.kind === 'redeem_return') return 'Reward returned'
  if (e.kind === 'expire') return 'Points expired'
  return e.branchName ?? ''
}

/** What a cart earns: whole points on the subtotal in RM (the earn rule floors too). */
export const earnEstimate = (subtotalSen: number, rate: number): number => Math.max(0, Math.floor((subtotalSen / 100) * rate))

export const secondsLeft = (expiresAt: string, nowMs: number): number => Math.max(0, Math.floor((Date.parse(expiresAt) - nowMs) / 1000))

/** The seconds a code shown on this phone has left. The server's expiry counts, but never more than 5:00 from when
 *  the code arrived (a phone clock that is behind), and a phone clock so far ahead that the fresh code reads as
 *  expired on arrival counts 5:00 from arrival. */
export function codeSecondsLeft(expiresAt: string, gotAtMs: number, nowMs: number): number {
  const atArrival = secondsLeft(expiresAt, gotAtMs)
  const total = atArrival > 0 && atArrival <= CODE_SECONDS ? atArrival : CODE_SECONDS
  return Math.max(0, total - Math.floor((nowMs - gotAtMs) / 1000))
}

/** 299 → `4:59` */
export const clock = (s: number): string => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`

export const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'] as const
