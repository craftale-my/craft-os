// Pushes that change something AutoCount already has: a void (or a knock-off delete), a change to a posted document,
// and a customer or supplier record (with its tax details). None carries our reference, so the generic lookup cannot find them; instead each reads its target first
// and treats "already done" as posted. That read is what makes a resend after an unknown answer safe.
import { field, type AcReply } from './client.ts'
import {
  DOC, STATUS_CODES, TAX_FIELDS, TAX_KEYS, amendBody, amendTarget, canonical, checkPayload, fillOwned, fingerprint, isCashDocOf,
  linksToTaxEntity, partyBody, taxCreateBody, taxDifferences, taxEntityLink, taxEntityMatching, voidTarget, withPushRef, type LedgerDocType,
} from './documents.ts'
import type { DraftRow, FinishFields, Outcome, PushPorts } from './push.ts'

const LABEL: Record<LedgerDocType, string> = {
  journal: 'journal', receipt: 'receipt', payment: 'payment', purchase_invoice: 'purchase invoice', quotation: 'quotation',
  invoice: 'invoice', credit_note: 'credit note', knock_off: 'knock-off', purchase_order: 'purchase order', purchase_return: 'purchase return',
}

const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '')

/** A discount that is neither blank nor zero (AutoCount writes it as text such as "10%", or as a number). */
function nonZero(v: unknown): boolean {
  if (typeof v === 'number') return v !== 0
  if (typeof v !== 'string' || !v.trim()) return false
  const n = Number(v.trim())
  return Number.isNaN(n) || n !== 0
}

type Result = { outcome: Outcome; f: FinishFields }

/** An AutoCount reply that is not ok, as a push outcome. `missing` is what a 404 means for this call. */
function refusal(r: Exclude<AcReply, { kind: 'ok' }>, missing: Result): Result {
  switch (r.kind) {
    case 'not_found': return missing
    case 'validation': return { outcome: 'failed_validation', f: { error: r.message } }
    case 'auth': return { outcome: 'failed_auth', f: { error: r.message } }
    case 'rate_limited': return { outcome: 'rate_limited', f: { retryAt: r.retryAt } }
    case 'unknown': return { outcome: 'unknown', f: { error: r.message } }
  }
}

async function finish(ports: PushPorts, d: DraftRow, res: Result): Promise<Outcome> {
  await ports.finish(d.id, res.outcome, res.f, d.push_attempts)
  return res.outcome
}

async function voidResult(ports: PushPorts, d: DraftRow): Promise<Result> {
  const problem = checkPayload('void', d.payload)
  const target = voidTarget(d.payload)
  if (problem || !target) return { outcome: 'failed_validation', f: { error: problem ?? 'The void has no document' } }
  const { docType, docNo: typed } = target
  const path = DOC[docType].path
  const knockOff = docType === 'knock_off'
  const absent: Result = { outcome: 'failed_validation', f: { error: `AutoCount has no ${LABEL[docType]} ${typed}` } }

  const live = await ports.get(path, { docNo: typed })
  if (live.kind !== 'ok') {
    // A knock-off has no void, only a delete. One that is gone after an attempt whose answer we never got may have
    // been deleted by it, or never been there: a person says which.
    const missing: Result = knockOff && d.needs_lookup
      ? { outcome: 'needs_review', f: { error: `AutoCount has no knock-off ${typed}. If it was deleted, enter its number to mark this done.` } }
      : absent
    return refusal(live, missing)
  }
  const master = field(live.body, 'master')
  if (!isCashDocOf(docType, live.body)) return { outcome: 'failed_validation', f: { error: `${typed} is not a ${LABEL[docType]}` } }
  // AutoCount's own spelling of the number, so the original draft's number matches it.
  const posted: Result = { outcome: 'posted', f: { docNo: text(field(master, 'docNo')) || typed, location: null } }
  if (field(master, 'cancelled') === true) return posted

  const r = knockOff ? await ports.remove(path, typed) : await ports.voidDoc(path, typed, text(d.payload.voidReason))
  if (r.kind === 'ok') return posted
  // A refusal after an attempt whose answer we never got may be AutoCount saying that attempt worked.
  if (r.kind === 'validation' && d.needs_lookup) {
    return { outcome: 'needs_review', f: { error: `AutoCount refused the void on a second attempt: ${r.message}` } }
  }
  // AutoCount's own wording here ("Can't remove account … knocked off") does not say what to do.
  if (r.kind === 'validation' && !knockOff && /knock(ed)?[\s-]*off/i.test(r.message)) {
    return { outcome: 'failed_validation', f: { error: `${typed} is knocked off against another document. Delete its knock-off first, then void it. (AutoCount: ${r.message})` } }
  }
  // A knock-off read a moment ago that the delete no longer finds is gone either way.
  return refusal(r, knockOff ? posted : absent)
}

