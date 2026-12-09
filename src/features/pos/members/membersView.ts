// src/features/pos/members/membersView.ts
/** Pure helpers of the Members page: dates, ledger words, and the checks run before the server is asked. */
import type { AdminReward, LedgerEntry, LedgerKind, MemberSettings, ReturningImport, ReturningStats } from './membersApi'

const TZ = 'Asia/Kuala_Lumpur'

/** "23 Nov 2026" (Malaysia time); "—" for none. */
export function dateMy(iso: string | null): string {
  if (!iso) return '—'
  return new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: TZ })
}

/** "23 Nov 2026, 14:05" (Malaysia time). */
export function dateTimeMy(iso: string): string {
  const d = new Date(iso)
  const time = d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: TZ })
  return `${dateMy(iso)}, ${time}`
}

export const KIND_LABEL: Record<LedgerKind, string> = {
  earn: 'Earned', refund: 'Refund', adjust: 'Adjusted', bonus: 'Bonus', redeem: 'Reward', redeem_return: 'Reward returned', expire: 'Expired',
}
/** A ledger kind in words; a kind this page does not know yet is shown as it is. */
export const kindLabel = (kind: string): string => (KIND_LABEL as Record<string, string>)[kind] ?? kind

/** "+42", "−5" (a real minus sign). */
export const signedPoints = (n: number): string => (n > 0 ? `+${n}` : n < 0 ? `−${Math.abs(n)}` : '0')

const BONUS_REASON: Record<string, string> = { welcome: 'Welcome', returning: 'Returning member' }

/** The ledger's "Bill no. / reason" cell: the bill number, the reason, or both. A bonus row's reason (welcome /
 *  returning) is put in words. */
export function billOrReason(e: Pick<LedgerEntry, 'billNo' | 'reason'> & { kind?: string }): string {
  const reason = e.kind === 'bonus' && e.reason ? BONUS_REASON[e.reason] ?? e.reason : e.reason
  return [e.billNo, reason].filter((x): x is string => !!x && x.trim() !== '').join(' · ') || '—'
}

/** The search box keeps digits only (the server does the same; a full number's leading 60 / 0 is dropped there). */
export const searchDigits = (q: string): string => q.replace(/\D/g, '')

export const ADJUST_LIMIT = 100000
/** The server keeps 200 characters of a reason: the field stops there and the check says so. */
export const REASON_MAX = 200

/** Adjust points: a whole number between −100000 and 100000, not 0, and a reason of at most 200 characters.
 *  The error, or the points. */
export function checkAdjust(amount: string, reason: string): { error: string } | { points: number } {
  const t = amount.trim().replace(/^\+/, '').replace(/^−/, '-')
  if (!/^-?\d+$/.test(t)) return { error: 'Enter a whole number of points, like 20 or -20.' }
  const points = Number(t)
  if (points === 0 || Math.abs(points) > ADJUST_LIMIT) return { error: `Enter a number of points between -${ADJUST_LIMIT} and ${ADJUST_LIMIT}, not 0.` }
  if (reason.trim() === '') return { error: 'A reason is required.' }
  if (reason.trim().length > REASON_MAX) return { error: `Keep the reason to ${REASON_MAX} characters.` }
  return { points }
}

/** Settings: points per RM 1 from 0 to 100 (2 decimals), Sign-in codes per day a whole number from 0 to 100000. */
export function checkSettings(rate: string, cap: string): { error: string } | { rate: number; smsDailyCap: number } {
  const r = Number(rate)
  if (rate.trim() === '' || !Number.isFinite(r) || r < 0 || r > 100 || Math.abs(Math.round(r * 100) - r * 100) > 1e-6) {
    return { error: 'Points per RM 1 must be a number from 0 to 100.' }
  }
  const c = Number(cap)
  if (cap.trim() === '' || !Number.isInteger(c) || c < 0 || c > 100000) return { error: 'Sign-in codes per day must be a whole number from 0 to 100000.' }
  return { rate: r, smsDailyCap: c }
}

// ── Craft Rewards ────────────────────────────────────────────────────────────────────────────────

