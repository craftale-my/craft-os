import { describe, expect, it } from 'vitest'
import {
  NOTHING_CHANGED, changeDiff, changeProblems, changeSaveInput, sameValue, targetOf, withoutSettle, type ChangeMode,
} from './change'

const mode = { target: { docType: 'invoice', docNo: 'I-000004' }, live: {}, basis: 'abc', draft: null, before: null } as ChangeMode

describe('targetOf', () => {
  it('reads a changeable target and refuses anything else', () => {
    expect(targetOf({ target: { docType: 'invoice', docNo: 'I-1' } })).toEqual({ docType: 'invoice', docNo: 'I-1' })
    expect(targetOf({ target: { docType: 'knock_off', docNo: 'K-1' } })).toBeNull()
    expect(targetOf({ target: { docType: 'invoice', docNo: ' ' } })).toBeNull()
    expect(targetOf({})).toBeNull()
    expect(targetOf(null)).toBeNull()
  })
})

describe('sameValue', () => {
  it('compares deeply and ignores key order', () => {
    expect(sameValue({ a: 1, b: [{ c: 'x', d: 2 }] }, { b: [{ d: 2, c: 'x' }], a: 1 })).toBe(true)
    expect(sameValue({ a: 1 }, { a: 2 })).toBe(false)
    expect(sameValue([1, 2], [1, 2, 3])).toBe(false)
    expect(sameValue({ a: 1 }, { a: 1, b: 0 })).toBe(false)
  })
})

describe('withoutSettle', () => {
  it('drops the settle list and leaves the rest', () => {
    expect(withoutSettle({ partyCode: 'P', settle: [{ docNo: 'I-1' }] })).toEqual({ partyCode: 'P' })
  })
})

describe('changeSaveInput', () => {
  it('builds the amend draft of the contract', () => {
    const record = { master: { docDate: '2026-12-01' } }
    const before = { master: { docDate: '2026-11-01' } }
    expect(changeSaveInput('d1', { mode, today: '2026-12-10', record, before, total: 25, partyCode: '300-T001' })).toEqual({
      id: 'd1', docType: 'amend',
      payload: { target: { docType: 'invoice', docNo: 'I-000004' }, basis: 'abc', docDate: '2026-12-10', record, before },
      docDate: '2026-12-10', partyCode: '300-T001', total: 25, description: 'Change I-000004',
    })
    expect(changeSaveInput('d1', { mode, today: '2026-12-10', record, before, total: 25, partyCode: '' }).partyCode).toBeNull()
  })
})

describe('changeProblems', () => {
  it('adds the refusal only when the record equals what the form loaded', () => {
    expect(changeProblems([], { a: 1 }, { a: 1 })).toEqual([NOTHING_CHANGED])
    expect(changeProblems(['Pick a date'], { a: 1 }, { a: 1 })).toEqual(['Pick a date', NOTHING_CHANGED])
    expect(changeProblems([], { a: 2 }, { a: 1 })).toEqual([])
  })
})

describe('changeDiff', () => {
  const trade = (over: Record<string, unknown> = {}, lines = [{ accNo: '500-0000', description: 'Service', qty: 2, unitPrice: 12.5, taxCode: '', deptNo: '' }]) => ({
    master: { docDate: '2026-12-01', debtorCode: '300-T001', debtorName: 'Customer One', creditTerm: '30 DAYS', salesLocation: 'HQ', description: 'Coffee', note: '', ...over }, details: lines,
  })
  it('lists only the header fields that differ, as old and new', () => {
    const d = changeDiff('invoice', trade(), trade({ docDate: '2026-12-09', note: 'Thanks' }))
    expect(d.fields).toEqual([{ label: 'Date', from: '2026-12-01', to: '2026-12-09' }, { label: 'Note', from: '(none)', to: 'Thanks' }])
    expect(d.lines).toBeNull()
  })
  it('gives the lines before and after only when a line differs, and the total with them', () => {
    const d = changeDiff('invoice', trade(), trade({}, [{ accNo: '500-0000', description: 'Service', qty: 3, unitPrice: 12.5, taxCode: 'SV-8', deptNo: '' }]))
    expect(d.fields).toEqual([{ label: 'Total before tax', from: '25.00', to: '37.50' }])
    expect(d.lines?.head).toEqual(['Account', 'Description', 'Qty × price', 'Amount'])
    expect(d.lines?.before).toEqual([['500-0000', 'Service', '2 × 12.50', '25.00']])
    expect(d.lines?.after).toEqual([['500-0000', 'Service · Tax SV-8', '3 × 12.50', '37.50']])
  })
  it('uses the supplier labels on a purchase document', () => {
    const doc = (name: string) => ({ master: { creditorCode: '400-T001', creditorName: name, docDate: '2026-12-01' }, details: [] })
    expect(changeDiff('purchase_invoice', doc('Old'), doc('New')).fields).toEqual([{ label: 'Supplier name', from: 'Old', to: 'New' }])
  })
  it('compares a journal by debit and credit, and a receipt by its lines and its payment methods', () => {
    const j = (dr: number) => ({ master: { docDate: '2026-12-01', journalType: 'GENERAL' }, details: [{ accNo: 'A', dr, cr: 0 }, { accNo: 'B', dr: 0, cr: dr }] })
    const jd = changeDiff('journal', j(10), j(20))
    expect(jd.fields).toEqual([{ label: 'Total', from: '10.00', to: '20.00' }])
    expect(jd.lines?.head).toEqual(['Account', 'Description', 'Debit', 'Credit'])
    const r = (method: string) => ({ master: { dealWith: 'X' }, details: [{ accNo: '300-T001', amount: 5 }], paymentDetails: [{ paymentMethod: method, paymentAmt: 5 }] })
    const rd = changeDiff('receipt', r('BANK'), r('CASH'))
    expect(rd.fields).toEqual([])
    expect(rd.lines?.before[1]).toEqual(['Paid by BANK', '', '5.00'])
    expect(rd.lines?.after[1]).toEqual(['Paid by CASH', '', '5.00'])
  })
  it('finds nothing when the two are the same, or when before is missing it shows everything as new', () => {
    expect(changeDiff('invoice', trade(), trade())).toEqual({ fields: [], lines: null })
    expect(changeDiff('invoice', undefined, trade()).lines?.after).toHaveLength(1)
  })
})
