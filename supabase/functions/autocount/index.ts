// Edge Function: autocount
//
// The only place that talks to AutoCount Cloud Accounting. The Key ID and API Key live here as function
// secrets, never in a browser. It reads and creates; the only changes it makes are the short list client.ts
// allows (voids, knock-off deletes, changes to posted documents, customer, supplier and tax entity updates from
// approved drafts, and status marks).
//
// Actions (POST { action, ... }) and who may call them are in access.ts:
//   test_connection — (approve) read the company profile
//   sync_master     — (approve) copy master data into ac_master now
//   push            — (approve) { draftId }  send one approved draft
//   list_documents  — (any)     { docType, from, to, page }  live documents in AutoCount, cached 60 s
//   get_document    — (any)     { docType, docNo }  one live document, what settled it, and its fingerprint (basis)
//   open_items      — (any)     { accNo, date }  a customer's or supplier's open documents on that date
//   aging           — (any)     { side }  unpaid invoices (customer) or bills (supplier), cached 5 min per side
//   get_party       — (any)     { side, code }  one live customer or supplier record and its tax details
//   company_profile — (any)     the company's name and address, cached 1 hour
//   tax_entities    — (any)     AutoCount's tax entities (first page), cached 60 s
//   get_tax_entity  — (any)     { id }  one full tax entity
//   statement       — (any)     { side, code, from, to }  a customer's or supplier's statement, cached 60 s
//   dashboard       — (any)     the Overview's figures, cached 5 min
//   set_status      — (any)     { docType, docNo, status, lostReason? }  mark a quotation or purchase order
//   push_queue      — (job)     send every draft that is waiting, one per second, at most 20 per run
//   sync_job        — (job)     the nightly master-data sync
// (approve) / (any) = a Craft OS login with accounts_approve / either accounts capability, checked here
//                     (the function is deployed with --no-verify-jwt).
// (job)             = header x-autocount-job-secret equal to the function secret AUTOCOUNT_JOB_SECRET; pg_cron
//                     sends it through pg_net (supabase/migration-2026-12-09-accounts-cron.sql).
//
// Deploy: supabase functions deploy autocount --project-ref <ref> --no-verify-jwt
// Design: docs/superpowers/specs/2026-12-04-accounts-frontend-design.md

import { createClient, type SupabaseClient } from 'jsr:@supabase/supabase-js@2'
import { resolveSecretKey } from '../_shared/secretKey.ts'
import { ACTIONS, decide, secretMatches } from './access.ts'
import { acRequest, field, type AcConfig, type AcReply } from './client.ts'
import {
  AMENDABLE, DOC, HAS_KNOCKOFF_DETAILS, agingRows, agingUnknownParties, amendTarget, fingerprint, isCashDocOf, isLedger, linksToTaxEntity,
  readOpenItems, readPages, settledBy, statusBody, statusLogLine, voidTarget, type LedgerDocType,
} from './documents.ts'
import { STATEMENT_SOURCES, addDays, buildDashboard, buildStatement, statementPeriodProblem } from './ledger.ts'
import { memo } from './memo.ts'
import { pushOne, pushQueue, pushSettlement, type DraftRow, type PushPorts } from './push.ts'
import { syncAll, type SyncPorts } from './sync.ts'

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } })

class Refusal extends Error {
  constructor(message: string, readonly status = 400) { super(message) }
}

const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms))
const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '')
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0)

function config(): AcConfig {
  const accountBookId = Deno.env.get('AUTOCOUNT_ACCOUNT_BOOK_ID') ?? ''
  const keyId = Deno.env.get('AUTOCOUNT_KEY_ID') ?? ''
  const apiKey = Deno.env.get('AUTOCOUNT_API_KEY') ?? ''
  const missing = [
    !accountBookId && 'AUTOCOUNT_ACCOUNT_BOOK_ID', !keyId && 'AUTOCOUNT_KEY_ID', !apiKey && 'AUTOCOUNT_API_KEY',
  ].filter(Boolean)
  if (missing.length) throw new Refusal(`AutoCount is not set up: missing ${missing.join(', ')}`, 500)
  return { baseUrl: 'https://accounting-api.autocountcloud.com', accountBookId, keyId, apiKey }
}

