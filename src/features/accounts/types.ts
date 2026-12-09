export type DocType =
  | 'receipt' | 'payment' | 'journal' | 'purchase_invoice' | 'quotation' | 'invoice' | 'credit_note' | 'knock_off'
  | 'purchase_order' | 'purchase_return' | 'void' | 'amend' | 'customer' | 'supplier'

/** The types that exist as documents in AutoCount, so they can be opened, voided and printed. */
export type LedgerDocType = Exclude<DocType, 'void' | 'amend' | 'customer' | 'supplier'>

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
  /** Set once an approved void of this document has posted. */
  voided_at: string | null
  /** Set once an approved change to this document has posted. */
  amended_at?: string | null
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
  /** AutoCount's status text, e.g. 'Full Payment' or 'Pending'; '' when it has none. */
  status: string
  /** What is still owed, or null for a type that has no balance. */
  outstanding: number | null
  /** YYYY-MM-DD, or ''. */
  dueDate: string
}

/** A document as AutoCount holds it: the master, its lines and, for a receipt or payment, its payment methods. */
export interface LiveDocument {
  master?: Record<string, unknown>
  details?: Record<string, unknown>[]
  paymentDetails?: Record<string, unknown>[]
  [key: string]: unknown
}

export interface DocumentResult {
  document: LiveDocument
  /** The knock-offs that settled it; null when AutoCount could not say. */
  settledBy: { docNo: string; date: string; amount: number }[] | null
  /** Fingerprint of the live document; a change carries it so a stale one is refused. */
  basis: string
}

export interface AgingRow {
  partyCode: string
  partyName: string
  docNo: string
  docDate: string
  dueDate: string
  total: number
  outstanding: number
}