export async function pushVoid(ports: PushPorts, d: DraftRow): Promise<Outcome> {
  return finish(ports, d, await voidResult(ports, d))
}

type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v)
const failed = (error: string): Result => ({ outcome: 'failed_validation', f: { error } })

/** Our push reference, as ac_save_draft makes it: CO- and the first 20 hex digits of the draft's id. */
const CO_REF = /^CO-[0-9a-f]{20}$/i

/** Words for a quotation's or purchase order's documentStatus other than 0 (STATUS_CODES). */
const STATUS_WORDS: Partial<Record<LedgerDocType, Record<number, string>>> = {
  quotation: { [STATUS_CODES.quotation.success]: 'won', [STATUS_CODES.quotation.lost]: 'lost' },
  purchase_order: { [STATUS_CODES.purchase_order.closed]: 'closed' },
}

const numeric = (v: unknown): number | null => {
  if (typeof v === 'number' && Number.isFinite(v)) return v
  if (typeof v === 'string' && /^\s*-?\d+(\.\d+)?\s*$/.test(v)) return Number(v)
  return null
}

/** A value that says something: non-blank text, a number other than 0, or true. */
const said = (v: unknown) => (typeof v === 'string' ? v.trim() !== '' : typeof v === 'number' ? v !== 0 : v === true)

/**
 * Whether a live invoice's or credit note's master shows it went to MyInvois: submitEInvoice true, or any e-invoice
 * UUID, status or validation field (by its name, letter case ignored) that says something.
 */
function eInvoiceSent(master: Obj): boolean {
  if (field(master, 'submitEInvoice') === true) return true
  return Object.entries(master).some(([k, v]) => {
    const key = k.toLowerCase().replace(/[^a-z]/g, '')
    return key.includes('einvoice') && ['uuid', 'status', 'validat'].some(w => key.includes(w)) && said(v)
  })
}

/** Lines of a cash document on this account. */
const linesOn = (lines: unknown, code: string) =>
  !!code && (Array.isArray(lines) ? lines : []).some(l => text(field(l, 'accNo')).toUpperCase() === code)

