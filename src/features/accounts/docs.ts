import type { AcDraft, DocType, LedgerDocType } from './types'

export const TYPE_LABEL: Record<DocType, string> = {
  journal: 'Journal entry', receipt: 'Receipt', payment: 'Payment', purchase_invoice: 'Purchase invoice',
  quotation: 'Quotation', invoice: 'Invoice', credit_note: 'Credit note', knock_off: 'Knock-off',
  purchase_order: 'Purchase order', purchase_return: 'Purchase return', void: 'Void', customer: 'Customer', supplier: 'Supplier',
}

const BASE: Record<DocType, string> = {
  journal: '/accounts/journal', receipt: '/accounts/receipts', payment: '/accounts/payments', knock_off: '/accounts/knockoffs',
  purchase_invoice: '/accounts/bills', quotation: '/accounts/quotations', invoice: '/accounts/invoices', credit_note: '/accounts/credit-notes',
  purchase_order: '/accounts/purchase-orders', purchase_return: '/accounts/purchase-returns', void: '/accounts/voids',
  // A customer's own page is /accounts/customers/<code>; its change drafts live one level down.
  customer: '/accounts/customers/drafts', supplier: '/accounts/suppliers/drafts',
}

const NOT_LEDGER: readonly DocType[] = ['void', 'customer', 'supplier']
export const isLedgerType = (t: string): t is LedgerDocType => Object.prototype.hasOwnProperty.call(BASE, t) && !NOT_LEDGER.includes(t as DocType)

/** The list page of a document type, or null when it has none. */
export const listPath = (t: DocType): string | null => (t === 'customer' || t === 'supplier' ? `/accounts/${t}s` : BASE[t] ?? null)

/** Where a draft opens, or null for a document type that has no page yet. */
export const draftPath = (d: Pick<AcDraft, 'id' | 'doc_type'>): string | null => (BASE[d.doc_type] ? `${BASE[d.doc_type]}/${d.id}` : null)

/** The page that shows a document as AutoCount holds it. */
export const viewPath = (t: LedgerDocType, docNo: string) => `/accounts/view/${t}/${encodeURIComponent(docNo)}`
export const printPath = (t: LedgerDocType, docNo: string) => `/accounts/print/${t}/${encodeURIComponent(docNo)}`

/** UI gate only; ac_discard enforces the same rule: the author, or an approver for a failed push. */
export const canDiscard = (
  draft: Pick<AcDraft, 'status' | 'created_by'> | null,
  userId: string | null | undefined,
  canApprove: boolean,
): boolean => {
  if (!draft) return false
  if (draft.status !== 'draft' && draft.status !== 'rejected' && draft.status !== 'failed') return false
  if (!!userId && draft.created_by === userId) return true
  return draft.status === 'failed' && canApprove
}