/** Turn a reply that is not ok into the error the caller sees. */
function mustBeOk(r: AcReply): Extract<AcReply, { kind: 'ok' }> {
  if (r.kind === 'ok') return r
  if (r.kind === 'auth') throw new Refusal(`AutoCount refused the API key: ${r.message}`, 502)
  if (r.kind === 'rate_limited') throw new Refusal('AutoCount is busy (rate limit). Try again in a minute.', 503)
  if (r.kind === 'not_found') throw new Refusal('AutoCount has no such document', 404)
  throw new Refusal(`AutoCount: ${r.message}`, r.kind === 'validation' ? 400 : 502)
}

const docType = (v: unknown): LedgerDocType => {
  if (typeof v === 'string' && isLedger(v as LedgerDocType)) return v as LedgerDocType
  throw new Refusal('docType is not a known document type')
}

// ── Actions ─────────────────────────────────────────────────────────────────
async function actionTestConnection(cfg: AcConfig) {
  const r = mustBeOk(await acRequest(cfg, fetch, 'GET', '/companyprofile'))
  return { ok: true, companyName: str(field(r.body, 'companyName')) }
}

async function actionSync(admin: SupabaseClient, cfg: AcConfig) {
  const ports: SyncPorts = {
    call: (method, path, query, body) => acRequest(cfg, fetch, method, path, { query, body }),
    upsert: async (rows) => {
      const { error } = await admin.from('ac_master').upsert(rows, { onConflict: 'kind,code' })
      if (error) throw error
    },
    retire: async (kind, beforeIso) => {
      const { error } = await admin.from('ac_master').update({ is_active: false })
        .eq('kind', kind).eq('source', 'autocount').lt('synced_at', beforeIso)
      if (error) throw error
    },
    activeCount: async (kind) => {
      const { count, error } = await admin.from('ac_master').select('code', { count: 'exact', head: true })
        .eq('kind', kind).eq('source', 'autocount').eq('is_active', true)
      if (error) throw error
      return count ?? 0
    },
    sleep,
  }
  return syncAll(ports, new Date().toISOString())
}

function pushPorts(admin: SupabaseClient, cfg: AcConfig): PushPorts {
  return {
    create: (path, body) => acRequest(cfg, fetch, 'POST', path, { body }),
    list: (path, body) => acRequest(cfg, fetch, 'POST', path, { body }),
    // Only drafts of the same type on the same party account: the lookup matches nothing on another account.
    takenDocNos: async (type, exceptDraftId, partyCode) => {
      if (!partyCode) return []
      const { data, error } = await admin.from('ac_drafts').select('autocount_doc_no')
        .eq('doc_type', type).eq('party_code', partyCode).neq('id', exceptDraftId).not('autocount_doc_no', 'is', null)
      if (error) throw error
      return (data ?? []).map(r => String(r.autocount_doc_no))
    },
    finish: async (id, outcome, f, attempt) => {
      const { error } = await admin.rpc('ac_finish', {
        p_id: id, p_outcome: outcome, p_doc_no: f.docNo ?? null, p_location: f.location ?? null,
        p_error: f.error ?? null, p_retry_at: f.retryAt ?? null, p_attempt: attempt,
      })
      if (error) throw error
    },
    sleep,
    get: (path, query) => acRequest(cfg, fetch, 'GET', path, { query }),
    voidDoc: (path, docNo, reason) => acRequest(cfg, fetch, 'POST', `${path}/void`, { query: { docNo }, body: { voidReason: reason } }),
    remove: (path, docNo) => acRequest(cfg, fetch, 'DELETE', path, { query: { docNo } }),
    put: (path, query, body) => acRequest(cfg, fetch, 'PUT', path, { query, body }),
    // Same row shape sync.ts writes, so the nightly sync simply overwrites it.
    saveParty: async (kind, code, name, isActive, raw) => {
      const { error } = await admin.from('ac_master').upsert(
        { kind, code, name, is_active: isActive, source: 'autocount', raw, synced_at: new Date().toISOString() },
        { onConflict: 'kind,code' })
      if (error) throw error
    },
  }
}

async function claim(admin: SupabaseClient, id: string | null): Promise<DraftRow | null> {
  const { data, error } = await admin.rpc('ac_claim', { p_id: id })
  if (error) throw error
  const rows = (data ?? []) as DraftRow[]
  return rows[0] ?? null
}

