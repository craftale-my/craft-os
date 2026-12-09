// What differs between AutoCount document types: where each is created, which master field carries
// our reference (push_ref), what is sent, and what we check before sending.
import { field, type AcReply } from './client.ts'

export type DocType =
  | 'receipt' | 'payment' | 'journal' | 'purchase_invoice' | 'quotation' | 'invoice' | 'credit_note' | 'knock_off'
  | 'purchase_order' | 'purchase_return' | 'void' | 'customer' | 'supplier' | 'amend'

/** Types that are a document in AutoCount. A void, change, customer or supplier draft changes one instead (special.ts). */
export type LedgerDocType = Exclude<DocType, 'void' | 'customer' | 'supplier' | 'amend'>

export const DOC: Record<LedgerDocType, { path: string; refField: 'docNo2' | 'ref' | null; cashDocType?: 'OR' | 'PV' }> = {
  journal:          { path: '/journalentry',    refField: 'docNo2' },
  receipt:          { path: '/payment',         refField: 'docNo2', cashDocType: 'OR' },
  payment:          { path: '/payment',         refField: 'docNo2', cashDocType: 'PV' },
  purchase_invoice: { path: '/purchaseinvoice', refField: 'ref' },
  quotation:        { path: '/quotation',       refField: 'ref' },
  invoice:          { path: '/invoice',         refField: 'ref' },
  credit_note:      { path: '/creditnote',      refField: 'ref' },
  knock_off:        { path: '/knockoffentry',   refField: null },   // no reference field on its master
  purchase_order:   { path: '/purchaseorder',   refField: 'ref' },
  purchase_return:  { path: '/purchasereturn',  refField: 'ref' },
}

export const isLedger = (t: DocType): t is LedgerDocType => Object.hasOwn(DOC, t)

/** Document types this build will push: all of them since Plan 4. */
export const PUSHABLE: readonly DocType[] = [
  'journal', 'receipt', 'payment', 'knock_off', 'purchase_invoice', 'quotation', 'invoice', 'credit_note',
  'purchase_order', 'purchase_return', 'void', 'customer', 'supplier', 'amend',
]

type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v)
const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '')
const cents = (v: unknown) => Math.round((typeof v === 'number' && Number.isFinite(v) ? v : 0) * 100)
const money = (c: number) => (c / 100).toFixed(2)
/** More than 2 decimal places. Binary floating-point noise (0.1 + 0.2) is under 0.001 cent and does not count. */
const subCent = (v: unknown) => typeof v === 'number' && Number.isFinite(v) && Math.abs(v * 100 - Math.round(v * 100)) > 0.001

const JOURNAL_MASTER = ['docDate', 'currencyCode', 'currencyRate', 'journalType', 'description', 'note'] as const
const JOURNAL_LINE = ['accNo', 'toAccountRate', 'description', 'dr', 'cr', 'taxCode', 'deptNo', 'inclusiveTax'] as const

const pick = (v: unknown, keys: readonly string[]): Obj => {
  const out: Obj = {}
  if (isObj(v)) for (const k of keys) if (k in v) out[k] = v[k]
  return out
}

/** A journal as sent: only the fields Craft OS sets, so what was approved is all that is posted. */
function journalBody(payload: Obj, pushRef: string): Obj {
  return {
    master: { ...pick(payload.master, JOURNAL_MASTER), docNo: null, docNo2: pushRef },
    details: (Array.isArray(payload.details) ? payload.details : []).map(l => pick(l, JOURNAL_LINE)),
    autoFillOption: { taxCode: false, tariffCode: false },
    saveApprove: null,
  }
}

const CASH_MASTER = ['docDate', 'currencyCode', 'currencyRate', 'journalType', 'dealWith', 'description', 'note'] as const
const CASH_LINE = ['accNo', 'toAccountRate', 'description', 'amount', 'taxCode', 'deptNo', 'inclusiveTax'] as const
const CASH_METHOD = ['paymentMethod', 'chequeNo', 'paymentAmt', 'toBankRate', 'bankCharge'] as const

/** A receipt (OR) or payment voucher (PV) as sent. The payload's `settle` list is ours alone and never sent. */
function cashBody(docType: 'receipt' | 'payment', payload: Obj, pushRef: string): Obj {
  return {
    master: { ...pick(payload.master, CASH_MASTER), docType: DOC[docType].cashDocType, docNo: null, docNo2: pushRef },
    details: (Array.isArray(payload.details) ? payload.details : []).map(l => pick(l, CASH_LINE)),
    paymentDetails: (Array.isArray(payload.paymentDetails) ? payload.paymentDetails : []).map(l => pick(l, CASH_METHOD)),
    autoFillOption: { taxCode: false, tariffCode: false },
    saveApprove: null,
  }
}

/** A knock-off entry as sent. Its master has no reference field: findKnockOff matches it by account and lines. */
function knockOffBody(payload: Obj): Obj {
  return {
    master: { ...pick(payload.master, ['accNo', 'docDate']), docNo: null },
    details: (Array.isArray(payload.details) ? payload.details : []).map(l => pick(l, ['docNo', 'docType', 'knockOffAmount'])),
  }
}

export type TradeType = 'purchase_invoice' | 'quotation' | 'invoice' | 'credit_note' | 'purchase_order' | 'purchase_return'

/** What differs between the purchase and sales documents. Lines are by account; a quotation's and an order's have none. */
const TRADE: Record<TradeType, {
  name: string; party: 'customer' | 'supplier'; code: 'debtorCode' | 'creditorCode'; partyName: 'debtorName' | 'creditorName'
  location: 'salesLocation' | 'purchaseLocation'; codeRequired: boolean; lineAccount: boolean; eInvoice: boolean
  extra: readonly string[]; autoFill: Obj
}> = {
  invoice: {
    name: 'invoice', party: 'customer', code: 'debtorCode', partyName: 'debtorName', location: 'salesLocation',
    codeRequired: true, lineAccount: true, eInvoice: true, extra: [],
    autoFill: { accNo: false, taxCode: false, tariffCode: false, localTotalCost: false },
  },
  credit_note: {
    name: 'credit note', party: 'customer', code: 'debtorCode', partyName: 'debtorName', location: 'salesLocation',
    codeRequired: true, lineAccount: true, eInvoice: true, extra: ['reason', 'ourInvoiceNo'],
    autoFill: { accNo: false, taxCode: false, tariffCode: false, unitCost: false },
  },
  quotation: {
    name: 'quotation', party: 'customer', code: 'debtorCode', partyName: 'debtorName', location: 'salesLocation',
    codeRequired: false, lineAccount: false, eInvoice: false, extra: [],
    autoFill: { taxCode: false },
  },
  purchase_invoice: {
    name: 'purchase invoice', party: 'supplier', code: 'creditorCode', partyName: 'creditorName', location: 'purchaseLocation',
    codeRequired: true, lineAccount: true, eInvoice: false, extra: ['supplierInvoiceNo'],
    autoFill: { accNo: false, taxCode: false, tariffCode: false },
  },
  purchase_order: {
    name: 'purchase order', party: 'supplier', code: 'creditorCode', partyName: 'creditorName', location: 'purchaseLocation',
    codeRequired: true, lineAccount: false, eInvoice: false, extra: [],
    autoFill: { taxCode: false },
  },
  purchase_return: {
    name: 'purchase return', party: 'supplier', code: 'creditorCode', partyName: 'creditorName', location: 'purchaseLocation',
    codeRequired: true, lineAccount: true, eInvoice: false, extra: ['reason', 'supplierInvoiceNo', 'supplierCNNo'],
    autoFill: { accNo: false, taxCode: false, tariffCode: false },
  },
}
const isTrade = (t: DocType): t is TradeType => Object.hasOwn(TRADE, t)

