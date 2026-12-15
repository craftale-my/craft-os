import { supabase } from '../../shared/lib/supabase'
import type { MethodInfo } from './cashbook'
import type { DashboardAnswer } from './dashboard'
import type { StatementAnswer } from './statement'
import type { OpenItem } from './knockoff'
import type { AcDraft, AgingRow, DocType, DocumentResult, DraftStatus, LedgerDocType, MasterKind, MasterRow } from './types'

const DRAFT_COLUMNS = 'id, push_ref, doc_type, status, payload, doc_date, party_code, total, description, created_by, created_at, ' +
  'updated_at, submitted_at, approved_by, approved_at, reject_reason, fail_kind, autocount_doc_no, last_error, parent_id, voided_at, amended_at'

export async function fetchDrafts(opts: { docType?: DocType; statuses?: DraftStatus[]; limit?: number } = {}): Promise<AcDraft[]> {
  let q = supabase.from('ac_drafts').select(DRAFT_COLUMNS).order('updated_at', { ascending: false }).limit(opts.limit ?? 200)
  if (opts.docType) q = q.eq('doc_type', opts.docType)
  if (opts.statuses?.length) q = q.in('status', opts.statuses)
  const { data, error } = await q
  if (error) throw new Error(`Loading documents failed: ${error.message}`)
  return (data ?? []) as unknown as AcDraft[]
}

export async function fetchDraft(id: string): Promise<AcDraft | null> {
  const { data, error } = await supabase.from('ac_drafts').select(DRAFT_COLUMNS).eq('id', id).maybeSingle()
  if (error) throw new Error(`Loading the document failed: ${error.message}`)
  return data as unknown as AcDraft | null
}

export interface SaveInput {
  id: string
  docType: DocType
  payload: Record<string, unknown>
  docDate: string
  partyCode: string | null
  total: number
  description: string
}

const rpc = async (fn: string, args: Record<string, unknown>): Promise<void> => {
  const { error } = await supabase.rpc(fn, args)
  if (error) throw new Error(error.message)
}

export const saveDraft = (i: SaveInput) => rpc('ac_save_draft', {
  p_id: i.id, p_doc_type: i.docType, p_payload: i.payload, p_doc_date: i.docDate,
  p_party_code: i.partyCode, p_total: i.total, p_description: i.description,
})
export const submitDraft = (id: string) => rpc('ac_submit', { p_id: id })
/**
 * Sends a document that needs no approval (a quotation) to AutoCount now. Never throws: whatever happens here, the
 * queue sends it within 5 minutes and the list shows how it went.
 */
export async function sendNow(id: string): Promise<void> {
  try {
    await callAutocount({ action: 'push', draftId: id })
  } catch {
    // the queue will send it
  }
}
/** Hides a draft for good (draft, rejected or failed). */
export const discardDraft = (id: string) => rpc('ac_discard', { p_id: id })
export const approveDraft = (id: string) => rpc('ac_approve', { p_id: id })
export const rejectDraft = (id: string, reason: string) => rpc('ac_reject', { p_id: id, p_reason: reason })
export const retryDraft = (id: string) => rpc('ac_retry', { p_id: id })
/** Settle a document that needs checking: AutoCount has it (its number), or it does not (send it again). */
export const resolveDraft = (id: string, action: 'mark_posted' | 'send_again', docNo: string | null) =>
  rpc('ac_resolve', { p_id: id, p_action: action, p_doc_no: docNo })

export async function fetchMaster(kind: MasterKind, activeOnly = true): Promise<MasterRow[]> {
  let q = supabase.from('ac_master').select('kind, code, name, is_active, source').eq('kind', kind).order('code').limit(5000)
  if (activeOnly) q = q.eq('is_active', true)
  const { data, error } = await q
  if (error) throw new Error(`Loading ${kind} list failed: ${error.message}`)
  return (data ?? []) as MasterRow[]
}

/** Active payment methods with the journal type AutoCount gives each (read from the synced record). */
export async function fetchPaymentMethods(): Promise<MethodInfo[]> {
  const { data, error } = await supabase.from('ac_master').select('code, raw').eq('kind', 'payment_method').eq('is_active', true).order('code')
  if (error) throw new Error(`Loading payment methods failed: ${error.message}`)
  return (data ?? []).map((r) => {
    const raw = (r.raw ?? {}) as Record<string, unknown>
    const pick = (name: string) => { const k = Object.keys(raw).find(x => x.toLowerCase() === name.toLowerCase()); return k ? raw[k] : undefined }
    return { code: String(r.code), journalType: String(pick('journalType') ?? ''), acceptChequeNo: pick('acceptChequeNo') === true }
  })
}

/** A customer's or supplier's open documents on a date, live from AutoCount. */
export async function fetchOpenItems(accNo: string, date: string): Promise<OpenItem[]> {
  const r = await callAutocount<{ rows: OpenItem[] }>({ action: 'open_items', accNo, date })
  if (!r.ok) throw new Error(r.error)
  return r.data.rows
}

const need = <T>(r: CallResult<T>): T => {
  if (!r.ok) throw new Error(r.error)
  return r.data
}

/** A document live from AutoCount, with the knock-offs that settled it (null when AutoCount could not say). */
export async function fetchDocument(docType: LedgerDocType, docNo: string): Promise<DocumentResult> {
  const r = need(await callAutocount<{ document?: DocumentResult['document']; settledBy?: DocumentResult['settledBy']; basis?: string }>({ action: 'get_document', docType, docNo }))
  return { document: r.document ?? {}, settledBy: Array.isArray(r.settledBy) ? r.settledBy : null, basis: typeof r.basis === 'string' ? r.basis : '' }
}

