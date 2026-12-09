// Pushing an approved draft to AutoCount, exactly once.
// The rule that matters: when we do not know whether the last attempt created the document,
// we look for it by its reference before sending anything.
import type { AcReply } from './client.ts'
import { field } from './client.ts'
import {
  DOC, PUSHABLE, checkPayload, docNoFromBody, docNoFromLocation, findLive, listingBody, rowsCarryRef, withPushRef,
  type DocType, type LedgerDocType,
} from './documents.ts'
import { pushAmend, pushParty, pushVoid } from './special.ts'

export interface DraftRow {
  id: string
  push_ref: string
  doc_type: DocType
  payload: Record<string, unknown>
  needs_lookup: boolean
  created_at: string
  /** The claim token: ac_finish accepts only the attempt number this claim returned. */
  push_attempts: number
}

export type Outcome = 'posted' | 'failed_validation' | 'failed_auth' | 'rate_limited' | 'unknown' | 'needs_review'

export interface FinishFields { docNo?: string | null; location?: string | null; error?: string | null; retryAt?: string | null }

export interface PushPorts {
  create(path: string, body: unknown): Promise<AcReply>
  list(path: string, body: unknown): Promise<AcReply>
  finish(id: string, outcome: Outcome, f: FinishFields, attempt: number): Promise<void>
  /**
   * AutoCount numbers other drafts of this type, on this party account, already own. Only asked for knock-offs,
   * which carry no reference; the lookup only ever matches a knock-off on the same account.
   */
  takenDocNos(docType: DocType, exceptDraftId: string, partyCode: string): Promise<string[]>
  sleep(ms: number): Promise<void>
  /** GET one record (a document by docNo, a customer or supplier by code). */
  get(path: string, query: Record<string, string>): Promise<AcReply>
  /** POST <path>/void?docNo= with the reason. */
  voidDoc(path: string, docNo: string, reason: string): Promise<AcReply>
  /** DELETE <path>?docNo= (a knock-off, which has no void). */
  remove(path: string, docNo: string): Promise<AcReply>
  put(path: string, query: Record<string, string>, body: unknown): Promise<AcReply>
  /** Upsert a customer or supplier into ac_master, as the sync would, so pickers show it at once. */
  saveParty(kind: 'debtor' | 'creditor', code: string, name: string, isActive: boolean, raw: unknown): Promise<void>
}

export const MAX_LOOKUP_PAGES = 10
export const PUSH_GAP_MS = 1000
const PAGE_SIZE = 100
const DAY_MS = 24 * 60 * 60 * 1000

export const NUMBER_UNREAD =
  'AutoCount accepted this document but its number could not be read. Find it in AutoCount and enter its number.'

const LABEL: Record<DocType, string> = {
  journal: 'Journals', receipt: 'Receipts', payment: 'Payments', purchase_invoice: 'Purchase invoices',
  quotation: 'Quotations', invoice: 'Invoices', credit_note: 'Credit notes', knock_off: 'Knock-offs',
  purchase_order: 'Purchase orders', purchase_return: 'Purchase returns', void: 'Voids', customer: 'Customers', supplier: 'Suppliers',
  amend: 'Changes',
}

const isObj = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v)

/** A knock-off lookup that found one on our account settling exactly our documents, with other amounts or types. */
export const knockOffUnclear = (docNo: string) =>
  `AutoCount has knock-off ${docNo} for the same documents with different amounts or types, so Craft OS cannot tell whether it is this one. ` +
  'Check it in AutoCount: enter its number if it is this one, or send this again.'

type Lookup =
  | { state: 'found'; docNo: string }
  | { state: 'absent' }
  | { state: 'ambiguous'; docNo: string }
  | { state: 'auth'; message: string }
  | { state: 'rate_limited'; retryAt: string | null }
  | { state: 'error'; message: string }

/** Search documents created since a day before the draft was created (wide on purpose: the match is on a unique reference). */
async function lookup(ports: PushPorts, d: DraftRow & { doc_type: LedgerDocType }): Promise<Lookup> {
  const from = new Date(new Date(d.created_at).getTime() - DAY_MS).toISOString()
  const party = isObj(d.payload) && isObj(d.payload.master) && typeof d.payload.master.accNo === 'string' ? d.payload.master.accNo.trim() : ''
  const taken = d.doc_type === 'knock_off' ? await ports.takenDocNos(d.doc_type, d.id, party) : []
  let seen = 0
  // An exact match on any page wins; a near match only counts once every page has been read.
  let near: string | null = null
  for (let page = 1; page <= MAX_LOOKUP_PAGES; page++) {
    const r = await ports.list(`${DOC[d.doc_type].path}/listing`, listingBody(d.doc_type, page, from, d.payload))
    if (r.kind === 'auth') return { state: 'auth', message: r.message }
    if (r.kind === 'rate_limited') return { state: 'rate_limited', retryAt: r.retryAt }
    if (r.kind !== 'ok') return { state: 'error', message: r.kind === 'not_found' ? 'HTTP 404' : r.message }
    const data = field(r.body, 'data')
    if (!Array.isArray(data)) return { state: 'error', message: 'unexpected listing reply' }
    if (!rowsCarryRef(d.doc_type, data)) return { state: 'error', message: 'the AutoCount listing does not show our reference' }
    const hit = findLive(d.doc_type, data, d.push_ref, d.payload, taken)
    if (typeof hit === 'string') return { state: 'found', docNo: hit }
    if (hit && near === null) near = hit.ambiguous
    seen += data.length
    const total = field(r.body, 'totalCount')
    // A short page is not the last page: only an empty page, or having read totalCount rows, ends the search.
    if (data.length === 0 || (typeof total === 'number' && seen >= total)) {
      return near === null ? { state: 'absent' } : { state: 'ambiguous', docNo: near }
    }
  }
  return { state: 'error', message: `more than ${MAX_LOOKUP_PAGES * PAGE_SIZE} documents to search` }
}


