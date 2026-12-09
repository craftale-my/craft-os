// Edge Function: autocount
//
// The only place that talks to AutoCount Cloud Accounting. The Key ID and API Key live here as function
// secrets, never in a browser. It reads and creates; it never changes or removes a posted document (client.ts).
//
// Actions (POST { action, ... }) and who may call them are in access.ts:
//   test_connection — (approve) read the company profile
//   sync_master     — (approve) copy master data into ac_master now
//   push            — (approve) { draftId }  send one approved draft
//   list_documents  — (any)     { docType, from, to, page }  live documents in AutoCount, cached 60 s
//   get_document    — (any)     { docType, docNo }  one live document
//   open_items      — (any)     { accNo, date }  a customer's or supplier's open documents on that date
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
import { DOC, type DocType } from './documents.ts'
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

const docType = (v: unknown): DocType => {
  if (typeof v === 'string' && Object.hasOwn(DOC, v)) return v as DocType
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

const cache = new Map<string, { at: number; value: unknown }>()
const CACHE_MS = 60_000

async function actionList(cfg: AcConfig, body: Record<string, unknown>) {
  const type = docType(body.docType)
  const from = str(body.from)
  const to = str(body.to)
  const page = Math.max(1, Math.trunc(num(body.page)) || 1)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) throw new Refusal('from and to are dates (YYYY-MM-DD)')
  const key = `${type}|${from}|${to}|${page}`
  const hit = cache.get(key)
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.value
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
    }
  })
  const value = { rows, more: list.length >= 100 }
  cache.set(key, { at: Date.now(), value })
  return value
}

async function actionGet(cfg: AcConfig, body: Record<string, unknown>) {
  const type = docType(body.docType)
  const docNo = str(body.docNo)
  if (!docNo) throw new Refusal('docNo is required')
  const r = mustBeOk(await acRequest(cfg, fetch, 'GET', DOC[type].path, { query: { docNo } }))
  return { document: r.body }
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
      default: return json({ error: 'Unknown action' }, 400)
    }
  } catch (e) {
    if (e instanceof Refusal) return json({ error: e.message }, e.status)
    console.error(e instanceof Error ? e.message : e)
    return json({ error: 'Unexpected error' }, 500)
  }
})