async function actionPush(admin: SupabaseClient, cfg: AcConfig, body: Record<string, unknown>) {
  const id = str(body.draftId)
  if (!id) throw new Refusal('draftId is required')
  const d = await claim(admin, id)
  if (!d) throw new Refusal('This document is not waiting to be sent', 409)
  const ports = pushPorts(admin, cfg)
  const outcome = await pushOne(ports, d)
  if (outcome === 'posted' && (d.doc_type === 'void' || d.doc_type === 'amend')) {
    // The voided or changed document's list must not show it as it was for another minute.
    const target = d.doc_type === 'void' ? voidTarget(d.payload) : amendTarget(d.payload)
    if (target) forget(target.docType)
    for (const k of ['aging', 'statement', 'dashboard']) forget(k)
  }
  if (outcome === 'posted' && (d.doc_type === 'customer' || d.doc_type === 'supplier')) forget('tax_entities')
  if (outcome !== 'posted') return { outcome }
  // A receipt or payment that settles invoices left a knock-off draft behind (SQL ac_finish): send it now.
  // The parent is posted whatever happens here: a failure answers settlement 'unknown', never an error.
  const settlement = await pushSettlement(ports, {
    children: async (parentId) => {
      const { data, error } = await admin.from('ac_drafts').select('id').eq('parent_id', parentId).eq('status', 'approved')
      if (error) throw error
      return (data ?? []).map(c => String(c.id))
    },
    claim: (childId) => claim(admin, childId),
    log: (message) => console.error(message),
  }, d.id)
  return { outcome, settlement }
}

/** Open items of a customer or supplier account on a date: what a knock-off or a settlement can use. */
async function actionOpenItems(cfg: AcConfig, body: Record<string, unknown>) {
  const accNo = str(body.accNo)
  const date = str(body.date)
  if (!accNo) throw new Refusal('accNo is required')
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Refusal('date is a date (YYYY-MM-DD)')
  const r = mustBeOk(await acRequest(cfg, fetch, 'GET', '/knockoffentry/outstandingtransactions', { query: { accNo, docDate: date } }))
  const list = Array.isArray(r.body) ? r.body : []
  const rows = list.map((row) => {
    const amount = num(field(row, 'amount'))
    const knocked = num(field(row, 'knockOffAmount'))
    // AutoCount signs the amount (invoice +, receipt -) and reports what is already knocked off as a positive figure.
    const outstanding = Math.round((Math.abs(amount) - Math.abs(knocked)) * 100) / 100
    return {
      docNo: str(field(row, 'docNo')), docType: str(field(row, 'sourceType')), docDate: str(field(row, 'docDate')).slice(0, 10),
      amount, outstanding, side: amount >= 0 ? 'debit' : 'credit',
    }
  }).filter(x => x.docNo && x.outstanding > 0)
  return { rows }
}

const CACHE_MS = 60_000
/** forget(prefix) drops every cached answer whose key starts with this document type (or 'aging'). */
const { remember, forget } = memo()

async function actionList(cfg: AcConfig, body: Record<string, unknown>) {
  const type = docType(body.docType)
  const from = str(body.from)
  const to = str(body.to)
  const page = Math.max(1, Math.trunc(num(body.page)) || 1)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) throw new Refusal('from and to are dates (YYYY-MM-DD)')
  return remember(`${type}|${from}|${to}|${page}`, CACHE_MS, async () => {
    const spec = DOC[type]
    const r = mustBeOk(await acRequest(cfg, fetch, 'GET', `${spec.path}/listing`, {
      query: { page, startDate: from, endDate: to, ...(spec.cashDocType ? { docType: spec.cashDocType } : {}) },
    }))
    const data = field(r.body, 'data')
    const list = Array.isArray(data) ? data : []
    const rows = list.map((row) => {
      const m = field(row, 'master')
      const total = [field(m, 'netTotal'), field(m, 'netTotalDR'), field(m, 'localNetTotal'), field(m, 'localNetTotalDR'), field(m, 'total'), field(m, 'totalDR')].find(v => typeof v === 'number')
      return {
        docNo: str(field(m, 'docNo')), docDate: str(field(m, 'docDate')).slice(0, 10), description: str(field(m, 'description')),
        party: str(field(m, 'dealWith')) || str(field(m, 'companyName')) || str(field(m, 'debtorName')) || str(field(m, 'creditorName')),
        total: num(total), cancelled: field(m, 'cancelled') === true, ref: spec.refField ? str(field(m, spec.refField)) : '',
        status: str(field(m, 'status')),
        outstanding: typeof field(m, 'outstandingAmount') === 'number' ? field(m, 'outstandingAmount') as number : null,
        dueDate: str(field(m, 'dueDate')).slice(0, 10),
      }
    })
    return { rows, more: list.length >= 100 }
  })
}