const TRADE_MASTER = ['docDate', 'creditTerm', 'currencyRate', 'description', 'note', 'inclusiveTax'] as const

/** A purchase or sales document as sent: only the fields Craft OS sets. Blank codes go as null, not ''. */
function tradeBody(docType: TradeType, payload: Obj, pushRef: string): Obj {
  const t = TRADE[docType]
  const m = isObj(payload.master) ? payload.master : {}
  const master: Obj = pick(m, [...TRADE_MASTER, t.code, t.partyName, t.location, ...t.extra, ...(t.eInvoice ? ['submitEInvoice'] : [])])
  // Text goes out trimmed and only as text; codes and optional numbers that are blank go as null.
  for (const k of ['docDate', 'creditTerm', 'description', 'note', t.partyName, t.location, 'supplierInvoiceNo', 'reason']) if (k in master) master[k] = text(master[k])
  for (const k of [t.code, 'ourInvoiceNo', 'supplierCNNo']) if (k in master) master[k] = text(master[k]) || null
  if ('inclusiveTax' in master) master.inclusiveTax = false
  return {
    master: { ...master, docNo: null, ref: pushRef },
    details: (Array.isArray(payload.details) ? payload.details : []).map((l) => {
      const line = pick(l, [...(t.lineAccount ? ['accNo'] : []), 'description', 'qty', 'unitPrice', 'taxCode', 'deptNo'])
      for (const k of ['accNo', 'description']) if (k in line) line[k] = text(line[k])
      return { ...line, taxCode: text(line.taxCode) || null, deptNo: text(line.deptNo) || null }
    }),
    autoFillOption: { ...t.autoFill },
    saveApprove: null,
  }
}

/** The payload as sent: our reference in the master, and AutoCount picks the document number. */
export function withPushRef(docType: LedgerDocType, payload: Obj, pushRef: string): Obj {
  if (docType === 'journal') return journalBody(payload, pushRef)
  if (docType === 'receipt' || docType === 'payment') return cashBody(docType, payload, pushRef)
  if (docType === 'knock_off') return knockOffBody(payload)
  return tradeBody(docType, payload, pushRef)
}

function checkJournal(payload: Obj): string | null {
  const master = isObj(payload.master) ? payload.master : {}
  if (!text(master.docDate)) return 'The journal has no date'
  if (!text(master.journalType)) return 'The journal has no journal type'
  if (!text(master.currencyCode)) return 'The journal has no currency'
  if (master.currencyCode !== 'MYR' || master.currencyRate !== 1) return 'The journal must be in MYR at rate 1'
  if (text(master.description).length > 80) return 'The journal description is over 80 characters'
  const lines = Array.isArray(payload.details) ? payload.details : []
  if (lines.length < 2) return 'A journal needs at least two lines'
  let dr = 0
  let cr = 0
  for (const [i, raw] of lines.entries()) {
    const line = isObj(raw) ? raw : {}
    if (!text(line.accNo)) return `Line ${i + 1} has no account`
    if (text(line.description).length > 100) return `Line ${i + 1} description is over 100 characters`
    const d = cents(line.dr)
    const c = cents(line.cr)
    if (d < 0 || c < 0) return `Line ${i + 1} has a negative amount`
    if (d > 0 && c > 0) return `Line ${i + 1} has both a debit and a credit`
    dr += d
    cr += c
  }
  if (dr === 0 && cr === 0) return 'The journal has no amounts'
  if (dr !== cr) return `Debits (${money(dr)}) and credits (${money(cr)}) differ`
  return null
}

/** Document types a receipt may settle (customer invoices) and a payment may settle (supplier bills). */
export const SETTLES: Record<'receipt' | 'payment', string> = { receipt: 'IV', payment: 'PI' }

