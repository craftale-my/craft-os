// Pushes that change something AutoCount already has: a void (or a knock-off delete) and a customer or supplier
// record. None carries our reference, so the generic lookup cannot find them; instead each reads its target first
// and treats "already done" as posted. That read is what makes a resend after an unknown answer safe.
import { field, type AcReply } from './client.ts'
import { DOC, checkPayload, isCashDocOf, partyBody, voidTarget, type LedgerDocType } from './documents.ts'
import type { DraftRow, FinishFields, Outcome, PushPorts } from './push.ts'

const LABEL: Record<LedgerDocType, string> = {
  journal: 'journal', receipt: 'receipt', payment: 'payment', purchase_invoice: 'purchase invoice', quotation: 'quotation',
  invoice: 'invoice', credit_note: 'credit note', knock_off: 'knock-off', purchase_order: 'purchase order', purchase_return: 'purchase return',
}

const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '')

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

/** The record fields an edit compares, with the words its refusal uses. The code and the currency are never changed. */
const EDITABLE: ReadonlyArray<[string, string]> = [
  ['companyName', 'name'], ['registerNo', 'registration number'], ['address', 'address'], ['postCode', 'postcode'],
  ['phone1', 'phone'], ['emailAddress', 'email'], ['attention', 'attention'], ['creditTerm', 'credit term'], ['isActive', 'active flag'],
]

/** Text trimmed, blank and missing as null, anything else as it is. */
const norm = (v: unknown) => (typeof v === 'string' ? v.trim() || null : v === undefined ? null : v)

const UNEXPECTED: Result = { outcome: 'unknown', f: { error: 'AutoCount sent an unexpected record' } }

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
    const r = await ports.create(path, body)
    return r.kind === 'ok' ? { res: posted, raw: body } : { res: refusal(r, noEndpoint) }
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