/** Craft Rewards is installed when the settings carry its switch (loyalty spec §9 "Front end before SQL"); false while
 *  the settings are not known yet. */
export const rewardsInstalled = (s: MemberSettings | null): boolean => s !== null && typeof s.rewardsEnabled === 'boolean'

/** member_rewards_save's limits */
export const REWARD_NAME_MAX = 40
export const SLOT_LABEL_MAX = 30
export const REWARD_LIMIT = 100000

/** The editor's fields as typed: points and caps are text (caps in RM). */
export interface SlotDraft { slotNo: number; label: string; cap: string; categoryIds: string[] }
export interface RewardDraft {
  id: string | null; name: string; kind: 'points' | 'birthday'; points: string; sortOrder: number; isActive: boolean; slots: SlotDraft[]
}

/** "18", "18.5", "0.29", ".5" → sen with integer arithmetic only; no comma, sign or "RM". null when not an amount. */
export function capSen(text: string): number | null {
  const m = /^(?:(\d+)(?:\.(\d{1,2}))?|\.(\d{1,2}))$/.exec(text.trim())
  if (!m) return null
  const whole = (m[1] ?? '0').replace(/^0+(?=\d)/, '')
  if (whole.length > 7) return Infinity
  return Number(whole) * 100 + Number((m[2] ?? m[3] ?? '').padEnd(2, '0'))
}

/** sen → the cap box's text: 1800 → "18", 1850 → "18.50". */
export const rmInput = (sen: number): string => (sen % 100 === 0 ? String(sen / 100) : (sen / 100).toFixed(2))
/** sen → "RM 18" / "RM 3.50" (as the QR page words a cap). */
export const rmShort = (sen: number): string => `RM ${rmInput(sen)}`

/** The first thing wrong with a reward, in the form's words, or null. The server checks the same and more. */
export function rewardProblem(d: RewardDraft): string | null {
  const name = d.name.trim()
  if (name === '') return 'Enter a name'
  if (name.length > REWARD_NAME_MAX) return `Keep the name to ${REWARD_NAME_MAX} characters.`
  if (d.kind === 'points') {
    const p = d.points.trim()
    if (!/^\d+$/.test(p) || Number(p) === 0) return 'Enter the points'
    if (Number(p) > REWARD_LIMIT) return 'Enter a smaller number.'
  }
  if (d.kind === 'birthday' && d.slots.length !== 1) return 'The birthday dessert has one item.'
  if (d.slots.length < 1 || d.slots.length > 2) return 'A reward has one or two items.'
  for (const s of d.slots) {
    const label = s.label.trim()
    if (label === '') return 'Enter a label for each item'
    if (label.length > SLOT_LABEL_MAX) return `Keep each label to ${SLOT_LABEL_MAX} characters.`
    const cap = capSen(s.cap)
    if (cap === null || cap <= 0) return 'Enter an amount above RM 0.00'
    if (cap > REWARD_LIMIT) return 'Enter a smaller number.'
    if (s.categoryIds.length === 0) return 'Choose at least one category'
  }
  return null
}

/** The server's shape of a draft that has no problem: trimmed, caps in sen, categories once each. */
export function draftToReward(d: RewardDraft): AdminReward {
  return {
    id: d.id, name: d.name.trim(), kind: d.kind, pointsCost: d.kind === 'birthday' ? 0 : Number(d.points.trim()),
    sortOrder: d.sortOrder, isActive: d.isActive,
    slots: d.slots.map((s, i) => ({ slotNo: i + 1, label: s.label.trim(), capSen: capSen(s.cap) ?? 0, categoryIds: [...new Set(s.categoryIds)] })),
  }
}

export function rewardToDraft(r: AdminReward): RewardDraft {
  return {
    id: r.id, name: r.name, kind: r.kind, points: r.kind === 'birthday' ? '' : String(r.pointsCost), sortOrder: r.sortOrder, isActive: r.isActive,
    slots: r.slots.map((s) => ({ slotNo: s.slotNo, label: s.label, cap: rmInput(s.capSen), categoryIds: [...s.categoryIds] })),
  }
}