function checkCash(docType: 'receipt' | 'payment', payload: Obj): string | null {
  const what = docType === 'receipt' ? 'receipt' : 'payment'
  const master = isObj(payload.master) ? payload.master : {}
  if (!text(master.docDate)) return `The ${what} has no date`
  if (!text(master.journalType)) return `The ${what} has no journal type`
  if (master.currencyCode !== 'MYR' || master.currencyRate !== 1) return `The ${what} must be in MYR at rate 1`
  if (!text(master.dealWith)) return `The ${what} does not say who it is ${docType === 'receipt' ? 'from' : 'to'}`
  if (text(master.dealWith).length > 100) return 'The name is over 100 characters'
  if (text(master.description).length > 80) return `The ${what} description is over 80 characters`
  const lines = Array.isArray(payload.details) ? payload.details : []
  if (lines.length < 1) return `The ${what} has no lines`
  let total = 0
  const byAccount = new Map<string, number>()
  for (const [i, raw] of lines.entries()) {
    const line = isObj(raw) ? raw : {}
    if (!text(line.accNo)) return `Line ${i + 1} has no account`
    if (text(line.description).length > 100) return `Line ${i + 1} description is over 100 characters`
    if (subCent(line.amount)) return `Line ${i + 1} has more than 2 decimal places`
    const a = cents(line.amount)
    if (a <= 0) return `Line ${i + 1} has no amount`
    total += a
    byAccount.set(text(line.accNo), (byAccount.get(text(line.accNo)) ?? 0) + a)
  }
  const methods = Array.isArray(payload.paymentDetails) ? payload.paymentDetails : []
  if (methods.length < 1) return `The ${what} has no payment method`
  let paid = 0
  for (const [i, raw] of methods.entries()) {
    const m = isObj(raw) ? raw : {}
    if (!text(m.paymentMethod)) return `Payment method ${i + 1} is not chosen`
    if (text(m.chequeNo).length > 20) return `Payment method ${i + 1}: the cheque number is over 20 characters`
    if (subCent(m.paymentAmt)) return `Payment method ${i + 1} has more than 2 decimal places`
    const a = cents(m.paymentAmt)
    if (a <= 0) return `Payment method ${i + 1} has no amount`
    paid += a
  }
  if (paid !== total) return `The lines (${money(total)}) and the payment methods (${money(paid)}) differ`

  const settle = Array.isArray(payload.settle) ? payload.settle : []
  if (settle.length) {
    const party = text(payload.partyCode)
    if (!party) return 'Settling invoices needs a customer or supplier'
    let settled = 0
    const seen = new Set<string>()
    for (const [i, raw] of settle.entries()) {
      const s = isObj(raw) ? raw : {}
      if (!text(s.docNo)) return `Settlement ${i + 1} has no document number`
      if (s.docType !== SETTLES[docType]) return `Settlement ${i + 1} is not a ${docType === 'receipt' ? 'customer invoice' : 'supplier bill'}`
      if (seen.has(text(s.docNo))) return `Settlement ${i + 1} repeats ${text(s.docNo)}`
      seen.add(text(s.docNo))
      if (subCent(s.amount)) return `Settlement ${i + 1} has more than 2 decimal places`
      const a = cents(s.amount)
      if (a <= 0) return `Settlement ${i + 1} has no amount`
      settled += a
    }
    const onParty = byAccount.get(party) ?? 0
    if (settled > onParty) return `The settlements (${money(settled)}) are more than the amount on ${party} (${money(onParty)})`
  }
  return null
}

/** Sign AutoCount requires per document type in a knock-off: 1 debit only, -1 credit only, 0 either. */
export const KO_SIGN: Record<string, 1 | -1 | 0> = { IV: 1, PR: 1, PI: -1, CN: -1, JE: 0, PV: 0, OR: 0 }

function checkKnockOff(payload: Obj): string | null {
  const master = isObj(payload.master) ? payload.master : {}
  if (!text(master.accNo)) return 'The knock-off has no account'
  if (!text(master.docDate)) return 'The knock-off has no date'
  const lines = Array.isArray(payload.details) ? payload.details : []
  if (lines.length < 2) return 'A knock-off needs at least two documents'
  let debit = 0
  let credit = 0
  const seen = new Set<string>()
  for (const [i, raw] of lines.entries()) {
    const l = isObj(raw) ? raw : {}
    const type = text(l.docType)
    if (!text(l.docNo)) return `Line ${i + 1} has no document number`
    if (!(type in KO_SIGN)) return `Line ${i + 1} has an unknown document type`
    const key = `${type}|${text(l.docNo)}`
    if (seen.has(key)) return `Line ${i + 1} repeats ${text(l.docNo)}`
    seen.add(key)
    if (subCent(l.knockOffAmount)) return `Line ${i + 1} has more than 2 decimal places`
    const a = cents(l.knockOffAmount)
    if (a === 0) return `Line ${i + 1} has no amount`
    if (KO_SIGN[type] !== 0 && Math.sign(a) !== KO_SIGN[type]) return `Line ${i + 1}: ${text(l.docNo)} is on the wrong side`
    if (a > 0) debit += a
    else credit -= a
  }
  if (debit !== credit) return `Debits (${money(debit)}) and credits (${money(credit)}) differ`
  return null
}

/** More than 4 decimal places, with the same tolerance for floating-point noise as subCent. */
const subTenThousandth = (v: number) => Math.abs(v * 10000 - Math.round(v * 10000)) > 0.001

function checkTrade(docType: TradeType, payload: Obj): string | null {
  const t = TRADE[docType]
  const master = isObj(payload.master) ? payload.master : {}
  if (!text(master.docDate)) return `The ${t.name} has no date`
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text(master.docDate))) return `The ${t.name} date is not a date (YYYY-MM-DD)`
  if (master.currencyRate !== 1) return `The ${t.name} must be in MYR at rate 1`
  if (t.codeRequired && !text(master[t.code])) return `The ${t.name} has no ${t.party}`
  if (!text(master[t.partyName])) return `The ${t.name} has no ${t.party} name`
  if (text(master[t.partyName]).length > 100) return 'The name is over 100 characters'
  if (!text(master.creditTerm)) return `The ${t.name} has no credit term`
  if (!text(master[t.location])) return `The ${t.name} has no location`
  if (text(master.description).length > 80) return `The ${t.name} description is over 80 characters`
  if (docType === 'purchase_invoice') {
    if (!text(master.supplierInvoiceNo)) return 'The purchase invoice has no supplier bill number'
    if (text(master.supplierInvoiceNo).length > 50) return 'The supplier bill number is over 50 characters'
  }
  if (docType === 'credit_note') {
    if (!text(master.reason)) return 'The credit note has no reason'
    if (text(master.reason).length > 80) return 'The reason is over 80 characters'
    if (text(master.ourInvoiceNo).length > 50) return 'The invoice number is over 50 characters'
  }
  if (docType === 'purchase_return') {
    if (!text(master.reason)) return 'The purchase return has no reason'
    if (text(master.reason).length > 80) return 'The reason is over 80 characters'
    if (text(master.supplierInvoiceNo).length > 50) return 'The supplier bill number is over 50 characters'
    if (text(master.supplierCNNo).length > 50) return 'The supplier credit note number is over 50 characters'
  }
  if (t.eInvoice && typeof master.submitEInvoice !== 'boolean') return `The ${t.name} does not say whether to submit an e-Invoice`
  if (master.inclusiveTax !== undefined && master.inclusiveTax !== false) return 'Prices that include tax are not supported'
  const lines = Array.isArray(payload.details) ? payload.details : []
  if (lines.length < 1) return `The ${t.name} has no lines`
  for (const [i, raw] of lines.entries()) {
    const line = isObj(raw) ? raw : {}
    if (t.lineAccount && !text(line.accNo)) return `Line ${i + 1} has no account`
    if (!text(line.description)) return `Line ${i + 1} has no description`
    if (text(line.description).length > 100) return `Line ${i + 1} description is over 100 characters`
    const qty = line.qty
    if (typeof qty !== 'number' || !Number.isFinite(qty) || qty <= 0) return `Line ${i + 1} has no quantity`
    if (qty > 1e7) return `Line ${i + 1} quantity is too large`
    if (subTenThousandth(qty)) return `Line ${i + 1} quantity has more than 4 decimal places`
    const price = typeof line.unitPrice === 'number' && Number.isFinite(line.unitPrice) ? line.unitPrice : 0
    if (price < 0) return `Line ${i + 1} has a negative price`
    if (price > 1e9) return `Line ${i + 1} price is too large`
    if (subCent(price)) return `Line ${i + 1} price has more than 2 decimal places`
    // The line amount as AutoCount will round it; price is whole cents, so the product is exact enough to round.
    if (Math.round(qty * Math.round(price * 100)) <= 0) return `Line ${i + 1} has no amount`
  }
  return null
}

