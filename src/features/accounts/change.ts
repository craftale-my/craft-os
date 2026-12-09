// Changing a posted document: what a form needs to run in "change mode", the draft payload it saves, and the
// before/after comparison the approver reads. Pure; the forms and the summary share it.
import { isChangeable } from './docs'
import { asObj, asRows, pick, textOf } from './liveDoc'
import { formatCents } from './journal'
import type { AcDraft, LedgerDocType, LiveDocument } from './types'

export interface ChangeTarget { docType: LedgerDocType; docNo: string }

/** Given to a form by ChangeFormPage; the form then edits the posted document instead of a new one. */
export interface ChangeMode {
  target: ChangeTarget
  /** The document as AutoCount holds it now; null only when a saved change opens while AutoCount is out of reach. */
  live: LiveDocument | null
  /** Fingerprint from the first load: kept from the saved change when there is one. */
  basis: string
  /** The saved change being reopened, or null for a new one. */
  draft: AcDraft | null
  /** The `before` stored with that saved change, or null for a new one (the form builds it from `live`). */
  before: Record<string, unknown> | null
}

type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v)

export const asRecord = (v: unknown): Obj => (isObj(v) ? v : {})

/** The target a saved change names, or null when its payload does not hold a changeable one. */
export function targetOf(payload: unknown): ChangeTarget | null {
  const t = isObj(payload) && isObj(payload.target) ? payload.target : null
  if (!t || typeof t.docType !== 'string' || typeof t.docNo !== 'string' || !t.docNo.trim()) return null
  return isChangeable(t.docType) ? { docType: t.docType, docNo: t.docNo } : null
}

/** Deep equality that ignores key order (a stored jsonb payload comes back with its keys sorted). */
export function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (Array.isArray(a)) return Array.isArray(b) && a.length === b.length && a.every((x, i) => sameValue(x, b[i]))
  if (isObj(a) && isObj(b)) {
    const keys = new Set([...Object.keys(a), ...Object.keys(b)])
    for (const k of keys) if (!sameValue(a[k], b[k])) return false
    return true
  }
  return false
}

/** A record without its `settle` list: a change cannot settle documents. */
export function withoutSettle(record: Obj): Obj {
  const out = { ...record }
  delete out.settle
  return out
}

export interface SaveChangeArgs {
  mode: ChangeMode
  today: string
  record: Obj
  before: Obj
  /** Ringgit. */
  total: number
  partyCode: string | null
}

/** The `saveDraft` input of a change: the contract payload for an `amend` draft. */
export function changeSaveInput(id: string, a: SaveChangeArgs) {
  return {
    id, docType: 'amend' as const,
    payload: { target: a.mode.target, basis: a.mode.basis, docDate: a.today, record: a.record, before: a.before },
    docDate: a.today, partyCode: a.partyCode || null, total: a.total, description: `Change ${a.mode.target.docNo}`,
  }
}

export const NOTHING_CHANGED = 'Nothing was changed'

/** The problems list of a change: the form's own, plus a refusal when the record equals what the form loaded. */
export function changeProblems(own: string[], record: Obj, before: Obj): string[] {
  return sameValue(record, before) ? [...own, NOTHING_CHANGED] : own
}

// --- what a change cannot carry ------------------------------------------------------------------------------

const present = (v: unknown) => v !== undefined
const isZero = (v: unknown) => Number(v) === 0
const hasFlag = (live: LiveDocument | null): boolean => {
  const m = asObj(live?.master)
  return Object.keys(m).some(k => k.toLowerCase() === 'submiteinvoice' && m[k] === true)
}

/** The first thing on the live document that this form would lose or cannot keep, or null. */
function unchangeable(live: LiveDocument): string | null {
  const master = asObj(live.master)
  const details = asRows(live.details)
  const methods = asRows(live.paymentDetails)
  if (details.some(l => { const v = pick(l, 'discount'); return present(v) && !isZero(v) })) return 'a line discount'
  if (details.some(l => textOf(l, 'productCode') !== '')) return 'product lines'
  if (methods.some(x => { const v = pick(x, 'bankCharge'); return present(v) && !isZero(v) })) return 'a bank charge'
  const rates = [master, ...details, ...methods].flatMap(o => ['currencyRate', 'toBankRate', 'toAccountRate'].map(k => pick(o, k)))
  if (rates.some(v => present(v) && Number(v) !== 1)) return 'a foreign currency'
  const codes = [master, ...details, ...methods].map(o => textOf(o, 'currencyCode'))
  if (codes.some(c => c !== '' && c.toUpperCase() !== 'MYR')) return 'a foreign currency'
  return null
}

