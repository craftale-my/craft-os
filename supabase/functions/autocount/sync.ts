// Copy AutoCount's master data into ac_master. Rows AutoCount no longer returns are retired (is_active false),
// never deleted: old drafts still point at their codes.
import { field, type AcReply } from './client.ts'

export type SyncKind = 'account' | 'debtor' | 'creditor' | 'product' | 'payment_method' | 'department' | 'location'
export const SYNC_KINDS: readonly SyncKind[] = ['account', 'debtor', 'creditor', 'product', 'payment_method', 'department', 'location']

export interface MasterRow {
  kind: SyncKind
  code: string
  name: string
  is_active: boolean
  source: 'autocount'
  raw: unknown
  synced_at: string
}

export interface SyncPorts {
  call(method: 'GET' | 'POST', path: string, query: Record<string, string | number | boolean>, body?: unknown): Promise<AcReply>
  upsert(rows: MasterRow[]): Promise<void>
  retire(kind: SyncKind, beforeIso: string): Promise<void>
  /** How many rows of this kind copied from AutoCount are active in Craft OS now. */
  activeCount(kind: SyncKind): Promise<number>
  sleep(ms: number): Promise<void>
}

const MAX_PAGES = 50
const PAGE_GAP_MS = 700

const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '')

interface Source {
  method: 'GET' | 'POST'
  path: string
  query(page: number): Record<string, string | number | boolean>
  body?(page: number): unknown
  code(row: unknown): string
  name(row: unknown): string
  active?(row: unknown): boolean
}

const SOURCES: Record<SyncKind, Source> = {
  account: {
    method: 'POST', path: '/account/listing', query: page => ({ leafOnly: true, page }), body: () => ({}),
    code: r => str(field(r, 'accNo')), name: r => str(field(r, 'description')),
  },
  debtor: {
    method: 'GET', path: '/debtor/listing', query: page => ({ activeOnly: true, page }),
    code: r => str(field(r, 'accNo')), name: r => str(field(r, 'companyName')),
  },
  creditor: {
    method: 'GET', path: '/creditor/listing', query: page => ({ activeOnly: true, page }),
    code: r => str(field(r, 'accNo')), name: r => str(field(r, 'companyName')),
  },
  product: {
    method: 'POST', path: '/product/listing', query: () => ({}), body: page => ({ page }),
    code: r => str(field(field(r, 'product'), 'productCode')), name: r => str(field(field(r, 'product'), 'productName')),
    active: r => str(field(field(r, 'product'), 'status')) === 'A',
  },
  payment_method: {
    method: 'GET', path: '/paymentmethod/listing', query: page => ({ activeOnly: true, page }),
    code: r => str(field(r, 'paymentMethod')), name: r => str(field(r, 'paymentMethod')),
  },
  department: {
    method: 'GET', path: '/department/listing', query: page => ({ leafOnly: true, activeOnly: true, page }),
    code: r => str(field(r, 'deptNo')), name: r => str(field(r, 'description')),
  },
  location: {
    method: 'GET', path: '/location/listing', query: page => ({ activeOnly: true, page }),
    code: r => str(field(r, 'location')), name: r => str(field(r, 'description')),
  },
}

const reason = (r: AcReply): string =>
  r.kind === 'ok' ? '' : r.kind === 'not_found' ? 'HTTP 404' : r.kind === 'rate_limited' ? 'rate limit reached' : r.message

export async function syncKind(ports: SyncPorts, kind: SyncKind, nowIso: string): Promise<number> {
  const src = SOURCES[kind]
  let count = 0
  let seen = 0
  let done = false
  for (let page = 1; page <= MAX_PAGES; page++) {
    if (page > 1) await ports.sleep(PAGE_GAP_MS)
    const r = await ports.call(src.method, src.path, src.query(page), src.body?.(page))
    if (r.kind !== 'ok') throw new Error(reason(r))
    const data = field(r.body, 'data')
    if (!Array.isArray(data)) throw new Error('unexpected listing reply')
    const rows = data
    const coded = rows
      .map(row => ({
        kind, code: src.code(row), name: src.name(row), is_active: src.active ? src.active(row) : true,
        source: 'autocount' as const, raw: row, synced_at: nowIso,
      }))
      .filter(m => m.code !== '')
    // A page of rows where none has a code means the reply shape changed: never go on to retire everything.
    if (rows.length > 0 && coded.length === 0) throw new Error('no usable rows in the listing reply')
    // Postgres cannot upsert one code twice in a statement: keep the last occurrence, in order of last appearance.
    const byCode = new Map<string, MasterRow>()
    for (const m of coded) { byCode.delete(m.code); byCode.set(m.code, m) }
    const mapped = [...byCode.values()]
    if (mapped.length) await ports.upsert(mapped)
    count += mapped.length
    seen += rows.length
    const total = field(r.body, 'totalCount')
    // An empty page before totalCount rows were read means the listing broke off: retiring now would drop real rows.
    if (rows.length === 0 && typeof total === 'number' && total > seen) throw new Error('listing ended early')
    // A short page is not the last page: only an empty page, or having read totalCount rows, ends the copy.
    if (rows.length === 0 || (typeof total === 'number' && seen >= total)) { done = true; break }
  }
  if (!done) throw new Error('too many pages')
  // An empty answer while Craft OS still has active rows is more likely a fault than a real empty list.
  if (count === 0 && (await ports.activeCount(kind)) > 0) throw new Error('AutoCount returned no rows; kept the existing list')
  await ports.retire(kind, nowIso)
  return count
}

export async function syncAll(ports: SyncPorts, nowIso: string) {
  const counts: Partial<Record<SyncKind, number>> = {}
  const errors: Partial<Record<SyncKind, string>> = {}
  for (const kind of SYNC_KINDS) {
    try {
      counts[kind] = await syncKind(ports, kind, nowIso)
    } catch (e) {
      errors[kind] = e instanceof Error ? e.message : String(e)
    }
    await ports.sleep(PAGE_GAP_MS)
  }
  return { counts, errors }
}
