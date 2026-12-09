// Receipts (OR) and payment vouchers (PV): what the accountant types, the checks before Submit, and the payload.
// supabase/functions/autocount/documents.ts repeats the checks on the server; that copy is the one that counts.
import { formatCents, liveAmount, toCents } from './journal'
import { asObj, asRows, dayOf, numberOf, textOf } from './liveDoc'

export type CashKind = 'receipt' | 'payment'

export interface CashLine { accNo: string; description: string; amount: string; taxCode: string; deptNo: string }
export interface CashMethod { paymentMethod: string; chequeNo: string; amount: string }
/** An open invoice (receipt) or supplier bill (payment) this document pays, in full or in part. */
export interface SettleLine {
  docNo: string; docType: string; docDate: string; outstanding: number; amount: string
  /** Set when AutoCount no longer lists the document as open: nothing is left to settle on it. */
  gone?: boolean
}

export interface CashFormState {
  docDate: string
  /** The customer's or supplier's account when there is one; '' for anyone else. */
  partyCode: string
  dealWith: string
  description: string
  note: string
  lines: CashLine[]
  methods: CashMethod[]
  settle: SettleLine[]
}

/** A payment method as AutoCount defines it: its journal type goes on the document. */
export interface MethodInfo { code: string; journalType: string; acceptChequeNo: boolean }

export const SETTLE_TYPE: Record<CashKind, string> = { receipt: 'IV', payment: 'PI' }
export const CASH_WORDS: Record<CashKind, { one: string; party: string; from: string; settles: string }> = {
  receipt: { one: 'receipt', party: 'Customer', from: 'Received from', settles: 'Invoices this receipt pays' },
  payment: { one: 'payment', party: 'Supplier', from: 'Pay to', settles: 'Bills this payment pays' },
}

export const emptyCashLine = (): CashLine => ({ accNo: '', description: '', amount: '', taxCode: '', deptNo: '' })
export const emptyCashMethod = (): CashMethod => ({ paymentMethod: '', chequeNo: '', amount: '' })

export const emptyCash = (today: string): CashFormState => ({
  docDate: today, partyCode: '', dealWith: '', description: '', note: '',
  lines: [emptyCashLine()], methods: [emptyCashMethod()], settle: [],
})

const lineBlank = (l: CashLine) => !l.accNo.trim() && !l.description.trim() && !l.amount.trim()
const methodBlank = (m: CashMethod) => !m.paymentMethod.trim() && !m.chequeNo.trim() && !m.amount.trim()
const usedLines = (f: CashFormState) => f.lines.filter(l => !lineBlank(l))
const usedMethods = (f: CashFormState) => f.methods.filter(m => !methodBlank(m))
const usedSettle = (f: CashFormState) => f.settle.filter(s => s.amount.trim() !== '' && toCents(s.amount) !== 0)

const sum = (values: string[]) => values.reduce((n, v) => n + (toCents(v) ?? 0), 0)

/** Totals in cents: the lines, the payment methods, what is settled, and the lines on the party's own account. */
export function cashTotals(f: CashFormState) {
  const party = f.partyCode.trim()
  return {
    lines: sum(f.lines.map(l => l.amount)),
    methods: sum(f.methods.map(m => m.amount)),
    settle: sum(f.settle.map(s => s.amount)),
    onParty: party ? sum(f.lines.filter(l => l.accNo.trim() === party).map(l => l.amount)) : 0,
  }
}

