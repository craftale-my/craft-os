// Pushes that change something AutoCount already has: a void (or a knock-off delete) and a customer or supplier
// record. None carries our reference, so the generic lookup cannot find them; instead each reads its target first
// and treats "already done" as posted. That read is what makes a resend after an unknown answer safe.
import { field, type AcReply } from './client.ts'
import { DOC, checkPayload, partyBody, voidTarget, type LedgerDocType } from './documents.ts'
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
  const { docType, docNo } = target
  const path = DOC[docType].path
  const posted: Result = { outcome: 'posted', f: { docNo, location: null } }
  const absent: Result = { outcome: 'failed_validation', f: { error: `AutoCount has no ${LABEL[docType]} ${docNo}` } }
  const knockOff = docType === 'knock_off'

  const live = await ports.get(path, { docNo })
  if (live.kind !== 'ok') {
    // A knock-off has no void, only a delete: one that is gone after an attempt whose answer we never got was deleted by it.
    return refusal(live, knockOff && d.needs_lookup ? posted : absent)
  }
  if (field(field(live.body, 'master'), 'cancelled') === true) return posted

  const r = knockOff ? await ports.remove(path, docNo) : await ports.voidDoc(path, docNo, text(d.payload.voidReason))
  if (r.kind === 'ok') return posted
  // A knock-off that vanished between the read and the delete is gone either way.
  return refusal(r, knockOff ? posted : absent)
}

export async function pushVoid(ports: PushPorts, d: DraftRow): Promise<Outcome> {
  return finish(ports, d, await voidResult(ports, d))
}

async function partyResult(ports: PushPorts, d: DraftRow): Promise<{ res: Result; raw?: Record<string, unknown> }> {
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
  if (d.payload.mode === 'create') {
    if (live.kind === 'ok') {
      const name = text(field(live.body, 'companyName'))
      // Same code and name: an earlier attempt (or a person) already created it.
      if (name.toLowerCase() === String(body.companyName).toLowerCase()) return { res: posted, raw: body }
      return { res: { outcome: 'failed_validation', f: { error: `Code ${code} is already used by "${name}" in AutoCount` } } }
    }
    if (live.kind !== 'not_found') return { res: refusal(live, absent) }
    const r = await ports.create(path, body)
    return r.kind === 'ok' ? { res: posted, raw: body } : { res: refusal(r, noEndpoint) }
  }

  if (live.kind !== 'ok') return { res: refusal(live, absent) }
  // PUT replaces the whole record: fields the form does not own keep their live values.
  const merged = { ...(live.body !== null && typeof live.body === 'object' && !Array.isArray(live.body) ? live.body : {}), ...body }
  const r = await ports.put(path, { code }, merged)
  return r.kind === 'ok' ? { res: posted, raw: merged } : { res: refusal(r, absent) }
}

export async function pushParty(ports: PushPorts, d: DraftRow): Promise<Outcome> {
  const { res, raw } = await partyResult(ports, d)
  const outcome = await finish(ports, d, res)
  if (outcome === 'posted' && raw) {
    const kind = d.doc_type === 'customer' ? 'debtor' : 'creditor'
    const code = String(raw.accNo)
    // Only so the new name is in the pickers at once; the nightly sync would bring it anyway.
    try {
      await ports.saveParty(kind, code, String(raw.companyName), raw.isActive === true, raw)
    } catch (e) {
      console.error(`autocount push: could not save ${kind} ${code} in Craft OS: ${e instanceof Error ? e.message : 'unrecognised error'}`)
    }
  }
  return outcome
}