async function actionGet(cfg: AcConfig, body: Record<string, unknown>) {
  const type = docType(body.docType)
  const docNo = str(body.docNo)
  if (!docNo) throw new Refusal('docNo is required')
  const r = mustBeOk(await acRequest(cfg, fetch, 'GET', DOC[type].path, { query: { docNo } }))
  // A receipt and a payment voucher share /payment: the other kind is not the document asked for.
  if (!isCashDocOf(type, r.body)) throw new Refusal('AutoCount has no such document', 404)
  // What settled it is a second read; when that fails the document still shows (settledBy null).
  let settled: ReturnType<typeof settledBy> | null = []
  if (HAS_KNOCKOFF_DETAILS.includes(type)) {
    const k = await acRequest(cfg, fetch, 'GET', `${DOC[type].path}/knockoffdetails`, { query: { docNo } })
    settled = k.kind === 'ok' ? settledBy(k.body) : k.kind === 'not_found' ? [] : null
  }
  // What a change entered now starts from (special.ts pushAmend compares it before sending).
  const basis = AMENDABLE.includes(type) ? await fingerprint(type, r.body) : ''
  return { document: r.body, settledBy: settled, basis }
}

const side = (v: unknown): 'customer' | 'supplier' => {
  if (v === 'customer' || v === 'supplier') return v
  throw new Refusal('side must be customer or supplier')
}

/** Today in Malaysia (UTC+8, no daylight saving), as YYYY-MM-DD. */
const todayMy = () => new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 10)

const AGING_MAX_PAGES = 20
/** One AutoCount call per supplier with unpaid bills; the rate limit is 100 a minute. */
const AGING_MAX_PARTIES = 60

async function actionAging(cfg: AcConfig, body: Record<string, unknown>) {
  const s = side(body.side)
  return remember(`aging|${s}`, 5 * 60_000, async () => {
    const to = todayMy()
    const start = new Date(`${to}T00:00:00Z`)
    start.setUTCMonth(start.getUTCMonth() - 24)
    const from = start.toISOString().slice(0, 10)
    const path = DOC[s === 'customer' ? 'invoice' : 'purchase_invoice'].path
    const { rows, truncated } = await readPages(async (page) => {
      const r = mustBeOk(await acRequest(cfg, fetch, 'GET', `${path}/listing`, { query: { page, startDate: from, endDate: to } }))
      const data = field(r.body, 'data')
      if (!Array.isArray(data)) throw new Refusal('AutoCount sent an unexpected listing', 502)
      return data
    }, AGING_MAX_PAGES)
    // A purchase invoice carries no outstanding amount: read the open items of each supplier that has unpaid ones.
    const parties = agingUnknownParties(s, rows)
    const { open, truncated: partial } = await readOpenItems(parties.slice(0, AGING_MAX_PARTIES),
      (accNo) => acRequest(cfg, fetch, 'GET', '/knockoffentry/outstandingtransactions', { query: { accNo, docDate: to } }), sleep)
    return { rows: agingRows(s, rows, open), truncated: truncated || partial || parties.length > AGING_MAX_PARTIES }
  })
}

async function actionGetParty(cfg: AcConfig, body: Record<string, unknown>) {
  const s = side(body.side)
  const code = str(body.code)
  if (!code) throw new Refusal('code is required')
  const r = await acRequest(cfg, fetch, 'GET', s === 'customer' ? '/debtor' : '/creditor', { query: { code } })
  if (r.kind === 'not_found') throw new Refusal(`AutoCount has no such ${s}`, 404)
  const record = mustBeOk(r).body
  return { record, tax: await linkedTaxEntity(cfg, str(field(record, 'taxEntity'))) }
}

async function readTaxEntity(cfg: AcConfig, id: string): Promise<unknown | null> {
  const r = await acRequest(cfg, fetch, 'GET', '/taxentity', { query: { taxEntityId: id } })
  return r.kind === 'not_found' ? null : mustBeOk(r).body
}

