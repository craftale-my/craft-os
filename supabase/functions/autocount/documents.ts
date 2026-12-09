// What differs between AutoCount document types: where each is created, which master field carries
// our reference (push_ref), and what we check before sending. Plans 2 and 3 add checks for the other types.
import { field } from './client.ts'

export type DocType =
  | 'receipt' | 'payment' | 'journal' | 'purchase_invoice' | 'quotation' | 'invoice' | 'credit_note' | 'knock_off'

export const DOC: Record<DocType, { path: string; refField: 'docNo2' | 'ref' | null; cashDocType?: 'OR' | 'PV' }> = {
  journal:          { path: '/journalentry',    refField: 'docNo2' },
  receipt:          { path: '/payment',         refField: 'docNo2', cashDocType: 'OR' },
  payment:          { path: '/payment',         refField: 'docNo2', cashDocType: 'PV' },
  purchase_invoice: { path: '/purchaseinvoice', refField: 'ref' },
  quotation:        { path: '/quotation',       refField: 'ref' },
  invoice:          { path: '/invoice',         refField: 'ref' },
  credit_note:      { path: '/creditnote',      refField: 'ref' },
  knock_off:        { path: '/knockoffentry',   refField: null },   // no reference field on its master
}

/** Document types this build will push. The rest are refused until their plan lands. */
export const PUSHABLE: readonly DocType[] = ['journal']

type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v)
const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '')
const cents = (v: unknown) => Math.round((typeof v === 'number' && Number.isFinite(v) ? v : 0) * 100)
const money = (c: number) => (c / 100).toFixed(2)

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

/** The payload as sent: our reference in the master, and AutoCount picks the document number. */
export function withPushRef(docType: DocType, payload: Obj, pushRef: string): Obj {
  if (docType === 'journal') return journalBody(payload, pushRef)
  const master: Obj = { ...(isObj(payload.master) ? payload.master : {}), docNo: null }
  const ref = DOC[docType].refField
  if (ref) master[ref] = pushRef
  return { ...payload, master }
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

/** Why this document must not be sent, or null. The browser runs the same checks; this is the one that counts. */
export function checkPayload(docType: DocType, payload: unknown): string | null {
  if (!isObj(payload)) return 'The document is empty'
  if (docType === 'journal') return checkJournal(payload)
  return null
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

export function listingBody(docType: DocType, page: number, createdFromIso: string): Obj {
  const cash = DOC[docType].cashDocType
  return { page, ...(cash ? { docType: cash } : {}), filter: { createdDate: { from: createdFromIso } } }
}

/** The AutoCount number of the live document that carries pushRef, or null. */
export function findByRef(docType: DocType, rows: unknown[], pushRef: string): string | null {
  const ref = DOC[docType].refField
  if (!ref) return null
  for (const row of rows) {
    const master = field(row, 'master')
    if (field(master, ref) !== pushRef || field(master, 'cancelled') === true) continue
    const docNo = field(master, 'docNo')
    if (typeof docNo === 'string' && docNo) return docNo
  }
  return null
}