async function amendResult(ports: PushPorts, d: DraftRow): Promise<Result> {
  const problem = checkPayload('amend', d.payload)
  const target = amendTarget(d.payload)
  if (problem || !target) return failed(problem ?? 'The change has no document')
  const { docType, docNo: typed } = target
  const spec = DOC[docType]
  const absent = failed(`AutoCount has no ${LABEL[docType]} ${typed}`)

  const live = await ports.get(spec.path, { docNo: typed })
  if (live.kind !== 'ok') return refusal(live, absent)
  const master = field(live.body, 'master')
  if (!isObj(master)) return UNEXPECTED
  if (!isCashDocOf(docType, live.body)) return failed(`${typed} is not a ${LABEL[docType]}`)
  if (field(master, 'cancelled') === true) return failed(`${typed} is void and cannot be changed`)

  // Only what Craft OS made is safe to change: its reference is ours, exactly as ac_save_draft makes it.
  const liveRef = spec.refField ? text(field(master, spec.refField)) : ''
  if (!CO_REF.test(liveRef)) return failed(`${typed} was not entered in Craft OS. Change it in AutoCount.`)
  const liveLines = field(live.body, 'details')
  if (Array.isArray(liveLines) && liveLines.some(l => text(field(l, 'productCode')) !== '' || nonZero(field(l, 'discount')))) {
    return failed(`${typed} has product or discount lines, which cannot be changed here. Change it in AutoCount.`)
  }

  // What the create path would send, on the document's own number and with the reference that links it to its draft.
  // Every owned field is written (fillOwned); submitEInvoice is an instruction at creation and never sent with a change.
  const docNo = text(field(master, 'docNo')) || typed
  const built = withPushRef(docType, d.payload.record as Obj, liveRef)
  const { submitEInvoice: _ignored, ...ourMaster } = built.master as Obj
  const ours = fillOwned(docType, { ...built, master: { ...ourMaster, docNo } })
  const posted: Result = { outcome: 'posted', f: { docNo, location: null } }
  const now = canonical(docType, live.body)
  const wanted = canonical(docType, ours)
  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
  if (same(now, wanted)) return posted

  if (field(master, 'inclusiveTax') === true || (Array.isArray(liveLines) && liveLines.some(l => field(l, 'inclusiveTax') === true))) {
    return failed(`${typed} is tax-inclusive, which cannot be changed here. Change it in AutoCount.`)
  }
  if ((docType === 'invoice' || docType === 'credit_note') && eInvoiceSent(master)) {
    return failed(`${typed} was submitted as an e-Invoice. Change it in AutoCount.`)
  }
  const words = STATUS_WORDS[docType]
  if (words) {
    const status = numeric(field(master, 'documentStatus')) ?? 0
    if (status !== 0) return failed(`${typed} is already ${words[status] ?? `in status ${status}`}. Change it in AutoCount.`)
  }

  if (await fingerprint(docType, live.body) !== text(d.payload.basis)) {
    return d.needs_lookup
      ? { outcome: 'needs_review', f: { error: `AutoCount holds neither what this change started from nor what it asked for. Check ${typed} in AutoCount.` } }
      : failed(`${typed} changed in AutoCount after this was entered. Open it again and enter the change again.`)
  }
  // The approver's view of the change is a diff from `before`, which the browser sent: it must be the live document.
  const before = isObj(d.payload.before) ? withPushRef(docType, d.payload.before, liveRef) : null
  if (!before || !same(canonical(docType, before), now)) {
    return failed(`What the approver saw is not ${typed} as it stands in AutoCount. Open it again and enter the change again.`)
  }
  // The form locks the party; this is the check that counts.
  for (const k of ['debtorCode', 'creditorCode']) {
    if (k in now.master && now.master[k] !== wanted.master[k]) {
      return failed(`A change cannot move ${typed} to another ${k === 'debtorCode' ? 'customer' : 'supplier'}`)
    }
  }
  if (docType === 'receipt' || docType === 'payment') {
    // A cash document names its party only by its lines on that account: the party stays, and so do its lines.
    const record = d.payload.record as Obj
    const party = text(record.partyCode).toUpperCase()
    const was = text(isObj(d.payload.before) ? d.payload.before.partyCode : '').toUpperCase()
    const moved = party !== was || [party, was].some(c => linesOn(liveLines, c) !== linesOn(record.details, c))
    if (moved) return failed(`A change cannot move ${typed} to another customer or supplier`)
  }

  const r = await ports.put(spec.path, { docNo }, amendBody(live.body, ours))
  if (r.kind === 'ok') return posted
  // A refusal after an attempt whose answer we never got may be AutoCount saying that attempt worked.
  if (r.kind === 'validation' && d.needs_lookup) {
    return { outcome: 'needs_review', f: { error: `AutoCount refused the change on a second attempt: ${r.message}` } }
  }
  return refusal(r, absent)
}

/** Replace a posted document with an approved change. Never spawns a knock-off: a change cannot settle anything. */
export async function pushAmend(ports: PushPorts, d: DraftRow): Promise<Outcome> {
  return finish(ports, d, await amendResult(ports, d))
}

/** The record fields an edit compares, with the words its refusal uses. The code and the currency are never changed. */
const EDITABLE: ReadonlyArray<[string, string]> = [
  ['companyName', 'name'], ['registerNo', 'registration number'], ['address', 'address'], ['postCode', 'postcode'],
  ['phone1', 'phone'], ['emailAddress', 'email'], ['attention', 'attention'], ['creditTerm', 'credit term'], ['isActive', 'active flag'],
]

/** Text trimmed, blank and missing as null, anything else as it is. */
const norm = (v: unknown) => (typeof v === 'string' ? v.trim() || null : v === undefined ? null : v)

const UNEXPECTED: Result = { outcome: 'unknown', f: { error: 'AutoCount sent an unexpected record' } }

const TAX_LISTING_MAX_PAGES = 10

