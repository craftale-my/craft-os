// A customer's or supplier's statement and the Overview's figures, worked out from AutoCount listings. Pure: the
// function's index.ts reads AutoCount and hands the rows in. All sums are in whole cents.
import { field } from './client.ts'
import type { AgingRow, LedgerDocType } from './documents.ts'

export type Side = 'customer' | 'supplier'

/** The listings a statement reads, per side. Both cash types on both sides: a refund is the other type. */
export const STATEMENT_SOURCES: Record<Side, LedgerDocType[]> = {
  customer: ['invoice', 'credit_note', 'receipt', 'payment', 'journal'],
  supplier: ['purchase_invoice', 'purchase_return', 'payment', 'receipt', 'journal'],
}

const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '')
const num = (v: unknown): number => {
  if (typeof v === 'number' && Number.isFinite(v)) return v
  if (typeof v === 'string' && /^\s*-?\d+(\.\d+)?\s*$/.test(v)) return Number(v)
  return 0
}
const cents = (v: unknown) => Math.round(num(v) * 100)
const amount = (c: number) => c / 100
const DAY_MS = 86_400_000
const dayOf = (d: string) => Date.parse(`${d}T00:00:00Z`)

/** The day n days after (or before) a YYYY-MM-DD day. */
export function addDays(date: string, n: number): string {
  return new Date(dayOf(date) + n * DAY_MS).toISOString().slice(0, 10)
}

const isDay = (d: string) => /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(dayOf(d)) && addDays(d, 0) === d

/** Why a statement period cannot be read, or null. */
export function statementPeriodProblem(from: string, to: string): string | null {
  if (!isDay(from) || !isDay(to)) return 'from and to are dates (YYYY-MM-DD)'
  if (from > to) return 'The period starts after it ends'
  if ((dayOf(to) - dayOf(from)) / DAY_MS + 1 > 366) return 'The period is over 366 days'
  return null
}

/**
 * What the party's open items add up to: the balance today. AutoCount signs an open item's amount from the debit
 * side (invoice +, receipt −) and reports what is knocked off as a positive figure. A customer's balance is what
 * they owe us (debit), a supplier's what we owe them (credit).
 */
export function openBalance(side: Side, rows: readonly unknown[]): number {
  let sum = 0
  for (const row of rows) {
    const a = cents(field(row, 'amount'))
    const left = Math.abs(a) - Math.abs(cents(field(row, 'knockOffAmount')))
    sum += Math.sign(a) * left
  }
  return side === 'customer' ? sum : -sum
}

export interface Movement { date: string; docNo: string; docType: LedgerDocType; description: string; amount: number }

const sameCode = (a: unknown, code: string) => text(a).toUpperCase() === code.trim().toUpperCase()

/** Sum of a document's lines on this account, in cents, by the given line amount. */
function onAccount(row: unknown, code: string, value: (line: unknown) => number): number | null {
  const lines = field(row, 'details')
  let sum = 0
  let any = false
  for (const l of Array.isArray(lines) ? lines : []) {
    if (!sameCode(field(l, 'accNo'), code)) continue
    any = true
    sum += value(l)
  }
  return any ? sum : null
}

/** A trade document's total: the final total (after rounding) when AutoCount sends one, else the net total. */
const tradeTotal = (m: unknown) => {
  const f = field(m, 'finalTotal')
  return f === null || f === undefined || f === '' ? cents(field(m, 'netTotal')) : cents(f)
}

/**
 * How each live document of one listing moves this party's balance (cents; + raises it). A customer's balance is a
 * debit (what they owe us), a supplier's a credit (what we owe them), as in openBalance and the journal rule.
 * Customer: invoice +, credit note −, journal lines on the account debit + credit −. Supplier: purchase invoice +,
 * purchase return −, journal lines on the account credit + debit −.
 * Cash book lines are positive amounts; on the party's account a receipt (OR) line is a credit and a payment (PV)
 * line a debit. So for a customer: receipt − (they paid), payment + (a refund paid to them, debiting their account);
 * for a supplier: payment − (we paid), receipt + (a refund from them). A row whose own docType is the other
 * cash type is left out.
 */
export function movements(side: Side, code: string, docType: LedgerDocType, rows: readonly unknown[]): Movement[] {
  const out: Movement[] = []
  for (const row of rows) {
    const m = field(row, 'master')
    if (field(m, 'cancelled') === true) continue
    let c: number | null = null
    switch (docType) {
      case 'invoice': case 'credit_note':
        if (side === 'customer' && sameCode(field(m, 'debtorCode'), code)) c = tradeTotal(m) * (docType === 'invoice' ? 1 : -1)
        break
      case 'purchase_invoice': case 'purchase_return':
        if (side === 'supplier' && sameCode(field(m, 'creditorCode'), code)) c = tradeTotal(m) * (docType === 'purchase_invoice' ? 1 : -1)
        break
      case 'receipt': case 'payment': {
        const own = text(field(m, 'docType')).toUpperCase()
        if (own && own !== (docType === 'receipt' ? 'OR' : 'PV')) break
        const s = onAccount(row, code, l => cents(field(l, 'amount')))
        if (s === null) break
        const debit = docType === 'payment' ? s : -s
        c = side === 'customer' ? debit : -debit
        break
      }
      case 'journal': {
        const s = onAccount(row, code, l => cents(field(l, 'dr')) - cents(field(l, 'cr')))
        c = s === null ? null : side === 'customer' ? s : -s
        break
      }
    }
    if (c === null || c === 0) continue
    out.push({
      date: text(field(m, 'docDate')).slice(0, 10), docNo: text(field(m, 'docNo')), docType,
      description: text(field(m, 'description')), amount: c,
    })
  }
  return out
}

