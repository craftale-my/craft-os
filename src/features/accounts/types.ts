export type DocType =
  | 'receipt' | 'payment' | 'journal' | 'purchase_invoice' | 'quotation' | 'invoice' | 'credit_note' | 'knock_off'

export type DraftStatus = 'draft' | 'submitted' | 'approved' | 'pushing' | 'posted' | 'failed' | 'unknown' | 'needs_review' | 'rejected'

export interface AcDraft {
  id: string
  push_ref: string
  doc_type: DocType
  status: DraftStatus
  payload: Record<string, unknown>
  doc_date: string
  party_code: string | null
  total: number
  description: string
  created_by: string
  created_at: string
  updated_at: string
  submitted_at: string | null
  approved_by: string | null
  approved_at: string | null
  reject_reason: string | null
  fail_kind: 'validation' | 'auth' | null
  autocount_doc_no: string | null
  last_error: string | null
  /** The receipt or payment this knock-off settles, when the system created it. */
  parent_id: string | null
}

export type MasterKind =
  | 'account' | 'debtor' | 'creditor' | 'product' | 'payment_method' | 'department' | 'location'
  | 'tax_code' | 'journal_type' | 'credit_term'

export const MANUAL_KINDS: readonly MasterKind[] = ['journal_type', 'tax_code', 'credit_term']
export const SYNCED_KINDS: readonly MasterKind[] = ['account', 'debtor', 'creditor', 'product', 'payment_method', 'department', 'location']

export interface MasterRow {
  kind: MasterKind
  code: string
  name: string
  is_active: boolean
  source: 'autocount' | 'manual'
}

/** A document already in AutoCount, as the `autocount` function lists it. */
export interface LiveRow {
  docNo: string
  docDate: string
  description: string
  /** Who a receipt is from or a payment is to; '' for other document types. */
  party: string
  total: number
  cancelled: boolean
  ref: string
}
