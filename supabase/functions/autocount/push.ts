// Pushing an approved draft to AutoCount, exactly once.
// The rule that matters: when we do not know whether the last attempt created the document,
// we look for it by its reference before sending anything.
import type { AcReply } from './client.ts'
import { field } from './client.ts'
import {
  DOC, PUSHABLE, checkPayload, docNoFromBody, docNoFromLocation, findLive, listingBody, withPushRef, type DocType,
} from './documents.ts'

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
  /** AutoCount numbers other drafts of this type already own. Only asked for knock-offs, which carry no reference. */
  takenDocNos(docType: DocType, exceptDraftId: string): Promise<string[]>
  sleep(ms: number): Promise<void>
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
}

type Lookup =
  | { state: 'found'; docNo: string }
  | { state: 'absent' }
  | { state: 'auth'; message: string }
  | { state: 'rate_limited'; retryAt: string | null }
  | { state: 'error'; message: string }

/** Search documents created since a day before the draft was created (wide on purpose: the match is on a unique reference). */
async function lookup(ports: PushPorts, d: DraftRow): Promise<Lookup> {
  const from = new Date(new Date(d.created_at).getTime() - DAY_MS).toISOString()
  const taken = d.doc_type === 'knock_off' ? await ports.takenDocNos(d.doc_type, d.id) : []
  let seen = 0
  for (let page = 1; page <= MAX_LOOKUP_PAGES; page++) {
    const r = await ports.list(`${DOC[d.doc_type].path}/listing`, listingBody(d.doc_type, page, from, d.payload))
    if (r.kind === 'auth') return { state: 'auth', message: r.message }
    if (r.kind === 'rate_limited') return { state: 'rate_limited', retryAt: r.retryAt }
    if (r.kind !== 'ok') return { state: 'error', message: r.kind === 'not_found' ? 'HTTP 404' : r.message }
    const data = field(r.body, 'data')
    if (!Array.isArray(data)) return { state: 'error', message: 'unexpected listing reply' }
    const docNo = findLive(d.doc_type, data, d.push_ref, d.payload, taken)
    if (docNo) return { state: 'found', docNo }
    seen += data.length
    const total = field(r.body, 'totalCount')
    // A short page is not the last page: only an empty page, or having read totalCount rows, ends the search.
    if (data.length === 0 || (typeof total === 'number' && seen >= total)) return { state: 'absent' }
  }
  return { state: 'error', message: `more than ${MAX_LOOKUP_PAGES * PAGE_SIZE} documents to search` }
}

export async function pushOne(ports: PushPorts, d: DraftRow): Promise<Outcome> {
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