/** Every tax entity AutoCount lists (listing rows: id, name, TIN, …), or the outcome that ends the push. */
export async function readTaxEntities(get: PushPorts['get']): Promise<{ rows: unknown[] } | { res: Result }> {
  const rows: unknown[] = []
  for (let page = 1; page <= TAX_LISTING_MAX_PAGES; page++) {
    const r = await get('/taxentity/listing', { page: String(page) })
    if (r.kind !== 'ok') return { res: refusal(r, failed('AutoCount has no tax entity listing')) }
    const data = field(r.body, 'data')
    if (!Array.isArray(data)) return { res: { outcome: 'unknown', f: { error: 'AutoCount sent an unexpected tax entity listing' } } }
    if (data.length === 0) return { rows }
    rows.push(...data)
  }
  // Not finding one among a part of them proves nothing, and creating one could make a second.
  return { res: failed('AutoCount has more tax entities than Craft OS can search') }
}

/** Set a field of an AutoCount record whatever the letter case it came in. */
function setField(rec: Obj, name: string, value: unknown) {
  const key = Object.keys(rec).find(k => k.toLowerCase() === name.toLowerCase()) ?? name
  rec[key] = value
}

/**
 * Before a customer or supplier is written: make AutoCount's tax entity hold the draft's tax details, and answer the
 * text the record's `taxEntity` must hold (undefined: the draft carries no tax details, leave the link alone).
 * `liveLink` is what the live record's `taxEntity` holds ('' for none). Safe to repeat: an entity already updated
 * is left alone, and one an earlier attempt created is found by its TIN or name.
 */
async function settleTax(
  ports: PushPorts, payload: Obj, liveLink: string, code: string, who: 'customer' | 'supplier',
): Promise<{ link?: string } | { res: Result }> {
  // No tax details (taxOriginal alone is the form's tax switch turned off): the link stays, nothing is read.
  if (!isObj(payload.tax)) return {}
  const tax = payload.tax
  const listed = await readTaxEntities(ports.get)
  if ('res' in listed) return listed

  if (!liveLink) {
    const match = taxEntityMatching(listed.rows, tax)
    if (match) {
      // Another customer or supplier may use it: link it only when it already holds these details.
      const id = field(match, 'taxEntityId')
      if (id === undefined || id === null) return { res: UNEXPECTED }
      const full = await ports.get('/taxentity', { taxEntityId: String(id) })
      if (full.kind !== 'ok') return { res: refusal(full, failed(`AutoCount has no tax details for TIN ${text(tax.tin)}`)) }
      if (!isObj(full.body)) return { res: UNEXPECTED }
      const differ = taxDifferences(full.body, tax)
      if (differ.length) {
        return { res: failed(`AutoCount already has tax details for TIN ${text(tax.tin)} that differ (${differ.join(', ')}). Open the ${who} again and check them.`) }
      }
      return { link: taxEntityLink(match) }
    }
    const r = await ports.create('/taxentity', taxCreateBody(tax))
    if (r.kind !== 'ok') return { res: refusal(r, failed('AutoCount has no such endpoint')) }
    const again = await readTaxEntities(ports.get)
    if ('res' in again) return again
    const made = taxEntityMatching(again.rows, tax)
    // A resend finds it by the same search, so nothing is created twice.
    if (!made) return { res: { outcome: 'unknown', f: { error: 'AutoCount took the tax details but Craft OS could not find them again' } } }
    return { link: taxEntityLink(made) }
  }

  const row = listed.rows.find(r => linksToTaxEntity(r, liveLink))
  const missing = failed(`AutoCount links ${code} to tax details "${liveLink}" that Craft OS cannot find`)
  const id = field(row, 'taxEntityId')
  if (!row || id === undefined || id === null) return { res: missing }
  const query = { taxEntityId: String(id) }
  const live = await ports.get('/taxentity', query)
  if (live.kind !== 'ok') return { res: refusal(live, missing) }
  if (!isObj(live.body)) return { res: UNEXPECTED }
  const current = live.body
  const original = isObj(payload.taxOriginal) ? payload.taxOriginal : {}
  const merged: Obj = { ...current }
  let pending = false
  for (const k of TAX_KEYS) {
    const mine = norm(tax[k])
    const was = norm(original[k])
    if (mine === was) continue
    const now = norm(field(current, k))
    setField(merged, k, mine)
    if (now === mine) continue
    if (now !== was) {
      return { res: failed(`AutoCount's tax ${TAX_FIELDS[k].label} changed after this was entered. Open the record again and enter the change again.`) }
    }
    pending = true
  }
  if (pending) {
    const r = await ports.put('/taxentity', query, merged)
    if (r.kind !== 'ok') return { res: refusal(r, missing) }
  }
  return { link: taxEntityLink(merged) }
}