export interface StatementRow { date: string; docNo: string; docType: LedgerDocType; description: string; debit: number; credit: number; balance: number }
export interface Statement {
  party: { code: string; name: string }; from: string; to: string
  opening: number; rows: StatementRow[]; closing: number; truncated: boolean
}

/**
 * The statement of a period. `open` are the party's open items today; `listings` hold every document from `from`
 * to today. The opening balance is today's balance less everything since `from`, so it needs no history before it.
 */
export function buildStatement(a: {
  side: Side; party: { code: string; name: string }; from: string; to: string
  open: readonly unknown[]; listings: Partial<Record<LedgerDocType, readonly unknown[]>>; truncated: boolean
}): Statement {
  const all = STATEMENT_SOURCES[a.side]
    .flatMap(t => movements(a.side, a.party.code, t, a.listings[t] ?? []))
    .filter(m => m.date >= a.from)
  const since = all.reduce((s, m) => s + m.amount, 0)
  const opening = openBalance(a.side, a.open) - since
  let balance = opening
  const rows = all.filter(m => m.date <= a.to)
    .sort((x, y) => (x.date === y.date ? (x.docNo < y.docNo ? -1 : x.docNo > y.docNo ? 1 : 0) : x.date < y.date ? -1 : 1))
    .map((m) => {
      balance += m.amount
      return {
        date: m.date, docNo: m.docNo, docType: m.docType, description: m.description,
        debit: amount(Math.max(m.amount, 0)), credit: amount(Math.max(-m.amount, 0)), balance: amount(balance),
      }
    })
  return { party: a.party, from: a.from, to: a.to, opening: amount(opening), rows, closing: amount(balance), truncated: a.truncated }
}

/** Per Overview block: its reading hit its cap, so the figure may be lower than the truth. */
export type DashboardTruncated = Record<'sales' | 'receivable' | 'payable' | 'quotations', boolean>

export interface Dashboard {
  asOf: string
  sales: { total: number; days: Array<{ date: string; total: number }>; truncated: boolean }
  receivable: { total: number; overdue: number; count: number; truncated: boolean }
  payable: { total: number; overdue: number; count: number; truncated: boolean }
  quotations: Record<'pending' | 'won' | 'lost', { count: number; total: number }> & { truncated: boolean }
}

function owed(rows: readonly AgingRow[], today: string) {
  let total = 0
  let overdue = 0
  for (const r of rows) {
    const c = cents(r.outstanding)
    total += c
    if (r.dueDate && r.dueDate < today) overdue += c
  }
  return { total: amount(total), overdue: amount(overdue), count: rows.length }
}

/** AutoCount's quotation documentStatus (confirmed on the test book): 0 pending, 1 success, 2 lost. */
const QUOTATION_STATUS: Record<number, 'pending' | 'won' | 'lost'> = { 0: 'pending', 1: 'won', 2: 'lost' }

/**
 * The Overview's figures: live invoices less live credit notes of the 30 days to today by day (every day present), what customers owe us
 * and we owe suppliers (aging rows; overdue = due before today), and live quotations by status.
 */
export function buildDashboard(a: {
  asOf: string; today: string; invoices: readonly unknown[]; creditNotes: readonly unknown[]; quotations: readonly unknown[]
  receivable: readonly AgingRow[]; payable: readonly AgingRow[]; truncated: DashboardTruncated
}): Dashboard {
  const first = addDays(a.today, -29)
  const byDay = new Map<string, number>()
  for (let i = 0; i < 30; i++) byDay.set(addDays(first, i), 0)
  // Sales as AutoCount's home page shows them: invoices less credit notes, each on its own date. A day may go negative.
  for (const [rows, sign] of [[a.invoices, 1], [a.creditNotes, -1]] as const) {
    for (const row of rows) {
      const m = field(row, 'master')
      const date = text(field(m, 'docDate')).slice(0, 10)
      if (field(m, 'cancelled') === true || !byDay.has(date)) continue
      byDay.set(date, (byDay.get(date) ?? 0) + sign * cents(field(m, 'netTotal')))
    }
  }
  const days = [...byDay].map(([date, c]) => ({ date, total: amount(c) }))
  const salesTotal = [...byDay.values()].reduce((s, c) => s + c, 0)

  const q = { pending: { count: 0, total: 0 }, won: { count: 0, total: 0 }, lost: { count: 0, total: 0 } }
  for (const row of a.quotations) {
    const m = field(row, 'master')
    if (field(m, 'cancelled') === true) continue
    const raw = field(m, 'documentStatus')
    const status = raw === null || raw === undefined || raw === '' ? undefined : QUOTATION_STATUS[num(raw)]
    if (!status) continue
    q[status].count++
    q[status].total += cents(field(m, 'netTotal'))
  }
  const quotations = {
    ...Object.fromEntries(Object.entries(q).map(([k, v]) => [k, { count: v.count, total: amount(v.total) }])),
    truncated: a.truncated.quotations,
  } as Dashboard['quotations']

  return {
    asOf: a.asOf,
    sales: { total: amount(salesTotal), days, truncated: a.truncated.sales },
    receivable: { ...owed(a.receivable, a.today), truncated: a.truncated.receivable },
    payable: { ...owed(a.payable, a.today), truncated: a.truncated.payable },
    quotations,
  }
}
