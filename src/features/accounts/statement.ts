// A customer's or supplier's statement: the pure part of the Statement page and its print page.
import { daysBetween } from './aging'
import { isLedgerType, viewPath } from './docs'
import type { PartySide } from './accountsApi'

/** As the function answers it; money is in ringgit. */
export interface StatementAnswer {
  party: { code: string; name: string }
  from: string
  to: string
  opening: number
  rows: { date: string; docNo: string; docType: string; description: string; debit: number; credit: number; balance: number }[]
  closing: number
  truncated: boolean
}

export interface StatementRow { date: string; docNo: string; docType: string; description: string; debit: number; credit: number; balance: number }
/** Money in cents. */
export interface StatementModel {
  party: { code: string; name: string }
  from: string
  to: string
  opening: number
  rows: StatementRow[]
  closing: number
  truncated: boolean
}

const cents = (n: unknown) => (typeof n === 'number' && Number.isFinite(n) ? Math.round(n * 100) : 0)
const text = (v: unknown) => (typeof v === 'string' ? v : '')

export function toStatementModel(a: StatementAnswer): StatementModel {
  return {
    party: { code: text(a?.party?.code), name: text(a?.party?.name) },
    from: text(a?.from), to: text(a?.to),
    opening: cents(a?.opening),
    rows: (Array.isArray(a?.rows) ? a.rows : []).map(r => ({
      date: text(r.date).slice(0, 10), docNo: text(r.docNo), docType: text(r.docType), description: text(r.description),
      debit: cents(r.debit), credit: cents(r.credit), balance: cents(r.balance),
    })),
    closing: cents(a?.closing),
    truncated: a?.truncated === true,
  }
}

/** The first day of last month through today (YYYY-MM-DD). */
export function defaultPeriod(today: string): { from: string; to: string } {
  const [y, m] = today.split('-').map(Number)
  const py = m === 1 ? y - 1 : y
  const pm = m === 1 ? 12 : m - 1
  return { from: `${py}-${String(pm).padStart(2, '0')}-01`, to: today }
}

/** Mirrors the server's refusals so the person is told before asking. */
export function periodProblem(from: string, to: string): string | null {
  if (!from || !to) return 'Choose both dates'
  const span = daysBetween(from, to)
  if (span === null) return 'Choose both dates'
  if (span < 0) return 'The start date is after the end date'
  if (span > 366) return 'Choose a period of one year or less'
  return null
}

const SEGMENT = { customer: 'customers', supplier: 'suppliers' } as const
export const statementPath = (side: PartySide, code: string) => `/accounts/${SEGMENT[side]}/${encodeURIComponent(code)}/statement`
export const printStatementPath = (side: PartySide, code: string, from: string, to: string) =>
  `/accounts/print/statement/${side}/${encodeURIComponent(code)}?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`

export const statementDocPath = (docType: string, docNo: string): string | null => (isLedgerType(docType) ? viewPath(docType, docNo) : null)

export const TRUNCATED_NOTE = 'This period has more documents than can be read at once; choose a shorter period.'

/** The closing line of a statement: a negative balance is credit held, so it is named and shown without a sign. */
export function closingWords(side: PartySide, closing: number): { label: string; cents: number } {
  if (closing < 0) return { label: side === 'customer' ? 'In credit' : 'Paid in advance', cents: -closing }
  return { label: side === 'customer' ? 'Balance due' : 'Balance we owe', cents: closing }
}