/** Why this document must not be sent, or null. The browser runs the same checks; this is the one that counts. */
export function checkPayload(docType: DocType, payload: unknown): string | null {
  if (!isObj(payload)) return 'The document is empty'
  if (docType === 'journal') return checkJournal(payload)
  if (docType === 'receipt' || docType === 'payment') return checkCash(docType, payload)
  if (docType === 'knock_off') return checkKnockOff(payload)
  if (isTrade(docType)) return checkTrade(docType, payload)
  if (docType === 'void') return checkVoid(payload)
  if (docType === 'customer' || docType === 'supplier') return checkParty(payload)
  if (docType === 'amend') return checkAmend(payload)
  return 'This document type cannot be sent'
}

/** What a void draft may void. */
export const VOIDABLE: readonly LedgerDocType[] = [
  'journal', 'receipt', 'payment', 'purchase_invoice', 'quotation', 'invoice', 'credit_note', 'knock_off', 'purchase_order', 'purchase_return',
]

/** A void draft's target, or null when it names none this build can void. */
export function voidTarget(payload: unknown): { docType: LedgerDocType; docNo: string } | null {
  const t = isObj(payload) && isObj(payload.target) ? payload.target : {}
  const docType = VOIDABLE.find(v => v === t.docType)
  const docNo = text(t.docNo)
  return docType && docNo ? { docType, docNo } : null
}

function checkVoid(payload: Obj): string | null {
  if (!voidTarget(payload)) return 'The void has no document'
  const reason = text(payload.voidReason)
  if (!reason) return 'The void has no reason'
  if (reason.length > 300) return 'The void reason is over 300 characters'
  return null
}

/** The optional text of a customer or supplier record, with AutoCount's length limits. */
const PARTY_TEXT: ReadonlyArray<[string, string, number]> = [
  ['registerNo', 'registration number', 25], ['address', 'address', 200], ['postCode', 'postcode', 10],
  ['phone1', 'phone', 25], ['emailAddress', 'email', 255], ['attention', 'attention', 40],
]

function checkParty(payload: Obj): string | null {
  if (payload.mode !== 'create' && payload.mode !== 'edit') return 'The record does not say whether it is new'
  // What the form loaded: the push sends only what this change altered (special.ts).
  if (payload.mode === 'edit' && !isObj(payload.original)) return 'The change does not say what it started from'
  const r = isObj(payload.record) ? payload.record : {}
  if (!text(r.accNo)) return 'The record has no code'
  if (text(r.accNo).length > 12) return 'The code is over 12 characters'
  if (!text(r.companyName)) return 'The record has no name'
  if (text(r.companyName).length > 100) return 'The name is over 100 characters'
  if (!text(r.creditTerm)) return 'The record has no credit term'
  // An edit never sends the currency: the live one stays.
  if (payload.mode === 'create' && r.currencyCode !== 'MYR') return 'The record must be in MYR'
  for (const [k, label, max] of PARTY_TEXT) {
    const v = r[k]
    if (v === undefined || v === null) continue
    if (typeof v !== 'string') return `The ${label} is not text`
    if (v.trim().length > max) return `The ${label} is over ${max} characters`
  }
  if (typeof r.isActive !== 'boolean') return 'The record does not say whether it is active'
  // No tax details: the link stays as it is. An edit sends taxOriginal without tax when the form's tax switch is off.
  if (payload.tax === undefined) return null
  return checkTax(payload)
}

/** A customer or supplier record as sent: the eleven fields Craft OS owns, and nothing else. */
export function partyBody(record: unknown): Obj {
  const r = isObj(record) ? record : {}
  const optional = (k: string) => text(r[k]) || null
  return {
    // AutoCount keeps codes in capitals; the SQL keys the draft's party on the same upper-cased code.
    accNo: text(r.accNo).toUpperCase(),
    companyName: text(r.companyName),
    ...Object.fromEntries(PARTY_TEXT.map(([k]) => [k, optional(k)])),
    currencyCode: text(r.currencyCode),
    creditTerm: text(r.creditTerm),
    isActive: r.isActive === true,
  }
}

/** False when a read of a receipt or payment voucher found the other one: both live under /payment. */
export function isCashDocOf(docType: LedgerDocType, body: unknown): boolean {
  const cash = DOC[docType].cashDocType
  return !cash || text(field(field(body, 'master'), 'docType')) === cash
}

/** The server log line of a status mark. */
export const statusLogLine = (docType: string, docNo: string, status: string, userId: string) =>
  `autocount set_status ${docType} ${docNo} ${status} by ${userId}`

/** Pause between two suppliers' open-item reads: the rate limit is 100 calls a minute. */
export const OPEN_ITEMS_GAP_MS = 150

/**
 * A pause to run before each AutoCount call of one reader: the first call goes at once, every later one waits
 * OPEN_ITEMS_GAP_MS, as readOpenItems does. The rate limit (100 calls a minute) is shared with the push queue.
 */
export function pacer(sleep: (ms: number) => Promise<void>, ms = OPEN_ITEMS_GAP_MS): () => Promise<void> {
  let first = true
  return async () => {
    if (first) { first = false; return }
    await sleep(ms)
  }
}

/**
 * What each party still owes per document, from its open items, one party at a time. A read that is refused or
 * fails ends the reading: what was read is kept and the answer is truncated.
 */
export async function readOpenItems(
  parties: readonly string[], read: (accNo: string) => Promise<AcReply>, sleep: (ms: number) => Promise<void>,
): Promise<{ open: Map<string, number>; truncated: boolean }> {
  const open = new Map<string, number>()
  for (const [i, accNo] of parties.entries()) {
    if (i > 0) await sleep(OPEN_ITEMS_GAP_MS)
    let r: AcReply
    try {
      r = await read(accNo)
    } catch {
      return { open, truncated: true }
    }
    if (r.kind !== 'ok') return { open, truncated: true }
    for (const row of Array.isArray(r.body) ? r.body : []) {
      const docNo = text(field(row, 'docNo'))
      if (!docNo) continue
      const amount = (k: string) => { const v = field(row, k); return typeof v === 'number' && Number.isFinite(v) ? v : 0 }
      open.set(docNo, Math.round((Math.abs(amount('amount')) - Math.abs(amount('knockOffAmount'))) * 100) / 100)
    }
  }
  return { open, truncated: false }
}

