// The journal form: what the accountant types, the checks before Submit, and AutoCount's input model.
// supabase/functions/autocount/documents.ts repeats the checks on the server; that copy is the one that counts.
import { asObj, asRows, dayOf, numberOf, textOf } from './liveDoc'

export interface JournalLine {
  accNo: string
  description: string
  dr: string
  cr: string
  taxCode: string
  deptNo: string
}

export interface JournalFormState {
  docDate: string
  journalType: string
  description: string
  note: string
  lines: JournalLine[]
}

export const emptyLine = (): JournalLine => ({ accNo: '', description: '', dr: '', cr: '', taxCode: '', deptNo: '' })

export const emptyJournal = (today: string): JournalFormState => ({
  docDate: today, journalType: '', description: '', note: '', lines: [emptyLine(), emptyLine()],
})

/** Cents for a typed amount ('' is 0); null when it is not a positive amount with at most 2 decimals. */
export function toCents(s: string): number | null {
  const t = s.replace(/,/g, '').trim()
  if (t === '') return 0
  if (!/^\d+(\.\d{1,2})?$/.test(t)) return null
  return Math.round(Number(t) * 100)
}

export function formatCents(c: number): string {
  return (c / 100).toLocaleString('en-MY', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}

const isBlank = (l: JournalLine) => !l.accNo.trim() && !l.description.trim() && !l.dr.trim() && !l.cr.trim()
const usedLines = (lines: JournalLine[]) => lines.filter(l => !isBlank(l))

export function journalTotals(lines: JournalLine[]): { dr: number; cr: number; balanced: boolean } {
  let dr = 0
  let cr = 0
  for (const l of lines) {
    dr += toCents(l.dr) ?? 0
    cr += toCents(l.cr) ?? 0
  }
  return { dr, cr, balanced: dr === cr && dr > 0 }
}

export function journalProblems(f: JournalFormState): string[] {
  const out: string[] = []
  if (!f.docDate) out.push('Pick a date')
  if (!f.journalType.trim()) out.push('Pick a journal type')
  if (!f.description.trim()) out.push('Add a description')
  if (f.description.trim().length > 80) out.push('Description is over 80 characters')
  const lines = usedLines(f.lines)
  let amountsOk = true
  lines.forEach((l, i) => {
    const d = toCents(l.dr)
    const c = toCents(l.cr)
    if (!l.accNo.trim()) out.push(`Line ${i + 1}: pick an account`)
    if (l.description.trim().length > 100) out.push(`Line ${i + 1}: description is over 100 characters`)
    if (d === null || c === null) { out.push(`Line ${i + 1}: the amount is not a number`); amountsOk = false; return }
    if (d > 0 && c > 0) out.push(`Line ${i + 1}: enter a debit or a credit, not both`)
    else if (d === 0 && c === 0) out.push(`Line ${i + 1}: enter a debit or a credit`)
  })
  if (lines.length < 2) out.push('Add at least two lines')
  if (amountsOk) {
    const t = journalTotals(lines)
    if (t.dr !== t.cr) out.push(`Debits and credits differ by ${formatCents(Math.abs(t.dr - t.cr))}`)
  }
  return out
}

export function toPayload(f: JournalFormState): Record<string, unknown> {
  return {
    master: {
      docDate: f.docDate, currencyCode: 'MYR', currencyRate: 1, journalType: f.journalType.trim(),
      description: f.description.trim(), note: f.note.trim(),
    },
    details: usedLines(f.lines).map(l => ({
      accNo: l.accNo.trim(), toAccountRate: 1, description: l.description.trim(),
      dr: (toCents(l.dr) ?? 0) / 100, cr: (toCents(l.cr) ?? 0) / 100,
      taxCode: l.taxCode.trim(), deptNo: l.deptNo.trim(), inclusiveTax: false,
    })),
    autoFillOption: { taxCode: false, tariffCode: false },
    saveApprove: null,
  }
}

const str = (v: unknown) => (typeof v === 'string' ? v : '')
const amount = (v: unknown) => (typeof v === 'number' && v > 0 ? v.toFixed(2) : '')

export function fromPayload(p: unknown, today: string): JournalFormState {
  if (p === null || typeof p !== 'object') return emptyJournal(today)
  const o = p as { master?: Record<string, unknown>; details?: unknown }
  const m = o.master ?? {}
  const details = Array.isArray(o.details) ? o.details as Record<string, unknown>[] : []
  const lines = details.map(l => ({
    accNo: str(l.accNo), description: str(l.description), dr: amount(l.dr), cr: amount(l.cr),
    taxCode: str(l.taxCode), deptNo: str(l.deptNo),
  }))
  while (lines.length < 2) lines.push(emptyLine())
  return {
    docDate: str(m.docDate).slice(0, 10) || today, journalType: str(m.journalType),
    description: str(m.description), note: str(m.note), lines,
  }
}

/** The form's state for a journal entry as AutoCount holds it, for a change. */
export function liveToJournal(doc: unknown, today: string): JournalFormState {
  const d = asObj(doc)
  const m = asObj(d.master)
  const lines = asRows(d.details).map(l => ({
    accNo: textOf(l, 'accNo'), description: textOf(l, 'description'),
    dr: liveAmount(numberOf(l, 'dr', 'debit')), cr: liveAmount(numberOf(l, 'cr', 'credit')),
    taxCode: textOf(l, 'taxCode'), deptNo: textOf(l, 'deptNo'),
  }))
  while (lines.length < 2) lines.push(emptyLine())
  return {
    docDate: dayOf(textOf(m, 'docDate')) || today, journalType: textOf(m, 'journalType'),
    description: textOf(m, 'description'), note: textOf(m, 'note'), lines,
  }
}

/**
 * A live amount as the form types it: two decimals, or whatever it holds when it has more (the checks then flag it).
 * Zero and nothing are blank; a negative stays, so the checks can flag it rather than the form hiding it.
 */
export function liveAmount(v: number | string | null): string {
  const n = typeof v === 'string' ? (v.trim() === '' ? NaN : Number(v)) : v
  if (n === null || !Number.isFinite(n) || n === 0) return ''
  return Math.abs(n * 100 - Math.round(n * 100)) < 1e-6 ? n.toFixed(2) : String(n)
}
