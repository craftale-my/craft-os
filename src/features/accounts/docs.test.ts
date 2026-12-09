import { describe, expect, it } from 'vitest'
import { TYPE_LABEL, draftPath } from './docs'

describe('draftPath', () => {
  it('opens each document type on its own page', () => {
    expect(draftPath({ id: 'x', doc_type: 'journal' })).toBe('/accounts/journal/x')
    expect(draftPath({ id: 'x', doc_type: 'receipt' })).toBe('/accounts/receipts/x')
    expect(draftPath({ id: 'x', doc_type: 'payment' })).toBe('/accounts/payments/x')
    expect(draftPath({ id: 'x', doc_type: 'knock_off' })).toBe('/accounts/knockoffs/x')
    expect(draftPath({ id: 'x', doc_type: 'invoice' })).toBeNull()
    expect(TYPE_LABEL.knock_off).toBe('Knock-off')
  })
})