/** A number AutoCount may send as a JSON number or a numeric string; anything else is null. */
const numberOrNull = (v: unknown): number | null => {
  if (typeof v === 'number' && Number.isFinite(v)) return v
  if (typeof v === 'string' && /^\s*-?\d+(\.\d+)?\s*$/.test(v)) return Number(v)
  return null
}

/** Types whose documents AutoCount can list the knock-offs of (GET <path>/knockoffdetails). */
export const HAS_KNOCKOFF_DETAILS: readonly LedgerDocType[] = [
  'invoice', 'credit_note', 'journal', 'receipt', 'payment', 'purchase_invoice', 'purchase_return',
]

/** What settled a document, from AutoCount's knock-off details. */
export function settledBy(body: unknown): Array<{ docNo: string; date: string; amount: number }> {
  return (Array.isArray(body) ? body : []).map(r => ({
    docNo: text(field(r, 'knockOffDocNo')), date: text(field(r, 'knockOffDate')).slice(0, 10), amount: numberOrNull(field(r, 'knockOffAmount')) ?? 0,
  })).filter(r => r.docNo)
}

/**
 * Read a listing page by page until a page comes back empty or `max` pages were read. A short page is not the
 * last page (AutoCount's page size is not promised), so only an empty page ends it early. truncated: the last
 * page read was full, so there may be more.
 */
export async function readPages(
  fetchPage: (page: number) => Promise<unknown[]>, max: number, pageSize = 100, pause?: () => Promise<void>,
) {
  const rows: unknown[] = []
  for (let page = 1; page <= max; page++) {
    if (page > 1 && pause) await pause()
    const data = await fetchPage(page)
    if (data.length === 0) return { rows, truncated: false }
    rows.push(...data)
    if (page === max) return { rows, truncated: data.length >= pageSize }
  }
  return { rows, truncated: false }
}

export interface AgingRow {
  partyCode: string; partyName: string; docNo: string; docDate: string; dueDate: string; total: number; outstanding: number
}

/**
 * Invoice (customer) or purchase invoice (supplier) listing rows that are live and not fully paid.
 * AutoCount sends no outstanding amount on a purchase invoice: `open` (document number to amount still owed,
 * read from the supplier's open items) fills it in, and a row it cannot fill is left out.
 */
export function agingRows(side: 'customer' | 'supplier', rows: unknown[], open?: ReadonlyMap<string, number>): AgingRow[] {
  const code = side === 'customer' ? 'debtorCode' : 'creditorCode'
  const name = side === 'customer' ? 'debtorName' : 'creditorName'
  const out: AgingRow[] = []
  for (const row of rows) {
    const m = field(row, 'master')
    if (field(m, 'cancelled') === true) continue
    const docNo = text(field(m, 'docNo'))
    const outstanding = numberOrNull(field(m, 'outstandingAmount')) ?? open?.get(docNo) ?? null
    if (outstanding === null || outstanding <= 0) continue
    out.push({
      partyCode: text(field(m, code)), partyName: text(field(m, name)), docNo,
      docDate: text(field(m, 'docDate')).slice(0, 10), dueDate: text(field(m, 'dueDate')).slice(0, 10),
      total: numberOrNull(field(m, 'netTotal')) ?? numberOrNull(field(m, 'finalTotal')) ?? 0, outstanding,
    })
  }
  return out
}

/** Party codes whose live, not fully paid documents carry no outstanding amount, so their open items must be read. */
export function agingUnknownParties(side: 'customer' | 'supplier', rows: unknown[]): string[] {
  const code = side === 'customer' ? 'debtorCode' : 'creditorCode'
  const out = new Set<string>()
  for (const row of rows) {
    const m = field(row, 'master')
    if (field(m, 'cancelled') === true || numberOrNull(field(m, 'outstandingAmount')) !== null) continue
    if (text(field(m, 'status')).toLowerCase() === 'full payment') continue
    const c = text(field(m, code))
    if (c) out.add(c)
  }
  return [...out]
}

/**
 * AutoCount's documentStatus integers for the status marks. Not documented by AutoCount: to be confirmed on the
 * test book (plan Task 8) before the buttons are used.
 */
// Confirmed on the test book 2026-12-09: quotation 0 Pending, 1 Success, 2 Lost; purchase order 0 Open, 1 Closed.
export const STATUS_CODES = {
  quotation: { pending: 0, success: 1, lost: 2 },
  purchase_order: { pending: 0, closed: 1 },
} as const

/** The body of a status update, or why it cannot be sent. */
export function statusBody(docType: unknown, status: unknown, lostReason?: unknown): { body: Obj } | { error: string } {
  if (docType !== 'quotation' && docType !== 'purchase_order') return { error: 'docType must be quotation or purchase_order' }
  const codes: Record<string, number> = STATUS_CODES[docType]
  if (typeof status !== 'string' || !Object.hasOwn(codes, status)) return { error: `status must be one of: ${Object.keys(codes).join(', ')}` }
  if (status !== 'lost') return { body: { documentStatus: codes[status] } }
  const reason = text(lostReason)
  if (!reason) return { error: 'A lost quotation needs a reason' }
  if (reason.length > 100) return { error: 'The lost reason is over 100 characters' }
  return { body: { documentStatus: codes[status], lostReason: reason } }
}

const API_BASE = 'https://accounting-api.autocountcloud.com'

/** docNo from the created document's link; AutoCount may send it relative (/34225/journalentry?docNo=JV-1). */
export function docNoFromLocation(location: string | null): string | null {
  if (!location) return null
  try {
    const url = new URL(location, API_BASE)
    for (const [k, v] of url.searchParams) if (k.toLowerCase() === 'docno' && v) return v
  } catch {
    // not a URL
  }
  return null
}

/** docNo from a create reply's body, at the top level or under master, whatever the letter case. */
export function docNoFromBody(body: unknown): string | null {
  for (const v of [field(body, 'docNo'), field(field(body, 'master'), 'docNo')]) {
    if (typeof v === 'string' && v.trim()) return v.trim()
  }
  return null
}

