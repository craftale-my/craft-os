import { describe, expect, it } from 'vitest'
import {
  emptyParty, fromPartyPayload, openSummary, ownedSide, partyFromRecord, partyProblems, toPartyPayload, type PartyFormState,
} from './party'
import type { OpenItem } from './knockoff'

const ok = (over: Partial<PartyFormState> = {}): PartyFormState => ({ ...emptyParty(), accNo: '300-t9', companyName: 'Nine Sdn Bhd', creditTerm: '30 DAYS', ...over })

describe('partyProblems', () => {
  it('accepts a code, a name and a credit term', () => {
    expect(partyProblems(ok())).toEqual([])
  })
  it('mirrors the server refusals', () => {
    expect(partyProblems(ok({ accNo: ' ', companyName: ' ', creditTerm: '' }))).toEqual([
      'The record has no code', 'The record has no name', 'The record has no credit term',
    ])
    expect(partyProblems(ok({ accNo: '1234567890123' }))).toEqual(['The code is over 12 characters'])
    expect(partyProblems(ok({ companyName: 'x'.repeat(101) }))).toEqual(['The name is over 100 characters'])
  })
  it('names each optional field that is too long', () => {
    const f = ok({
      registerNo: 'x'.repeat(26), address: 'x'.repeat(201), postCode: 'x'.repeat(11), phone1: 'x'.repeat(26),
      emailAddress: 'x'.repeat(256), attention: 'x'.repeat(41),
    })
    expect(partyProblems(f)).toEqual([
      'The registration number is over 25 characters', 'The address is over 200 characters', 'The postcode is over 10 characters',
      'The phone is over 25 characters', 'The email is over 255 characters', 'The attention is over 40 characters',
    ])
  })
  it('counts a field by its trimmed length', () => {
    expect(partyProblems(ok({ attention: `${'x'.repeat(40)}   ` }))).toEqual([])
  })
})

describe('toPartyPayload', () => {
  it('upper-cases and trims the code and always sends MYR', () => {
    const p = toPartyPayload('create', ok({ accNo: ' 300-t9 ', phone1: ' 012 ', isActive: true }))
    expect(p).toEqual({
      mode: 'create',
      record: {
        accNo: '300-T9', companyName: 'Nine Sdn Bhd', registerNo: '', address: '', postCode: '', phone1: '012', emailAddress: '',
        attention: '', creditTerm: '30 DAYS', currencyCode: 'MYR', isActive: true,
      },
    })
  })
})

describe('fromPartyPayload / partyFromRecord', () => {
  it('round-trips a stored payload', () => {
    const f = ok({ address: 'Lot 1', isActive: false })
    expect(fromPartyPayload(toPartyPayload('edit', f))).toEqual({ mode: 'edit', form: { ...f, accNo: '300-T9' }, original: null })
  })
  it('falls back to an empty create form for a payload it cannot read', () => {
    expect(fromPartyPayload(null)).toEqual({ mode: 'create', form: emptyParty(), original: null })
  })
  it('reads the live record, tolerating nulls and missing fields', () => {
    const f = partyFromRecord({ accNo: '300-T1', companyName: 'One', address: null, creditTerm: 'C.O.D.', isActive: false, phone1: '03' })
    expect(f).toMatchObject({ accNo: '300-T1', companyName: 'One', address: '', creditTerm: 'C.O.D.', isActive: false, phone1: '03' })
    expect(partyFromRecord({}).isActive).toBe(true)
  })
})

const item = (over: Partial<OpenItem>): OpenItem => ({ docNo: 'I-1', docType: 'IV', docDate: '2026-12-01', amount: 100, outstanding: 100, side: 'debit', ...over })

describe('openSummary', () => {
  const today = '2026-12-10'
  it('knows which side a customer or supplier owes on', () => {
    expect(ownedSide('customer')).toBe('debit')
    expect(ownedSide('supplier')).toBe('credit')
  })
  it('for a customer, owed is debit minus credit and buckets use the debit rows only', () => {
    const s = openSummary('customer', [
      item({ docNo: 'I-1', docDate: '2026-12-05', outstanding: 100 }),
      item({ docNo: 'I-2', docDate: '2026-10-01', outstanding: 50.5 }),
      item({ docNo: 'OR-1', docType: 'OR', side: 'credit', outstanding: 30 }),
    ], today)
    expect(s.owed).toBe(12050)
    expect(s.owedRows.map(r => r.docNo)).toEqual(['I-1', 'I-2'])
    expect(s.credits.map(r => r.docNo)).toEqual(['OR-1'])
    expect(s.creditTotal).toBe(3000)
    expect(s.buckets).toEqual([{ label: '0–30', cents: 10000 }, { label: '31–60', cents: 0 }, { label: '61–90', cents: 5050 }, { label: 'Over 90', cents: 0 }])
  })
  it('for a supplier the sides swap', () => {
    const s = openSummary('supplier', [item({ docType: 'PI', side: 'credit', outstanding: 40 }), item({ docNo: 'PR-1', docType: 'PR', side: 'debit', outstanding: 10 })], today)
    expect(s.owed).toBe(3000)
    expect(s.owedRows).toHaveLength(1)
    expect(s.credits[0].docNo).toBe('PR-1')
  })
  it('is zero for no documents', () => {
    expect(openSummary('customer', [], today).owed).toBe(0)
  })
})

describe('a change carries what it started from', () => {
  it('adds original on edit only and reads it back', () => {
    const start = { ...emptyParty(), accNo: '300-A', companyName: 'Old', creditTerm: 'C.O.D.' }
    const now = { ...start, companyName: 'New' }
    const p = toPartyPayload('edit', now, start)
    expect((p.original as Record<string, unknown>).companyName).toBe('Old')
    expect((p.record as Record<string, unknown>).companyName).toBe('New')
    expect(fromPartyPayload(p).original?.companyName).toBe('Old')
    expect('original' in toPartyPayload('create', now, start)).toBe(false)
  })
})
