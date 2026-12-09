// Knock-off entries: matching a customer's or supplier's open documents against each other.
// Signs are AutoCount's (checked on the test book 2026-12-09): invoices and purchase returns are debits (+),
// supplier bills and credit notes credits (-); receipts, payments and journals follow the open item's own side.
import { formatCents, toCents } from './journal'

export interface OpenItem {
  docNo: string
  docType: string
  docDate: string
  amount: number
  outstanding: number
  side: 'debit' | 'credit'
}

export interface KoLine extends OpenItem {
  apply: string
  /** Set when AutoCount no longer lists the document as open: nothing is left to knock off. */
  gone?: boolean
}

/** The document types the server will knock off (supabase/functions/autocount/documents.ts KO_SIGN). */
export const KO_TYPES = ['IV', 'PR', 'PI', 'CN', 'JE', 'PV', 'OR']
export const koMatchable = (docType: string) => KO_TYPES.includes(docType)

export interface KoFormState { accNo: string; docDate: string; lines: KoLine[] }

export const emptyKo = (today: string, accNo = ''): KoFormState => ({ accNo, docDate: today, lines: [] })

export const toKoLines = (items: OpenItem[]): KoLine[] => items.map(i => ({ ...i, apply: '' }))

const used = (lines: KoLine[]) => lines.filter(l => l.apply.trim() !== '' && toCents(l.apply) !== 0)

export function koTotals(lines: KoLine[]): { debit: number; credit: number; balanced: boolean } {
  let debit = 0
  let credit = 0
  for (const l of lines) {
    const a = toCents(l.apply) ?? 0
    if (l.side === 'debit') debit += a
    else credit += a
  }
  return { debit, credit, balanced: debit === credit && debit > 0 }
}

export function koProblems(f: KoFormState): string[] {
  const out: string[] = []
  if (!f.accNo.trim()) out.push('Pick a customer or supplier')
  if (!f.docDate) out.push('Pick a date')
  let amountsOk = true
  for (const l of f.lines) {
    const a = toCents(l.apply)
    if (a === null) { out.push(`${l.docNo}: the amount is not a number`); amountsOk = false; continue }
    const open = Math.round(l.outstanding * 100)
    if (a > open) out.push(`${l.docNo}: ${formatCents(a)} is more than the ${formatCents(open)} still open`)
    if (a !== 0 && !koMatchable(l.docType)) out.push(`${l.docNo}: Craft OS cannot knock off this kind of document. Match it in AutoCount`)
  }
  const lines = used(f.lines)
  if (!lines.some(l => l.side === 'debit') || !lines.some(l => l.side === 'credit')) {
    out.push('Enter an amount on at least one debit and one credit')
  } else if (amountsOk) {
    const t = koTotals(lines)
    if (t.debit !== t.credit) out.push(`Debits (${formatCents(t.debit)}) and credits (${formatCents(t.credit)}) differ`)
  }
  return out
}

/** AutoCount's Knock Off input model. docDate, outstanding and side on each line are ours, for showing the draft again. */
export function toKoPayload(f: KoFormState): Record<string, unknown> {
  return {
    master: { accNo: f.accNo.trim(), docDate: f.docDate },
    details: used(f.lines).map(l => {
      const cents = toCents(l.apply) ?? 0
      return {
        docNo: l.docNo, docType: l.docType, knockOffAmount: (l.side === 'debit' ? cents : -cents) / 100,
        docDate: l.docDate, outstanding: l.outstanding,
      }
    }),
  }
}

const str = (v: unknown) => (typeof v === 'string' ? v : '')
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0)

export function fromKoPayload(p: unknown, today: string): KoFormState {
  if (p === null || typeof p !== 'object') return emptyKo(today)
  const o = p as { master?: Record<string, unknown>; details?: unknown }
  const m = o.master ?? {}
  const details = Array.isArray(o.details) ? o.details as Record<string, unknown>[] : []
  return {
    accNo: str(m.accNo), docDate: str(m.docDate).slice(0, 10) || today,
    lines: details.map(d => {
      const a = num(d.knockOffAmount)
      return {
        docNo: str(d.docNo), docType: str(d.docType), docDate: str(d.docDate), amount: a,
        outstanding: Math.max(num(d.outstanding), Math.abs(a)), side: a >= 0 ? 'debit' as const : 'credit' as const,
        apply: Math.abs(a).toFixed(2),
      }
    }),
  }
}

/** Fresh open items with the amounts a draft already holds kept; a held document no longer open is kept with nothing outstanding. */
export function mergeKoLines(current: KoLine[], open: OpenItem[]): KoLine[] {
  const saved = new Map(current.map(l => [`${l.docType}|${l.docNo}`, l.apply]))
  const fresh = open.map(o => ({ ...o, apply: saved.get(`${o.docType}|${o.docNo}`) ?? '' }))
  const gone = current.filter(l => l.apply.trim() && !fresh.some(x => x.docNo === l.docNo && x.docType === l.docType))
    .map(l => ({ ...l, outstanding: 0, gone: true }))
  return [...fresh, ...gone]
}