/** The lookup's listing search. A knock-off is searched within its own account (it carries no reference). */
export function listingBody(docType: LedgerDocType, page: number, createdFromIso: string, payload?: Obj): Obj {
  const cash = DOC[docType].cashDocType
  const filter: Obj = { createdDate: { from: createdFromIso } }
  if (docType === 'knock_off') {
    const accNo = text(isObj(payload) && isObj(payload.master) ? payload.master.accNo : '')
    if (accNo) filter.accNo = { multiSelect: [accNo] }
  }
  return { page, ...(cash ? { docType: cash } : {}), filter }
}

/** The AutoCount number of the live document that carries pushRef, or null. */
export function findByRef(docType: LedgerDocType, rows: unknown[], pushRef: string): string | null {
  const ref = DOC[docType].refField
  if (!ref) return null
  for (const row of rows) {
    const master = field(row, 'master')
    const theirs = field(master, ref)
    if (typeof theirs !== 'string' || theirs.trim().toLowerCase() !== pushRef.toLowerCase() || field(master, 'cancelled') === true) continue
    const docNo = field(master, 'docNo')
    if (typeof docNo === 'string' && docNo) return docNo
  }
  return null
}

/**
 * False when a listing row does not carry the reference field at all: then "not found" would prove nothing, and
 * the lookup must not conclude the document is absent.
 */
export function rowsCarryRef(docType: LedgerDocType, rows: unknown[]): boolean {
  const ref = DOC[docType].refField
  if (!ref) return true
  return rows.every(row => field(field(row, 'master'), ref) !== undefined)
}

/** A knock-off amount in absolute cents; AutoCount's sign per side is not part of the match. */
const koCents = (v: number) => String(Math.abs(Math.round(v * 100)))
/** Our payload: JSON numbers only (a string amount never matches, as checkKnockOff would refuse it). */
const ownAmount = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? koCents(v) : '?')
/** A live row: AutoCount may send a numeric string ("130.00"); anything unreadable never matches. */
const liveAmount = (v: unknown) => {
  if (typeof v === 'number' && Number.isFinite(v)) return koCents(v)
  if (typeof v === 'string' && /^\s*-?\d+(\.\d+)?\s*$/.test(v)) return koCents(Number(v))
  return '!'
}
const koKey = (docNo: unknown, docType: unknown, amount: string) => `${text(docType)}|${text(docNo)}|${amount}`
const docSet = (lines: unknown[]) => lines.map(l => text(field(l, 'docNo'))).sort().join(';')

/** A live knock-off on our account with exactly our document numbers but other amounts or types: it may be ours. */
export interface Ambiguous { ambiguous: string }

/**
 * The AutoCount number of the live knock-off that has exactly this payload's account and lines, or null.
 * `taken` are knock-off numbers other drafts already own: two identical knock-offs must not share one document.
 * Cancelled rows are skipped, as findByRef does. When no row matches but a live, untaken row on the account settles
 * exactly our documents with other amounts or types, the answer is { ambiguous }: a person must look, because
 * sending again could settle the same documents twice.
 */
export function findKnockOff(rows: unknown[], payload: Obj, taken: readonly string[]): string | Ambiguous | null {
  const master = isObj(payload.master) ? payload.master : {}
  const ours = Array.isArray(payload.details) ? payload.details : []
  const want = ours.map(l => koKey(field(l, 'docNo'), field(l, 'docType'), ownAmount(field(l, 'knockOffAmount')))).sort().join(';')
  if (!want) return null
  const wantDocs = docSet(ours)
  let near: string | null = null
  for (const row of rows) {
    const m = field(row, 'master')
    const docNo = field(m, 'docNo')
    if (typeof docNo !== 'string' || !docNo || taken.includes(docNo)) continue
    if (field(m, 'cancelled') === true) continue
    if (text(field(m, 'accNo')) !== text(master.accNo)) continue
    const lines = field(row, 'details')
    const theirs = Array.isArray(lines) ? lines : []
    const have = theirs
      .map(l => koKey(field(l, 'docNo'), field(l, 'sourceType') ?? field(l, 'docType'), liveAmount(field(l, 'knockOffAmount')))).sort().join(';')
    if (have === want) return docNo
    if (near === null && docSet(theirs) === wantDocs) near = docNo
  }
  return near === null ? null : { ambiguous: near }
}

/** The live document a draft became: by reference, or for a knock-off by account and lines. */
export function findLive(
  docType: LedgerDocType, rows: unknown[], pushRef: string, payload: Obj, taken: readonly string[],
): string | Ambiguous | null {
  return docType === 'knock_off' ? findKnockOff(rows, payload, taken) : findByRef(docType, rows, pushRef)
}

// ── A change to a posted document ───────────────────────────────────────────

/** What a change draft may change: every document with a void except a knock-off, which is only ever deleted. */
export const AMENDABLE: readonly LedgerDocType[] = [
  'journal', 'receipt', 'payment', 'purchase_invoice', 'quotation', 'invoice', 'credit_note', 'purchase_order', 'purchase_return',
]

/** A change draft's target, or null when it names none this build can change. */
export function amendTarget(payload: unknown): { docType: LedgerDocType; docNo: string } | null {
  const t = isObj(payload) && isObj(payload.target) ? payload.target : {}
  const docType = AMENDABLE.find(v => v === t.docType)
  const docNo = text(t.docNo)
  return docType && docNo ? { docType, docNo } : null
}

function checkAmend(payload: Obj): string | null {
  const target = amendTarget(payload)
  if (!target) return 'The change has no document'
  if (!text(payload.basis)) return 'The change does not say what it started from'
  if (!isObj(payload.record)) return 'The change has no record'
  const settle = payload.record.settle
  if ((target.docType === 'receipt' || target.docType === 'payment') && settle !== undefined && !(Array.isArray(settle) && settle.length === 0)) {
    return 'A change cannot settle documents; use Open Items'
  }
  return checkPayload(target.docType, payload.record)
}

type Canon = { master: Obj; details: Obj[]; paymentDetails?: Obj[] }
type Kind = 'text' | 'code' | 'date' | 'money' | 'qty' | 'bool'

const numberOf = (v: unknown): number => {
  if (typeof v === 'number' && Number.isFinite(v)) return v
  if (typeof v === 'string' && /^\s*-?\d+(\.\d+)?\s*$/.test(v)) return Number(v)
  return 0
}

