// Who owes what, by how late: the pure part of the Aging page.
import type { AgingRow } from './types'

export const AGING_BUCKETS = ['Not due', '1–30', '31–60', '61–90', 'Over 90'] as const
export type AgingBucket = (typeof AGING_BUCKETS)[number]

const DAY = 86_400_000
const dayNumber = (d: string): number | null => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(d)
  return m ? Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) / DAY : null
}

/** Whole days from `from` to `to` (both YYYY-MM-DD, a time part is ignored); null when either is not a date. */
export function daysBetween(from: string, to: string): number | null {
  const a = dayNumber(from)
  const b = dayNumber(to)
  return a === null || b === null ? null : Math.round(b - a)
}

/** A document with no usable due date is counted as not due rather than guessed at. */
export function bucketOf(dueDate: string, today: string): AgingBucket {
  const late = daysBetween(dueDate, today)
  if (late === null || late <= 0) return 'Not due'
  if (late <= 30) return '1–30'
  if (late <= 60) return '31–60'
  if (late <= 90) return '61–90'
  return 'Over 90'
}

export interface AgingDoc extends AgingRow { bucket: AgingBucket; cents: number }
export interface AgingParty {
  partyCode: string
  partyName: string
  /** Cents per bucket, in AGING_BUCKETS order. */
  buckets: number[]
  total: number
  docs: AgingDoc[]
}
export interface AgingGroups { parties: AgingParty[]; totals: number[]; total: number }

export function groupAging(rows: AgingRow[], today: string): AgingGroups {
  const byParty = new Map<string, AgingParty>()
  const totals = AGING_BUCKETS.map(() => 0)
  for (const r of rows) {
    const cents = Math.round(r.outstanding * 100)
    if (cents <= 0) continue
    const bucket = bucketOf(r.dueDate || r.docDate, today)
    const i = AGING_BUCKETS.indexOf(bucket)
    let p = byParty.get(r.partyCode)
    if (!p) { p = { partyCode: r.partyCode, partyName: r.partyName, buckets: AGING_BUCKETS.map(() => 0), total: 0, docs: [] }; byParty.set(r.partyCode, p) }
    p.buckets[i] += cents
    p.total += cents
    p.docs.push({ ...r, bucket, cents })
    totals[i] += cents
  }
  const parties = [...byParty.values()].sort((a, b) => a.partyCode.localeCompare(b.partyCode))
  // Oldest first, so the worst one leads when a row is opened.
  for (const p of parties) p.docs.sort((a, b) => (a.dueDate || a.docDate).localeCompare(b.dueDate || b.docDate) || a.docNo.localeCompare(b.docNo))
  return { parties, totals, total: totals.reduce((n, c) => n + c, 0) }
}
