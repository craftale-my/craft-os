import type { AcDraft, DocType } from './types'

export const TYPE_LABEL: Record<DocType, string> = {
  journal: 'Journal entry', receipt: 'Receipt', payment: 'Payment', purchase_invoice: 'Purchase invoice',
  quotation: 'Quotation', invoice: 'Invoice', credit_note: 'Credit note', knock_off: 'Knock-off',
}

const BASE: Partial<Record<DocType, string>> = {
  journal: '/accounts/journal', receipt: '/accounts/receipts', payment: '/accounts/payments', knock_off: '/accounts/knockoffs',
}

/** Where a draft opens, or null for a document type that has no page yet. */
export const draftPath = (d: Pick<AcDraft, 'id' | 'doc_type'>): string | null => (BASE[d.doc_type] ? `${BASE[d.doc_type]}/${d.id}` : null)