export async function pushOne(ports: PushPorts, d: DraftRow): Promise<Outcome> {
  // These carry no reference to look up: each reads its target first instead (special.ts).
  if (d.doc_type === 'void') return pushVoid(ports, d)
  if (d.doc_type === 'amend') return pushAmend(ports, d)
  if (d.doc_type === 'customer' || d.doc_type === 'supplier') return pushParty(ports, d)
  return pushDocument(ports, { ...d, doc_type: d.doc_type })
}

async function pushDocument(ports: PushPorts, d: DraftRow & { doc_type: LedgerDocType }): Promise<Outcome> {
  const done = async (outcome: Outcome, f: FinishFields): Promise<Outcome> => {
    await ports.finish(d.id, outcome, f, d.push_attempts)
    return outcome
  }

  // An earlier attempt may have created it: look first, before any check of ours can refuse it.
  // A document that is there is posted, whatever the checks say now.
  if (d.needs_lookup) {
    const found = await lookup(ports, d)
    const why = (m: string) => `Could not check AutoCount for this document: ${m}`
    if (found.state === 'found') return done('posted', { docNo: found.docNo, location: null })
    if (found.state === 'auth') return done('failed_auth', { error: why(found.message) })
    if (found.state === 'rate_limited') return done('rate_limited', { retryAt: found.retryAt })
    if (found.state === 'error') return done('unknown', { error: why(found.message) })
    // Looking again will not settle it, and sending could settle the same documents twice: a person decides.
    if (found.state === 'ambiguous') return done('needs_review', { error: knockOffUnclear(found.docNo) })
  }

  if (!PUSHABLE.includes(d.doc_type)) {
    return done('failed_validation', { error: `${LABEL[d.doc_type]} cannot be sent to AutoCount from Craft OS yet` })
  }
  const problem = checkPayload(d.doc_type, d.payload)
  if (problem) return done('failed_validation', { error: problem })

  const r = await ports.create(DOC[d.doc_type].path, withPushRef(d.doc_type, d.payload, d.push_ref))
  switch (r.kind) {
    case 'ok': {
      const fromLocation = docNoFromLocation(r.location)
      if (fromLocation) return done('posted', { docNo: fromLocation, location: r.location })
      const fromBody = docNoFromBody(r.body)
      if (fromBody) return done('posted', { docNo: fromBody, location: r.location })
      const found = await lookup(ports, d)
      if (found.state === 'found') return done('posted', { docNo: found.docNo, location: r.location })
      // AutoCount has it, so it must never be sent again: a person finds its number.
      return done('needs_review', { error: NUMBER_UNREAD })
    }
    case 'validation': return done('failed_validation', { error: r.message })
    case 'not_found': return done('failed_validation', { error: 'AutoCount has no such endpoint' })
    case 'auth': return done('failed_auth', { error: r.message })
    case 'rate_limited': return done('rate_limited', { retryAt: r.retryAt })
    case 'unknown': return done('unknown', { error: r.message })
  }
}

export async function pushQueue(
  ports: PushPorts, claim: () => Promise<DraftRow | null>, max = 20,
): Promise<{ pushed: number; outcomes: Record<Outcome, number> }> {
  const outcomes: Record<Outcome, number> = { posted: 0, failed_validation: 0, failed_auth: 0, rate_limited: 0, unknown: 0, needs_review: 0 }
  let pushed = 0
  while (pushed < max) {
    const d = await claim()
    if (!d) break
    const outcome = await pushOne(ports, d)
    outcomes[outcome]++
    pushed++
    if (outcome === 'rate_limited' || outcome === 'failed_auth') break
    await ports.sleep(PUSH_GAP_MS)
  }
  return { pushed, outcomes }
}

export interface SettlePorts {
  /** Ids of the approved knock-off drafts a posted receipt or payment left behind (SQL ac_finish). */
  children(parentId: string): Promise<string[]>
  claim(id: string): Promise<DraftRow | null>
  /** Server-side log. Gets a message only, never the error object (it may carry request details). */
  log(message: string): void
}

const errorMessage = (e: unknown) =>
  (e !== null && typeof e === 'object' && typeof (e as { message?: unknown }).message === 'string'
    ? (e as { message: string }).message : 'unrecognised error').slice(0, 300)

/**
 * Send the settlement knock-off of a parent that just posted. Its outcome, null when there is none, or 'unknown'
 * when sending it threw: the parent did post, so the caller still answers posted. A knock-off left mid-push is
 * picked up again by the queue, looking it up before any resend (ac_claim's stale-push rule).
 */
export async function pushSettlement(ports: PushPorts, s: SettlePorts, parentId: string): Promise<Outcome | null> {
  try {
    let settlement: Outcome | null = null
    for (const id of await s.children(parentId)) {
      await ports.sleep(PUSH_GAP_MS)
      const child = await s.claim(id)
      if (child) settlement = await pushOne(ports, child)
    }
    return settlement
  } catch (e) {
    s.log(`autocount push: the settlement of ${parentId} failed: ${errorMessage(e)}`)
    return 'unknown'
  }
}