async function partyResult(ports: PushPorts, d: DraftRow): Promise<{ res: Result; raw?: Obj }> {
  const problem = checkPayload(d.doc_type, d.payload)
  if (problem) return { res: { outcome: 'failed_validation', f: { error: problem } } }
  const customer = d.doc_type === 'customer'
  const path = customer ? '/debtor' : '/creditor'
  const body = partyBody(d.payload.record)
  const code = String(body.accNo)
  const posted: Result = { outcome: 'posted', f: { docNo: code, location: null } }
  const noEndpoint: Result = { outcome: 'failed_validation', f: { error: 'AutoCount has no such endpoint' } }
  const absent: Result = { outcome: 'failed_validation', f: { error: `AutoCount has no ${customer ? 'customer' : 'supplier'} ${code}` } }

  const live = await ports.get(path, { code })
  // A reply that is not the record asked for proves nothing either way.
  if (live.kind === 'ok' && !(isObj(live.body) && text(live.body.accNo).toLowerCase() === code.toLowerCase())) return { res: UNEXPECTED }
  if (d.payload.mode === 'create') {
    if (live.kind === 'ok') {
      const name = text(field(live.body, 'companyName'))
      if (name.toLowerCase() !== String(body.companyName).toLowerCase()) {
        return { res: { outcome: 'failed_validation', f: { error: `Code ${code} is already used by "${name}" in AutoCount` } } }
      }
      // Same code and name after an attempt whose answer we never got: that attempt created it.
      if (d.needs_lookup) return { res: posted, raw: body }
      return { res: { outcome: 'failed_validation', f: { error: `Code ${code} already exists in AutoCount` } } }
    }
    if (live.kind !== 'not_found') return { res: refusal(live, absent) }
    const tax = await settleTax(ports, d.payload, '', code, customer ? 'customer' : 'supplier')
    if ('res' in tax) return { res: tax.res }
    const sent = tax.link === undefined ? body : { ...body, taxEntity: tax.link }
    const r = await ports.create(path, sent)
    return r.kind === 'ok' ? { res: posted, raw: sent } : { res: refusal(r, noEndpoint) }
  }

  if (live.kind !== 'ok') return { res: refusal(live, absent) }
  const current = live.body as Obj
  const record = isObj(d.payload.record) ? d.payload.record : {}
  const original = isObj(d.payload.original) ? d.payload.original : {}
  // Only what this change altered is sent, over the live record: whatever else changed in AutoCount meanwhile stays.
  const changes: Obj = {}
  let pending = false
  for (const [k, label] of EDITABLE) {
    const mine = norm(record[k])
    const was = norm(original[k])
    if (mine === was) continue
    const now = norm(current[k])
    changes[k] = body[k]
    if (now === mine) continue
    if (now !== was) {
      return { res: { outcome: 'failed_validation', f: { error: `AutoCount's ${label} changed after this was entered. Open the record again and enter the change again.` } } }
    }
    pending = true
  }
  // The tax details are settled only once the record itself is known to be safe to change.
  const tax = await settleTax(ports, d.payload, text(field(current, 'taxEntity')), code, customer ? 'customer' : 'supplier')
  if ('res' in tax) return { res: tax.res }
  if (tax.link !== undefined && norm(field(current, 'taxEntity')) !== tax.link) {
    changes.taxEntity = tax.link
    pending = true
  }
  if (!pending) return { res: posted, raw: current }
  const merged = { ...current, ...changes }
  const r = await ports.put(path, { code }, merged)
  return r.kind === 'ok' ? { res: posted, raw: merged } : { res: refusal(r, absent) }
}

export async function pushParty(ports: PushPorts, d: DraftRow): Promise<Outcome> {
  const { res, raw } = await partyResult(ports, d)
  const outcome = await finish(ports, d, res)
  if (outcome === 'posted' && raw) {
    const kind = d.doc_type === 'customer' ? 'debtor' : 'creditor'
    const code = String(res.f.docNo)
    // Only so the new name is in the pickers at once; the nightly sync would bring it anyway.
    try {
      await ports.saveParty(kind, code, String(raw.companyName), raw.isActive === true, raw)
    } catch (e) {
      console.error(`autocount push: could not save ${kind} ${code} in Craft OS: ${e instanceof Error ? e.message : 'unrecognised error'}`)
    }
  }
  return outcome
}