export function cashProblems(kind: CashKind, f: CashFormState, methodList: MethodInfo[]): string[] {
  const w = CASH_WORDS[kind]
  const out: string[] = []
  if (!f.docDate) out.push('Pick a date')
  if (!f.dealWith.trim()) out.push(`Say who the ${w.one} is ${kind === 'receipt' ? 'from' : 'to'}`)
  if (f.dealWith.trim().length > 100) out.push('The name is over 100 characters')
  if (!f.description.trim()) out.push('Add a description')
  if (f.description.trim().length > 80) out.push('Description is over 80 characters')

  const lines = usedLines(f)
  let amountsOk = true
  lines.forEach((l, i) => {
    const a = toCents(l.amount)
    if (!l.accNo.trim()) out.push(`Line ${i + 1}: pick an account`)
    if (l.description.trim().length > 100) out.push(`Line ${i + 1}: description is over 100 characters`)
    if (a === null) { out.push(`Line ${i + 1}: the amount is not a number`); amountsOk = false } else if (a === 0) out.push(`Line ${i + 1}: enter an amount`)
  })
  if (lines.length < 1) out.push('Add at least one line')

  const methods = usedMethods(f)
  methods.forEach((m, i) => {
    const a = toCents(m.amount)
    if (!m.paymentMethod.trim()) out.push(`Payment method ${i + 1}: pick a method`)
    if (m.chequeNo.trim().length > 20) out.push(`Payment method ${i + 1}: the cheque number is over 20 characters`)
    if (a === null) { out.push(`Payment method ${i + 1}: the amount is not a number`); amountsOk = false } else if (a === 0) out.push(`Payment method ${i + 1}: enter an amount`)
  })
  if (methods.length < 1) out.push('Add a payment method')
  const firstCode = methods[0]?.paymentMethod.trim()
  if (firstCode && !methodList.find(m => m.code === firstCode)?.journalType.trim()) {
    out.push(`Payment method 1: AutoCount has no journal type for "${firstCode}". Sync master data in Accounts Settings.`)
  }

  f.settle.forEach((s) => {
    const a = toCents(s.amount)
    if (a === null) { out.push(`${s.docNo}: the amount is not a number`); amountsOk = false } else if (a > Math.round(s.outstanding * 100)) {
      out.push(`${s.docNo}: ${formatCents(a)} is more than the ${formatCents(Math.round(s.outstanding * 100))} still open`)
    }
  })

  if (amountsOk) {
    const t = cashTotals(f)
    if (lines.length && methods.length && t.lines !== t.methods) {
      out.push(`Lines (${formatCents(t.lines)}) and payment methods (${formatCents(t.methods)}) differ`)
    }
    if (t.settle > 0 && !f.partyCode.trim()) out.push(`Pick the ${w.party.toLowerCase()} whose ${kind === 'receipt' ? 'invoices' : 'bills'} this pays`)
    if (t.settle > 0 && f.partyCode.trim() && t.settle > t.onParty) {
      out.push(`${formatCents(t.settle)} is settled but only ${formatCents(t.onParty)} is on ${f.partyCode.trim()}`)
    }
  }
  return out
}

/** The stored payload: AutoCount's Cash Book input model plus two fields of ours, partyCode and settle. */
export function toCashPayload(f: CashFormState, methods: MethodInfo[]): Record<string, unknown> {
  const used = usedMethods(f)
  const first = methods.find(m => m.code === used[0]?.paymentMethod.trim())
  const settle = usedSettle(f).map(s => ({ docNo: s.docNo, docType: s.docType, docDate: s.docDate, outstanding: s.outstanding, amount: (toCents(s.amount) ?? 0) / 100 }))
  return {
    partyCode: f.partyCode.trim(),
    master: {
      docDate: f.docDate, currencyCode: 'MYR', currencyRate: 1, journalType: first?.journalType ?? '',
      dealWith: f.dealWith.trim(), description: f.description.trim(), note: f.note.trim(),
    },
    details: usedLines(f).map(l => ({
      accNo: l.accNo.trim(), toAccountRate: 1, description: l.description.trim(), amount: (toCents(l.amount) ?? 0) / 100,
      taxCode: l.taxCode.trim(), deptNo: l.deptNo.trim(), inclusiveTax: false,
    })),
    paymentDetails: used.map(m => ({
      paymentMethod: m.paymentMethod.trim(), chequeNo: m.chequeNo.trim(), paymentAmt: (toCents(m.amount) ?? 0) / 100, toBankRate: 1, bankCharge: 0,
    })),
    ...(settle.length ? { settle } : {}),
    autoFillOption: { taxCode: false, tariffCode: false },
    saveApprove: null,
  }
}

const str = (v: unknown) => (typeof v === 'string' ? v : '')
const amount = (v: unknown) => (typeof v === 'number' && v > 0 ? v.toFixed(2) : '')
const list = (v: unknown) => (Array.isArray(v) ? v as Record<string, unknown>[] : [])