/** The full tax entity a customer's or supplier's `taxEntity` text names, or null. */
async function linkedTaxEntity(cfg: AcConfig, link: string): Promise<unknown | null> {
  if (!link) return null
  const { rows } = await readPages(async (page) => {
    const data = field(mustBeOk(await acRequest(cfg, fetch, 'GET', '/taxentity/listing', { query: { page } })).body, 'data')
    if (!Array.isArray(data)) throw new Refusal('AutoCount sent an unexpected listing', 502)
    return data
  }, 10)
  const id = field(rows.find(row => linksToTaxEntity(row, link)), 'taxEntityId')
  return id === undefined || id === null ? null : readTaxEntity(cfg, String(id))
}

async function actionGetTaxEntity(cfg: AcConfig, body: Record<string, unknown>) {
  const id = typeof body.id === 'number' && Number.isFinite(body.id) ? String(body.id) : str(body.id)
  if (!id) throw new Refusal('id is required')
  const record = await readTaxEntity(cfg, id)
  if (record === null) throw new Refusal('AutoCount has no such tax entity', 404)
  return { record }
}

/** Every row of a document listing between two dates, at most `max` pages. */
async function readListing(cfg: AcConfig, type: LedgerDocType, from: string, to: string, max: number) {
  const spec = DOC[type]
  return readPages(async (page) => {
    const r = mustBeOk(await acRequest(cfg, fetch, 'GET', `${spec.path}/listing`, {
      query: { page, startDate: from, endDate: to, ...(spec.cashDocType ? { docType: spec.cashDocType } : {}) },
    }))
    const data = field(r.body, 'data')
    if (!Array.isArray(data)) throw new Refusal('AutoCount sent an unexpected listing', 502)
    return data
  }, max)
}

const LEDGER_MAX_PAGES = 10

async function actionStatement(cfg: AcConfig, body: Record<string, unknown>) {
  const s = side(body.side)
  const code = str(body.code)
  const from = str(body.from)
  const to = str(body.to)
  if (!code) throw new Refusal('code is required')
  const problem = statementPeriodProblem(from, to)
  if (problem) throw new Refusal(problem)
  return remember(`statement|${s}|${code.toUpperCase()}|${from}|${to}`, CACHE_MS, async () => {
    const today = todayMy()
    const p = await acRequest(cfg, fetch, 'GET', s === 'customer' ? '/debtor' : '/creditor', { query: { code } })
    if (p.kind === 'not_found') throw new Refusal(`AutoCount has no such ${s}`, 404)
    const party = { code: str(field(mustBeOk(p).body, 'accNo')) || code, name: str(field(mustBeOk(p).body, 'companyName')) }
    const open = mustBeOk(await acRequest(cfg, fetch, 'GET', '/knockoffentry/outstandingtransactions', { query: { accNo: party.code, docDate: today } })).body
    // Every movement from the start of the period to today: today's balance less them is the opening balance.
    const listings: Partial<Record<LedgerDocType, unknown[]>> = {}
    let truncated = false
    if (from <= today) {
      for (const type of STATEMENT_SOURCES[s]) {
        const read = await readListing(cfg, type, from, today, LEDGER_MAX_PAGES)
        listings[type] = read.rows
        truncated ||= read.truncated
      }
    }
    return buildStatement({ side: s, party, from, to, open: Array.isArray(open) ? open : [], listings, truncated })
  })
}

async function actionDashboard(cfg: AcConfig) {
  return remember('dashboard|', 5 * 60_000, async () => {
    const today = todayMy()
    const receivable = await actionAging(cfg, { side: 'customer' })
    const payable = await actionAging(cfg, { side: 'supplier' })
    const invoices = await readListing(cfg, 'invoice', addDays(today, -29), today, LEDGER_MAX_PAGES)
    const creditNotes = await readListing(cfg, 'credit_note', addDays(today, -29), today, LEDGER_MAX_PAGES)
    const quotations = await readListing(cfg, 'quotation', addDays(today, -364), today, LEDGER_MAX_PAGES)
    return buildDashboard({
      asOf: new Date().toISOString(), today, invoices: invoices.rows, creditNotes: creditNotes.rows, quotations: quotations.rows,
      receivable: receivable.rows, payable: payable.rows, payableTruncated: payable.truncated,
    })
  })
}

async function actionCompanyProfile(cfg: AcConfig) {
  return remember('company_profile|', 60 * 60_000, async () =>
    ({ profile: mustBeOk(await acRequest(cfg, fetch, 'GET', '/companyprofile')).body }))
}

async function actionTaxEntities(cfg: AcConfig) {
  return remember('tax_entities|', CACHE_MS, async () => {
    const data = field(mustBeOk(await acRequest(cfg, fetch, 'GET', '/taxentity/listing', { query: { page: 1 } })).body, 'data')
    return { rows: Array.isArray(data) ? data : [] }
  })
}

