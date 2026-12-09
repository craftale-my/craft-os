// HTTP to AutoCount Cloud Accounting's Integration API. The only file that builds a request.
// Reads and creates, plus a short list of changes (void, knock-off delete, an approved change to a posted document,
// customer, supplier and tax entity update, quotation and purchase order status): every other change is refused here,
// before a request is made, whatever permissions the API key has.

export interface AcConfig {
  baseUrl: string
  accountBookId: string
  keyId: string
  apiKey: string
  timeoutMs?: number
}

export type AcReply =
  | { kind: 'ok'; status: number; body: unknown; location: string | null }
  | { kind: 'not_found' }
  | { kind: 'validation'; message: string }
  | { kind: 'auth'; message: string }
  | { kind: 'rate_limited'; retryAt: string | null }
  | { kind: 'unknown'; message: string }

export type FetchLike = (url: string, init: RequestInit) => Promise<Response>

export type AcMethod = 'GET' | 'POST' | 'PUT' | 'DELETE'

/** Documents: POST creates one, POST <path>/listing searches them. */
const DOCUMENT_PATHS: readonly string[] = [
  '/journalentry', '/payment', '/knockoffentry', '/purchaseinvoice', '/quotation', '/invoice', '/creditnote',
  '/purchaseorder', '/purchasereturn',
]

/** POST to one of these creates a record. Nothing else is ever created. */
export const CREATE_PATHS: readonly string[] = [...DOCUMENT_PATHS, '/debtor', '/creditor', '/taxentity']

/** POST searches that take filters in the body and change nothing. */
const SEARCH_PATHS: readonly string[] = ['/account/listing', '/product/listing', '/product/balancequantity']

/** POST <path>/void. A knock-off has no void: it is deleted instead. */
const VOID_PATHS: readonly string[] = [
  '/journalentry', '/payment', '/purchaseinvoice', '/quotation', '/invoice', '/creditnote', '/purchaseorder', '/purchasereturn',
]
/** PUT <path>?docNo= replaces a posted document (an approved change). A knock-off is never changed, only deleted. */
const PUT_PATHS: readonly string[] = [
  ...VOID_PATHS, '/debtor', '/creditor', '/taxentity', '/quotation/updatestatus', '/purchaseorder/updatestatus',
]
const DELETE_PATHS: readonly string[] = ['/knockoffentry']

export function isAllowed(method: string, path: string): boolean {
  const p = path.toLowerCase()
  if (method === 'PUT') return PUT_PATHS.includes(p)
  if (method === 'DELETE') return DELETE_PATHS.includes(p)
  if (p.endsWith('/void')) return method === 'POST' && VOID_PATHS.includes(p.slice(0, -'/void'.length))
  if (p.endsWith('/updatestatus')) return false
  if (method === 'GET') return true
  if (method !== 'POST') return false
  if (SEARCH_PATHS.includes(p)) return true
  if (p.endsWith('/listing')) return DOCUMENT_PATHS.includes(p.slice(0, -'/listing'.length))
  return CREATE_PATHS.includes(p)
}

/** AutoCount's listings answer in PascalCase, its single reads in camelCase. */
export function field(row: unknown, name: string): unknown {
  if (row === null || typeof row !== 'object') return undefined
  const rec = row as Record<string, unknown>
  if (name in rec) return rec[name]
  const want = name.toLowerCase()
  for (const k of Object.keys(rec)) if (k.toLowerCase() === want) return rec[k]
  return undefined
}

async function readBody(res: Response): Promise<unknown> {
  const text = await res.text()
  if (!text) return null
  try { return JSON.parse(text) } catch { return text }
}

const messageOf = (body: unknown, status: number): string => {
  const m = field(body, 'message')
  return typeof m === 'string' && m.trim() ? m : `HTTP ${status}`
}

/** A time AutoCount sent, as an ISO string, or null when it cannot be read. */
function isoOrNull(v: string | null): string | null {
  if (!v) return null
  const t = Date.parse(v)
  return Number.isNaN(t) ? null : new Date(t).toISOString()
}

export async function acRequest(
  cfg: AcConfig, fetchImpl: FetchLike, method: AcMethod, path: string,
  opts: { query?: Record<string, string | number | boolean>; body?: unknown } = {},
): Promise<AcReply> {
  if (!isAllowed(method, path)) throw new Error(`${method} ${path} is not allowed`)
  const qs = new URLSearchParams()
  for (const [k, v] of Object.entries(opts.query ?? {})) qs.set(k, String(v))
  const url = `${cfg.baseUrl}/${cfg.accountBookId}${path}${qs.size ? `?${qs}` : ''}`
  const headers: Record<string, string> = { 'Key-ID': cfg.keyId, 'API-Key': cfg.apiKey, Accept: 'application/json' }
  const init: RequestInit = { method, headers, signal: AbortSignal.timeout(cfg.timeoutMs ?? 20000) }
  if (method === 'POST' || method === 'PUT') {
    headers['Content-Type'] = 'application/json'
    init.body = JSON.stringify(opts.body ?? {})
  }

  let res: Response
  try {
    res = await fetchImpl(url, init)
  } catch (e) {
    return { kind: 'unknown', message: e instanceof Error ? e.message : String(e) }
  }
  if (res.status === 429) return { kind: 'rate_limited', retryAt: isoOrNull(res.headers.get('x-rate-limit-reset')) }
  if (res.status === 404) return { kind: 'not_found' }
  if (res.status >= 500) return { kind: 'unknown', message: `HTTP ${res.status}` }
  if (res.status < 200 || (res.status >= 300 && res.status < 400)) return { kind: 'unknown', message: `HTTP ${res.status}` }
  let body: unknown
  try {
    body = await readBody(res)
  } catch (e) {
    // The request may have been applied: the caller must treat this as an unknown outcome, never a throw.
    return { kind: 'unknown', message: e instanceof Error ? e.message : String(e) }
  }
  if (res.status === 401 || res.status === 403) return { kind: 'auth', message: messageOf(body, res.status) }
  if (res.status >= 400) return { kind: 'validation', message: messageOf(body, res.status) }
  return { kind: 'ok', status: res.status, body, location: res.headers.get('location') }
}