export function fromCashPayload(p: unknown, today: string): CashFormState {
  if (p === null || typeof p !== 'object') return emptyCash(today)
  const o = p as Record<string, unknown>
  const m = (o.master ?? {}) as Record<string, unknown>
  const lines = list(o.details).map(l => ({ accNo: str(l.accNo), description: str(l.description), amount: amount(l.amount), taxCode: str(l.taxCode), deptNo: str(l.deptNo) }))
  const methods = list(o.paymentDetails).map(x => ({ paymentMethod: str(x.paymentMethod), chequeNo: str(x.chequeNo), amount: amount(x.paymentAmt) }))
  return {
    docDate: str(m.docDate).slice(0, 10) || today, partyCode: str(o.partyCode), dealWith: str(m.dealWith),
    description: str(m.description), note: str(m.note),
    lines: lines.length ? lines : [emptyCashLine()],
    methods: methods.length ? methods : [emptyCashMethod()],
    settle: list(o.settle).map(s => ({
      docNo: str(s.docNo), docType: str(s.docType), docDate: str(s.docDate),
      outstanding: typeof s.outstanding === 'number' ? s.outstanding : 0, amount: amount(s.amount),
    })),
  }
}

/**
 * Put fresh open items next to what the draft already settles: saved amounts are kept, new documents start empty.
 * A saved document AutoCount no longer lists is kept with nothing outstanding, so the checks flag it.
 */
export function mergeSettle(kind: CashKind, current: SettleLine[], open: { docNo: string; docType: string; docDate: string; outstanding: number }[]): SettleLine[] {
  const saved = new Map(current.map(s => [s.docNo, s]))
  const fresh = open.filter(o => o.docType === SETTLE_TYPE[kind])
    .map(o => ({ docNo: o.docNo, docType: o.docType, docDate: o.docDate, outstanding: o.outstanding, amount: saved.get(o.docNo)?.amount ?? '' }))
  const gone = current.filter(s => s.amount.trim() && !fresh.some(x => x.docNo === s.docNo)).map(s => ({ ...s, outstanding: 0, gone: true }))
  return [...fresh, ...gone]
}

/**
 * From a document's page: fill that document's settle row with its full outstanding amount, and the first line
 * with the same when it is still empty. Anything else (unknown number, nothing open, an amount already there) is left alone.
 */
export function prefillSettle(f: CashFormState, docNo: string): CashFormState {
  const row = docNo ? f.settle.find(s => s.docNo === docNo) : undefined
  if (!row || row.outstanding <= 0 || row.amount.trim()) return f
  const amount = row.outstanding.toFixed(2)
  const first = f.lines[0]
  const method = f.methods[0]
  return {
    ...f,
    settle: f.settle.map(s => (s === row ? { ...s, amount } : s)),
    lines: first && !first.amount.trim() ? [{ ...first, amount }, ...f.lines.slice(1)] : f.lines,
    methods: method && !method.amount.trim() ? [{ ...method, amount }, ...f.methods.slice(1)] : f.methods,
  }
}

/**
 * The form's state for a receipt or payment as AutoCount holds it, for a change. AutoCount keeps no customer or
 * supplier code on the document, so the party is the first line's account when `partyCodes` (the active list) has it.
 */
export function liveToCash(doc: unknown, today: string, partyCodes: readonly string[] = []): CashFormState {
  const d = asObj(doc)
  const m = asObj(d.master)
  const lines = asRows(d.details).map(l => ({
    accNo: textOf(l, 'accNo'), description: textOf(l, 'description'), amount: liveAmount(numberOf(l, 'amount')),
    taxCode: textOf(l, 'taxCode'), deptNo: textOf(l, 'deptNo'),
  }))
  const methods = asRows(d.paymentDetails).map(x => ({
    paymentMethod: textOf(x, 'paymentMethod'), chequeNo: textOf(x, 'chequeNo'), amount: liveAmount(numberOf(x, 'paymentAmt')),
  }))
  return {
    docDate: dayOf(textOf(m, 'docDate')) || today, partyCode: lines.find(l => partyCodes.includes(l.accNo))?.accNo ?? '',
    dealWith: textOf(m, 'dealWith'), description: textOf(m, 'description'), note: textOf(m, 'note'),
    lines: lines.length ? lines : [emptyCashLine()], methods: methods.length ? methods : [emptyCashMethod()], settle: [],
  }
}