async function actionSetStatus(cfg: AcConfig, body: Record<string, unknown>, userId: string) {
  const built = statusBody(body.docType, body.status, body.lostReason)
  if ('error' in built) throw new Refusal(built.error)
  const docNo = str(body.docNo)
  if (!docNo) throw new Refusal('docNo is required')
  const type = body.docType as 'quotation' | 'purchase_order'
  mustBeOk(await acRequest(cfg, fetch, 'PUT', `${DOC[type].path}/updatestatus`, { query: { docNo }, body: built.body }))
  console.log(statusLogLine(type, docNo, String(body.status), userId))
  forget(type)
  return { ok: true }
}

// ── Entry ───────────────────────────────────────────────────────────────────
Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS })
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405)

  const url = Deno.env.get('SUPABASE_URL')
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY')
  const secretKey = resolveSecretKey()
  if (!url || !anonKey || !secretKey) return json({ error: 'Function is not configured: missing platform keys' }, 500)

  const parsed = await req.json().catch(() => null)
  const body: Record<string, unknown> = parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {}
  const action = str(body.action)
  const access = Object.hasOwn(ACTIONS, action) ? ACTIONS[action] : undefined
  if (!access) return json({ error: `action must be one of: ${Object.keys(ACTIONS).join(', ')}` }, 400)

  const caller = { jobSecretOk: false, hasUser: false, canApprove: false, canEntry: false }
  let userId = ''
  if (access === 'job') {
    caller.jobSecretOk = secretMatches(req.headers.get('x-autocount-job-secret'), Deno.env.get('AUTOCOUNT_JOB_SECRET'))
  } else {
    const authHeader = req.headers.get('Authorization')
    if (authHeader) {
      const asCaller = createClient(url, anonKey, {
        global: { headers: { Authorization: authHeader } },
        auth: { persistSession: false, autoRefreshToken: false },
      })
      const { data: userData, error: userErr } = await asCaller.auth.getUser(authHeader.replace(/^Bearer\s+/i, ''))
      caller.hasUser = !userErr && !!userData.user
      userId = userData?.user?.id ?? ''
      if (caller.hasUser) {
        const { data: approve } = await asCaller.rpc('has_accounts_cap', { p_cap: 'accounts_approve' })
        caller.canApprove = approve === true
        if (!caller.canApprove && access === 'any') {
          const { data: entry } = await asCaller.rpc('has_accounts_cap', { p_cap: 'accounts_entry' })
          caller.canEntry = entry === true
        }
      }
    }
  }
  const verdict = decide(access, caller)
  if (verdict === 401) return json({ error: access === 'job' ? 'Not allowed' : 'Invalid or missing session' }, 401)
  if (verdict === 403) return json({ error: 'You do not have access to Accounts' }, 403)

  const admin = createClient(url, secretKey, { auth: { persistSession: false, autoRefreshToken: false } })
  try {
    const cfg = config()
    switch (action) {
      case 'test_connection': return json(await actionTestConnection(cfg))
      case 'sync_master':
      case 'sync_job': return json(await actionSync(admin, cfg))
      case 'push': return json(await actionPush(admin, cfg, body))
      case 'push_queue': return json(await pushQueue(pushPorts(admin, cfg), () => claim(admin, null)))
      case 'list_documents': return json(await actionList(cfg, body))
      case 'get_document': return json(await actionGet(cfg, body))
      case 'open_items': return json(await actionOpenItems(cfg, body))
      case 'aging': return json(await actionAging(cfg, body))
      case 'get_party': return json(await actionGetParty(cfg, body))
      case 'company_profile': return json(await actionCompanyProfile(cfg))
      case 'tax_entities': return json(await actionTaxEntities(cfg))
      case 'get_tax_entity': return json(await actionGetTaxEntity(cfg, body))
      case 'statement': return json(await actionStatement(cfg, body))
      case 'dashboard': return json(await actionDashboard(cfg))
      case 'set_status': return json(await actionSetStatus(cfg, body, userId))
      default: return json({ error: 'Unknown action' }, 400)
    }
  } catch (e) {
    if (e instanceof Refusal) return json({ error: e.message }, e.status)
    console.error(e instanceof Error ? e.message : e)
    return json({ error: 'Unexpected error' }, 500)
  }
})
