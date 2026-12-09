import { describe, expect, it } from 'vitest'
import { CHANGEABLE, TYPE_LABEL, canDiscard, changePath, draftPath, isChangeable, isLedgerType, listPath, printPath, viewPath } from './docs'

describe('draftPath', () => {
  it('opens each document type on its own page', () => {
    expect(draftPath({ id: 'x', doc_type: 'journal' })).toBe('/accounts/journal/x')
    expect(draftPath({ id: 'x', doc_type: 'receipt' })).toBe('/accounts/receipts/x')
    expect(draftPath({ id: 'x', doc_type: 'payment' })).toBe('/accounts/payments/x')
    expect(draftPath({ id: 'x', doc_type: 'knock_off' })).toBe('/accounts/knockoffs/x')
    expect(draftPath({ id: 'x', doc_type: 'purchase_invoice' })).toBe('/accounts/bills/x')
    expect(draftPath({ id: 'x', doc_type: 'quotation' })).toBe('/accounts/quotations/x')
    expect(draftPath({ id: 'x', doc_type: 'invoice' })).toBe('/accounts/invoices/x')
    expect(draftPath({ id: 'x', doc_type: 'credit_note' })).toBe('/accounts/credit-notes/x')
    expect(listPath('credit_note')).toBe('/accounts/credit-notes')
    expect(TYPE_LABEL.knock_off).toBe('Knock-off')
  })

  it('gives the five newer types their paths and labels', () => {
    expect(draftPath({ id: 'x', doc_type: 'purchase_order' })).toBe('/accounts/purchase-orders/x')
    expect(draftPath({ id: 'x', doc_type: 'purchase_return' })).toBe('/accounts/purchase-returns/x')
    expect(draftPath({ id: 'x', doc_type: 'void' })).toBe('/accounts/voids/x')
    expect(draftPath({ id: 'x', doc_type: 'customer' })).toBe('/accounts/customers/drafts/x')
    expect(draftPath({ id: 'x', doc_type: 'supplier' })).toBe('/accounts/suppliers/drafts/x')
    expect(listPath('customer')).toBe('/accounts/customers')
    expect(listPath('void')).toBe('/accounts/voids')
    expect([TYPE_LABEL.purchase_order, TYPE_LABEL.purchase_return, TYPE_LABEL.void, TYPE_LABEL.customer, TYPE_LABEL.supplier])
      .toEqual(['Purchase order', 'Purchase return', 'Void', 'Customer', 'Supplier'])
  })

  it('builds view and print paths for ledger types only', () => {
    expect(viewPath('invoice', 'IV/000 1')).toBe('/accounts/view/invoice/IV%2F000%201')
    expect(printPath('credit_note', 'CN-1')).toBe('/accounts/print/credit_note/CN-1')
    expect(isLedgerType('knock_off')).toBe(true)
    expect(isLedgerType('void')).toBe(false)
    expect(isLedgerType('customer')).toBe(false)
    expect(isLedgerType('nonsense')).toBe(false)
  })
})

describe('type guards ignore inherited keys', () => {
  it('rejects prototype names', () => {
    expect(isLedgerType('toString')).toBe(false)
    expect(isLedgerType('constructor')).toBe(false)
  })
})

describe('canDiscard', () => {
  const d = (status: string, by = 'me') => ({ status, created_by: by }) as never
  it('lets the author discard a draft, rejected or failed document', () => {
    for (const s of ['draft', 'rejected', 'failed']) expect(canDiscard(d(s), 'me', false)).toBe(true)
  })
  it('refuses the author once the document is past that', () => {
    for (const s of ['submitted', 'approved', 'pushing', 'posted', 'unknown', 'needs_review']) expect(canDiscard(d(s), 'me', true)).toBe(false)
  })
  it('lets an approver discard only a failed document of someone else', () => {
    expect(canDiscard(d('failed', 'other'), 'me', true)).toBe(true)
    expect(canDiscard(d('draft', 'other'), 'me', true)).toBe(false)
    expect(canDiscard(d('rejected', 'other'), 'me', true)).toBe(false)
    expect(canDiscard(d('failed', 'other'), 'me', false)).toBe(false)
  })
  it('refuses with no draft or no user', () => {
    expect(canDiscard(null, 'me', true)).toBe(false)
    expect(canDiscard(d('draft'), null, false)).toBe(false)
    expect(canDiscard(d('draft'), undefined, false)).toBe(false)
  })
})

describe('change paths', () => {
  it('opens a change draft on the changes pages, and a change is not a ledger document', () => {
    expect(draftPath({ id: 'x', doc_type: 'amend' })).toBe('/accounts/changes/x')
    expect(listPath('amend')).toBe('/accounts/changes')
    expect(isLedgerType('amend')).toBe(false)
    expect(TYPE_LABEL.amend).toBe('Change')
  })
  it('allows a change to the nine types, not to a knock-off', () => {
    expect(CHANGEABLE).toHaveLength(9)
    expect(isChangeable('invoice')).toBe(true)
    expect(isChangeable('journal')).toBe(true)
    expect(isChangeable('knock_off')).toBe(false)
    expect(isChangeable('void')).toBe(false)
    expect(changePath('invoice', 'I/1')).toBe('/accounts/changes/new?type=invoice&no=I%2F1')
  })
})