function canonValue(kind: Kind, v: unknown): unknown {
  switch (kind) {
    case 'text': return typeof v === 'string' ? v.trim() : typeof v === 'number' ? String(v) : ''
    case 'code': return (typeof v === 'string' ? v.trim() : '').toUpperCase()
    case 'date': return text(v).slice(0, 10)
    case 'money': return (Math.round(numberOf(v) * 100) / 100).toFixed(2)
    case 'qty': return (Math.round(numberOf(v) * 10000) / 10000).toFixed(4)
    case 'bool': return v === true
  }
}

const canonRow = (row: unknown, spec: ReadonlyArray<[string, Kind]>): Obj =>
  Object.fromEntries(spec.map(([k, kind]) => [k, canonValue(kind, field(row, k))]))
const canonRows = (rows: unknown, spec: ReadonlyArray<[string, Kind]>): Obj[] =>
  (Array.isArray(rows) ? rows : []).map(r => canonRow(r, spec))

/**
 * The fields of each document type that Craft OS's forms own, on AutoCount's names, in a fixed order. A field left
 * out here is one a change would not see: a change that only touched it would be taken as already done.
 */
function canonSpec(docType: LedgerDocType): { master: Array<[string, Kind]>; details: Array<[string, Kind]>; paymentDetails?: Array<[string, Kind]> } {
  if (docType === 'journal') {
    return {
      master: [['docDate', 'date'], ['journalType', 'code'], ['description', 'text'], ['note', 'text']],
      details: [['accNo', 'code'], ['description', 'text'], ['dr', 'money'], ['cr', 'money'], ['taxCode', 'code'], ['deptNo', 'code']],
    }
  }
  if (docType === 'receipt' || docType === 'payment') {
    // The cash book's journal type follows from its payment method, which is compared.
    return {
      master: [['docDate', 'date'], ['dealWith', 'text'], ['description', 'text'], ['note', 'text']],
      details: [['accNo', 'code'], ['description', 'text'], ['amount', 'money'], ['taxCode', 'code'], ['deptNo', 'code']],
      paymentDetails: [['paymentMethod', 'code'], ['chequeNo', 'text'], ['paymentAmt', 'money'], ['bankCharge', 'money']],
    }
  }
  if (!isTrade(docType)) throw new Error(`${docType} cannot be changed`)
  const t = TRADE[docType]
  // submitEInvoice is an instruction at creation, not part of the document, so it is not compared.
  return {
    master: [
      ['docDate', 'date'], [t.code, 'code'], [t.partyName, 'text'], ['creditTerm', 'text'], [t.location, 'text'],
      ['description', 'text'], ['note', 'text'], ['inclusiveTax', 'bool'], ...t.extra.map((k): [string, Kind] => [k, 'text']),
    ],
    details: [...(t.lineAccount ? [['accNo', 'code'] as [string, Kind]] : []),
      ['description', 'text'], ['qty', 'qty'], ['unitPrice', 'qty'], ['taxCode', 'code'], ['deptNo', 'code']],
  }
}

/**
 * Only what our forms own of a document, the same whether it is the live document (as AutoCount's GET returns it,
 * camelCase or PascalCase) or the body we would send for a draft of that type: compare canonical(type, live) with
 * canonical(type, withPushRef(type, record, ref)). Text trimmed, null and missing as '', money to 2 decimals,
 * quantity and unit price to 4, dates as YYYY-MM-DD, lines in order.
 */
export function canonical(docType: LedgerDocType, doc: unknown): Canon {
  const spec = canonSpec(docType)
  const out: Canon = { master: canonRow(field(doc, 'master'), spec.master), details: canonRows(field(doc, 'details'), spec.details) }
  if (spec.paymentDetails) out.paymentDetails = canonRows(field(doc, 'paymentDetails'), spec.paymentDetails)
  return out
}

/**
 * Keys AutoCount changes on a document without anyone changing it (what is still owed after a knock-off, when it was
 * last touched, its payment status text). Left out of the fingerprint at any depth, whatever their letter case.
 * documentStatus is not here: a quotation won or lost, or an order closed, is a change.
 */
export const VOLATILE_KEYS: readonly string[] = [
  'lastModified', 'lastModifiedUserID', 'lastModifiedTime', 'lastUpdate', 'lastUpdated',
  'outstandingAmount', 'outstanding', 'localOutstandingAmount', 'status', 'knockOffAmount', 'paidAmount',
]

const hasKey = (list: readonly string[], key: string) => list.some(k => k.toLowerCase() === key.toLowerCase())

/** A value with object keys sorted and volatile keys left out, at every depth. */
function stable(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(stable)
  if (!isObj(v)) return v === undefined ? null : v
  return Object.fromEntries(Object.keys(v).filter(k => !hasKey(VOLATILE_KEYS, k)).sort().map(k => [k, stable(v[k])]))
}

/**
 * Hex SHA-256 of the whole live document (master, lines, payment methods), keys sorted, volatile keys left out:
 * what a change started from. Any field, owned by our forms or not, changes it. `docType` is kept for the callers.
 */
export async function fingerprint(_docType: LedgerDocType, doc: unknown): Promise<string> {
  const whole = { master: stable(field(doc, 'master')), details: stable(field(doc, 'details')), paymentDetails: stable(field(doc, 'paymentDetails')) }
  const bytes = new TextEncoder().encode(JSON.stringify(whole))
  const hash = await crypto.subtle.digest('SHA-256', bytes)
  return [...new Uint8Array(hash)].map(b => b.toString(16).padStart(2, '0')).join('')
}

/**
 * Keys removed from the master and the lines of a change before it is sent: computed fields AutoCount refuses on a
 * PUT. Empty until a live test shows one (case ignored).
 */
export const PUT_DROP_KEYS: readonly string[] = []

const objOf = (v: unknown): Obj => (isObj(v) ? v : {})
const dropKeys = (o: Obj): Obj => Object.fromEntries(Object.entries(o).filter(([k]) => !hasKey(PUT_DROP_KEYS, k)))

/** base with over laid on it; a key of over replaces base's key of any letter case. */
function lay(base: Obj, over: Obj): Obj {
  const out: Obj = { ...base }
  for (const [k, v] of Object.entries(over)) {
    for (const b of Object.keys(out)) if (b !== k && b.toLowerCase() === k.toLowerCase()) delete out[b]
    out[k] = v
  }
  return out
}

/** Our lines over the live ones, one by one, when there are as many; otherwise our lines alone. */
function layLines(live: unknown, ours: unknown): Obj[] {
  const theirs = Array.isArray(live) ? live : []
  const mine = (Array.isArray(ours) ? ours : []).map(objOf)
  return (mine.length === theirs.length ? mine.map((l, i) => lay(objOf(theirs[i]), l)) : mine).map(dropKeys)
}