/** Why a document cannot be changed here, as a sentence, or null when it can. A change already saved is held only to the e-Invoice rule. */
export function changeRefusal(docNo: string, live: LiveDocument | null, saved = false): string | null {
  if (!live) return null
  if (hasFlag(live)) return `${docNo} was submitted as an e-Invoice. Change it in AutoCount.`
  if (saved) return null
  if (asObj(live.master).inclusiveTax === true) return `${docNo} has tax-inclusive prices, which cannot be changed here yet.`
  const thing = unchangeable(live)
  return thing ? `${docNo} has ${thing}, which cannot be changed here. Change it in AutoCount.` : null
}

// --- the approver's view -------------------------------------------------------------------------------------

const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '')
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0)
const rowsOf = (v: unknown): Obj[] => (Array.isArray(v) ? v.filter(isObj) : [])
const money = (v: unknown) => formatCents(Math.round(num(v) * 100))
const none = (s: string) => s || '(none)'

export interface FieldChange { label: string; from: string; to: string }
export interface ChangeDiff {
  fields: FieldChange[]
  /** Each line as the cells it shows; null when no line differs. */
  lines: { head: string[]; before: string[][]; after: string[][] } | null
}

interface Shape { fields: [string, string][]; head: string[]; rows: string[][] }

const detailText = (l: Obj) => [text(l.description), text(l.deptNo) && `Dept ${text(l.deptNo)}`, text(l.taxCode) && `Tax ${text(l.taxCode)}`].filter(Boolean).join(' · ')

function shapeOf(type: string, r: Obj): Shape {
  const m = isObj(r.master) ? r.master : {}
  const details = rowsOf(r.details)
  if (type === 'journal') {
    return {
      fields: [['Date', text(m.docDate).slice(0, 10)], ['Journal type', text(m.journalType)], ['Description', text(m.description)], ['Note', text(m.note)],
        ['Total', money(details.reduce((n, l) => n + num(l.dr), 0))]],
      head: ['Account', 'Description', 'Debit', 'Credit'],
      rows: details.map(l => [text(l.accNo), detailText(l), num(l.dr) ? money(l.dr) : '', num(l.cr) ? money(l.cr) : '']),
    }
  }
  if (type === 'receipt' || type === 'payment') {
    const methods = rowsOf(r.paymentDetails)
    return {
      fields: [['Date', text(m.docDate).slice(0, 10)], [type === 'receipt' ? 'Received from' : 'Paid to', text(m.dealWith)], ['Description', text(m.description)],
        ['Note', text(m.note)], ['Total', money(details.reduce((n, l) => n + num(l.amount), 0))]],
      head: ['Account', 'Description', 'Amount'],
      rows: [
        ...details.map(l => [text(l.accNo), detailText(l), money(l.amount)]),
        ...methods.map(x => [`Paid by ${text(x.paymentMethod)}`, text(x.chequeNo) ? `No. ${text(x.chequeNo)}` : '', money(x.paymentAmt)]),
      ],
    }
  }
  const supplier = type.startsWith('purchase')
  const party = supplier ? 'Supplier' : 'Customer'
  const total = details.reduce((n, l) => n + Math.round((Math.round(num(l.qty) * 10000) * Math.round(num(l.unitPrice) * 100)) / 10000), 0)
  return {
    fields: [
      ['Date', text(m.docDate).slice(0, 10)], [party, text(supplier ? m.creditorCode : m.debtorCode)], [`${party} name`, text(supplier ? m.creditorName : m.debtorName)],
      ['Credit term', text(m.creditTerm)], ['Location', text(supplier ? m.purchaseLocation : m.salesLocation)], ['Description', text(m.description)], ['Note', text(m.note)],
      ['Supplier bill number', text(m.supplierInvoiceNo)], ['Supplier credit note number', text(m.supplierCNNo)], ['Invoice being credited', text(m.ourInvoiceNo)],
      ['Reason', text(m.reason)],
      ['Total before tax', formatCents(total)],
    ],
    head: ['Account', 'Description', 'Qty × price', 'Amount'],
    rows: details.map(l => [text(l.accNo), detailText(l), `${num(l.qty)} × ${money(l.unitPrice)}`,
      formatCents(Math.round((Math.round(num(l.qty) * 10000) * Math.round(num(l.unitPrice) * 100)) / 10000))]),
  }
}

/** What differs between a change's `before` and its `record`: header fields, and the lines when any of them differ. */
export function changeDiff(type: string, before: unknown, record: unknown): ChangeDiff {
  const a = shapeOf(type, isObj(before) ? before : {})
  const b = shapeOf(type, isObj(record) ? record : {})
  const fields = b.fields.flatMap(([label, to], i) => {
    const from = a.fields[i]?.[1] ?? ''
    return from === to ? [] : [{ label, from: none(from), to: none(to) }]
  })
  const differ = !sameValue(a.rows, b.rows)
  return { fields, lines: differ ? { head: b.head, before: a.rows, after: b.rows } : null }
}