export type PartySide = 'customer' | 'supplier'

/** Every unpaid invoice (or bill) with its customer (or supplier). */
export async function fetchAging(side: PartySide): Promise<{ rows: AgingRow[]; truncated: boolean }> {
  const r = need(await callAutocount<{ rows?: AgingRow[]; truncated?: boolean }>({ action: 'aging', side }))
  return { rows: r.rows ?? [], truncated: r.truncated === true }
}

/** A customer's or supplier's full record, live, with the tax details it links to (null when it has none). */
export async function fetchParty(side: PartySide, code: string): Promise<{ record: Record<string, unknown>; tax: Record<string, unknown> | null }> {
  const r = need(await callAutocount<{ record: Record<string, unknown>; tax?: Record<string, unknown> | null }>({ action: 'get_party', side, code }))
  return { record: r.record, tax: r.tax && typeof r.tax === 'object' ? r.tax : null }
}

/** A customer's or supplier's statement for a period, live from AutoCount. */
export async function fetchStatement(side: PartySide, code: string, from: string, to: string): Promise<StatementAnswer> {
  return need(await callAutocount<StatementAnswer>({ action: 'statement', side, code, from, to }))
}

/** The Overview's figures: sales, what is owed each way, quotations. */
export async function fetchDashboard(): Promise<DashboardAnswer> {
  return need(await callAutocount<DashboardAnswer>({ action: 'dashboard' }))
}

export async function fetchCompanyProfile(): Promise<Record<string, unknown>> {
  return need(await callAutocount<{ profile?: Record<string, unknown> }>({ action: 'company_profile' })).profile ?? {}
}

export type DocStatus = 'pending' | 'success' | 'lost' | 'closed'

/** Marks a quotation or purchase order; it changes no ledger figure, so it needs no approval. */
export async function setDocStatus(docType: 'quotation' | 'purchase_order', docNo: string, status: DocStatus, lostReason?: string): Promise<void> {
  need(await callAutocount({ action: 'set_status', docType, docNo, status, ...(status === 'lost' && lostReason ? { lostReason } : {}) }))
}

/** The Craft OS draft that created a document, if one did. */
export async function fetchDraftByDocNo(docType: DocType, docNo: string): Promise<AcDraft | null> {
  const { data, error } = await supabase.from('ac_drafts').select(DRAFT_COLUMNS)
    .eq('doc_type', docType).eq('autocount_doc_no', docNo).eq('status', 'posted').order('created_at', { ascending: false }).limit(1)
  if (error) throw new Error(`Loading the document failed: ${error.message}`)
  return ((data ?? [])[0] as unknown as AcDraft | undefined) ?? null
}

export async function saveManual(kind: MasterKind, code: string, name: string): Promise<void> {
  const { error } = await supabase.from('ac_master')
    .upsert({ kind, code: code.trim(), name: name.trim(), source: 'manual', is_active: true }, { onConflict: 'kind,code' })
  if (error) throw new Error(error.message)
}

export async function deleteManual(kind: MasterKind, code: string): Promise<void> {
  const { error } = await supabase.from('ac_master').delete().eq('kind', kind).eq('code', code).eq('source', 'manual')
  if (error) throw new Error(error.message)
}

/** How many active rows each synced list holds, and when the newest row was copied. */
export async function fetchSyncSummary(kinds: readonly MasterKind[]): Promise<{ counts: Record<string, number>; lastSync: string | null }> {
  const counts: Record<string, number> = {}
  for (const kind of kinds) {
    const { count, error } = await supabase.from('ac_master').select('code', { count: 'exact', head: true }).eq('kind', kind).eq('is_active', true)
    if (error) throw new Error(error.message)
    counts[kind] = count ?? 0
  }
  const { data } = await supabase.from('ac_master').select('synced_at').eq('source', 'autocount')
    .order('synced_at', { ascending: false }).limit(1)
  return { counts, lastSync: (data?.[0]?.synced_at as string | undefined) ?? null }
}

export async function fetchStaffNames(ids: string[]): Promise<Record<string, string>> {
  const unique = [...new Set(ids.filter(Boolean))]
  if (!unique.length) return {}
  const { data, error } = await supabase.from('staff').select('id, name').in('id', unique)
  if (error) throw new Error(error.message)
  return Object.fromEntries((data ?? []).map(s => [s.id as string, s.name as string]))
}

export type CallResult<T> = { ok: true; data: T } | { ok: false; error: string }

/** POST to the `autocount` Edge Function; a non-2xx answer's reason is in its body. */
export async function callAutocount<T = Record<string, unknown>>(body: Record<string, unknown>): Promise<CallResult<T>> {
  const { data, error } = await supabase.functions.invoke('autocount', { body })
  if (error) {
    let detail = error.message
    const ctx = (error as { context?: Response }).context
    if (ctx && typeof ctx.json === 'function') {
      try {
        const parsed = await ctx.json()
        if (parsed?.error) detail = parsed.error
      } catch {
        // not JSON — keep the generic message
      }
    }
    return { ok: false, error: detail }
  }
  if (data?.error) return { ok: false, error: data.error }
  return { ok: true, data: data as T }
}