/**
 * The body of a change (PUT): the live document with our fields laid over it, so what our forms do not own stays as
 * AutoCount holds it. Master: live then ours. Lines and payment methods: line by line when their number is
 * unchanged, else ours alone. PUT_DROP_KEYS are removed from the master and the lines. Pure.
 */
export function amendBody(live: unknown, ours: Obj): Obj {
  const out: Obj = { ...ours, master: dropKeys(lay(objOf(field(live, 'master')), objOf(ours.master))), details: layLines(field(live, 'details'), ours.details) }
  if ('paymentDetails' in ours) out.paymentDetails = layLines(field(live, 'paymentDetails'), ours.paymentDetails)
  return out
}

const BLANK: Record<Kind, unknown> = { text: null, code: null, date: null, money: 0, qty: 0, bool: false }

/** Write a blank for every owned field a row leaves out, so a change never keeps the live value by accident. */
function fillRow(row: unknown, spec: ReadonlyArray<[string, Kind]>): Obj {
  const out: Obj = { ...objOf(row) }
  for (const [k, kind] of spec) if (field(out, k) === undefined) out[k] = BLANK[kind]
  return out
}

/**
 * A body with every field our forms own present (blank when the record left it out): laid over the live document,
 * it can then only send what the approver saw. Its canonical form is unchanged.
 */
export function fillOwned(docType: LedgerDocType, body: Obj): Obj {
  const spec = canonSpec(docType)
  const out: Obj = { ...body, master: fillRow(body.master, spec.master), details: (Array.isArray(body.details) ? body.details : []).map(l => fillRow(l, spec.details)) }
  if (spec.paymentDetails && 'paymentDetails' in body) {
    out.paymentDetails = (Array.isArray(body.paymentDetails) ? body.paymentDetails : []).map(l => fillRow(l, spec.paymentDetails!))
  }
  return out
}

// ── Tax details (an AutoCount tax entity) ───────────────────────────────────

/** The tax details a customer or supplier form carries, on AutoCount's tax entity names. */
export const TAX_KEYS = [
  'name', 'tin', 'businessRegistrationNumber', 'sstRegistrationNumber', 'identityType', 'identityNo',
  'address', 'postCode', 'city', 'stateCode', 'countryCode', 'phone', 'emailAddress',
] as const

/** Label and AutoCount's length limit of each, and the six AutoCount's own form requires. */
export const TAX_FIELDS: Record<typeof TAX_KEYS[number], { label: string; max: number; required?: boolean }> = {
  name: { label: 'name', max: 100, required: true },
  tin: { label: 'TIN', max: 20, required: true },
  businessRegistrationNumber: { label: 'business registration number', max: 20 },
  sstRegistrationNumber: { label: 'SST number', max: 17 },
  identityType: { label: 'identity type', max: 8 },
  identityNo: { label: 'identity number', max: 30 },
  address: { label: 'address', max: 200, required: true },
  postCode: { label: 'post code', max: 10, required: true },
  city: { label: 'city', max: 50, required: true },
  stateCode: { label: 'state', max: 50 },
  countryCode: { label: 'country', max: 3 },
  phone: { label: 'phone', max: 25, required: true },
  emailAddress: { label: 'email', max: 255, required: true },
}

function checkTax(payload: Obj): string | null {
  const tax = payload.tax
  if (!isObj(tax)) return 'The tax details are not a record'
  if (payload.taxOriginal !== undefined && !isObj(payload.taxOriginal)) return 'The tax details do not say what they started from'
  for (const k of TAX_KEYS) {
    const { label, max, required } = TAX_FIELDS[k]
    const v = tax[k]
    if (v !== undefined && v !== null && typeof v !== 'string') return `The tax ${label} is not text`
    if (required && !text(v)) return `The tax details have no ${label}`
    if (text(v).length > max) return `The tax ${label} is over ${max} characters`
  }
  if (text(tax.stateCode) && !/^\d{2}$/.test(text(tax.stateCode))) return 'The tax state is not a state code'
  // The link text is TIN:<tin>: a new TIN would be another entity, and other customers may link the old one.
  if (isObj(payload.taxOriginal) && text(payload.taxOriginal.tin).toLowerCase() !== text(tax.tin).toLowerCase()) {
    return 'The TIN of existing tax details cannot be changed here. Change it in AutoCount.'
  }
  return null
}

/**
 * The text a customer or supplier record's `taxEntity` holds to link a tax entity: `TIN:<tin>` (verified on a live
 * book, e.g. `TIN:C12345678900`). Empty when the entity has no TIN.
 */
export function taxEntityLink(entity: unknown): string {
  const tin = text(field(entity, 'tin'))
  return tin ? `TIN:${tin}` : ''
}

/** Whether a tax entity (a listing row or a full record) is the one a party's `taxEntity` text names. */
export function linksToTaxEntity(entity: unknown, link: string): boolean {
  const want = link.trim().toLowerCase()
  if (!want) return false
  const id = field(entity, 'taxEntityId')
  const mine = taxEntityLink(entity).toLowerCase()
  return (mine !== '' && mine === want) || (id !== undefined && id !== null && String(id).trim().toLowerCase() === want)
}

/** An entity with the same TIN as these details. */
export function taxEntityMatching(rows: readonly unknown[], tax: unknown): unknown {
  const tin = text(field(tax, 'tin')).toLowerCase()
  if (!tin) return undefined
  return rows.find(r => text(field(r, 'tin')).toLowerCase() === tin)
}

/**
 * Labels of the tax fields where an entity (full record, any letter case) and these details differ, compared as
 * they would be created (taxCreateBody): text trimmed, case ignored, blank and null alike.
 */
export function taxDifferences(entity: unknown, tax: unknown): string[] {
  const mine = taxCreateBody(tax)
  const same = (v: unknown) => (typeof v === 'string' ? v.trim().toLowerCase() : v === null || v === undefined ? '' : String(v).toLowerCase())
  return TAX_KEYS.filter(k => same(field(entity, k)) !== same(mine[k])).map(k => TAX_FIELDS[k].label)
}

/** A tax entity as created: our details, blanks as null, and the defaults AutoCount's own form uses. */
export function taxCreateBody(tax: unknown): Obj {
  const t = isObj(tax) ? tax : {}
  return {
    ...Object.fromEntries(TAX_KEYS.map(k => [k, text(t[k]) || null])),
    countryCode: text(t.countryCode).toUpperCase() || 'MYS',
    classification: 'B', msicCode: '00000', businessActivityDescription: 'NOT APPLICABLE',
  }
}