/** Add reward: an empty points reward with one item, after the last reward. */
export function newRewardDraft(existing: { sortOrder: number }[]): RewardDraft {
  return {
    id: null, name: '', kind: 'points', points: '', sortOrder: existing.reduce((m, r) => Math.max(m, r.sortOrder), 0) + 1, isActive: true,
    slots: [{ slotNo: 1, label: '', cap: '', categoryIds: [] }],
  }
}

/** member_legacy_import's limit */
export const IMPORT_MAX = 5000

/** An uploaded file: a row with several columns (comma, semicolon or tab) keeps its first, without quotes. */
export const firstColumn = (text: string): string =>
  text.split(/(\r?\n)/).map((row) => (/[,;\t]/.test(row) ? row.split(/[,;\t]/)[0].trim().replace(/^"(.*)"$/, '$1') : row)).join('')

/** A pasted or uploaded list → one entry per line (or comma, semicolon, tab), trimmed, blanks dropped. Duplicates and
 *  numbers the phone rule refuses are left for the server, which counts them. */
export const splitPhones = (text: string): string[] => text.split(/[\r\n,;\t]+/).map((x) => x.trim()).filter((x) => x !== '')

const joinedWords = (n: number) => `${n} ${n === 1 ? 'has' : 'have'} joined`
/** "40 on the list, 1 has joined." */
export const listSummary = (s: ReturningStats): string => `${s.total} on the list, ${joinedWords(s.joined)}.`
/** "1 accepted, 1 not a valid number. 1 on the list, 0 have joined." */
export const importSummary = (r: ReturningImport): string =>
  `${r.accepted} accepted, ${r.refused} ${r.refused === 1 ? 'not a valid number' : 'not valid numbers'}. ${listSummary(r)}`

const wholeIn = (t: string, max: number): number | null => {
  const s = t.trim()
  return /^\d+$/.test(s) && Number(s) <= max ? Number(s) : null
}
/** The reward settings: whole numbers in member_reward_settings_set's ranges, refused with its sentences. */
export function checkRewardSettings(welcome: string, returning: string, months: string):
  { error: string } | { welcomePoints: number; returningPoints: number; expiryMonths: number } {
  const w = wholeIn(welcome, 10000)
  if (w === null) return { error: 'Welcome points must be between 0 and 10000.' }
  const r = wholeIn(returning, 10000)
  if (r === null) return { error: 'Returning member points must be between 0 and 10000.' }
  const m = wholeIn(months, 120)
  if (m === null) return { error: 'Points expire after 0 to 120 months.' }
  return { welcomePoints: w, returningPoints: r, expiryMonths: m }
}

export const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']

/** "14 March", or null when not set. */
export const birthdayText = (day: number | null | undefined, month: number | null | undefined): string | null =>
  day && month ? `${day} ${MONTHS[month - 1]}` : null

/** A day and month that exist in a leap year (29 February is a birthday), as member_birthday_set checks. */
export function birthdayProblem(day: number, month: number): string | null {
  const d = new Date(Date.UTC(2024, month - 1, day))
  return Number.isInteger(day) && Number.isInteger(month) && month >= 1 && month <= 12 && day >= 1 && d.getUTCDate() === day
    ? null : 'That birthday is not a real date.'
}

/** The dialog a settings save needs first: switching Rewards on (which also covers any expiry change in the same save),
 *  or expiry going from 0 (never) to a number of months while Rewards stays on. */
export function settingsConfirm(saved: { rewardsEnabled: boolean; expiryMonths: number }, next: { rewardsEnabled: boolean; expiryMonths: number }):
  { kind: 'rewards_on' } | { kind: 'expiry_on'; months: number } | null {
  if (!saved.rewardsEnabled && next.rewardsEnabled) return { kind: 'rewards_on' }
  if (saved.rewardsEnabled && next.rewardsEnabled && saved.expiryMonths === 0 && next.expiryMonths > 0) return { kind: 'expiry_on', months: next.expiryMonths }
  return null
}
