// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render as rtlRender, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'

const files = vi.hoisted(() => ({ fetchAttachments: vi.fn() }))
vi.mock('../../shared/lib/supabase', () => ({ supabase: {} }))
vi.mock('./attachmentsApi', async (original) => ({ ...(await original<typeof import('./attachmentsApi')>()), ...files }))

import { DraftSummary } from './DraftSummary'
import type { AcDraft } from './types'

const render = (ui: React.ReactElement) => rtlRender(<MemoryRouter>{ui}</MemoryRouter>)
beforeEach(() => { files.fetchAttachments.mockResolvedValue([]) })
afterEach(() => { cleanup(); vi.clearAllMocks() })
const d = (over: Partial<AcDraft>) => ({ id: 'x', doc_type: 'journal', party_code: null, parent_id: null, payload: {}, ...over }) as AcDraft

describe('DraftSummary', () => {
  it('shows a receipt\'s payer, lines, payment methods and what it settles', () => {
    render(<DraftSummary d={d({ doc_type: 'receipt', party_code: '300-T001', payload: {
      master: { dealWith: 'Customer One', journalType: 'BANK', note: 'By cheque' },
      details: [{ accNo: '300-T001', description: 'Payment received', amount: 130 }],
      paymentDetails: [{ paymentMethod: 'BANK', chequeNo: 'CHQ001', paymentAmt: 130 }],
      settle: [{ docNo: 'I-000001', docType: 'IV', amount: 100 }],
    } })} />)
    expect(screen.getByText('From Customer One · 300-T001 · journal type BANK')).toBeTruthy()
    expect(screen.getByText('By cheque')).toBeTruthy()
    expect(screen.getByText('Paid by BANK')).toBeTruthy()
    expect(screen.getByText('No. CHQ001')).toBeTruthy()
    expect(screen.getByText('I-000001')).toBeTruthy()
    expect(screen.getByText('Settled by this document once it is posted')).toBeTruthy()
    expect(screen.getAllByText('130.00')).toHaveLength(2)
  })

  it('shows a receipt line\'s tax code and department, and flags a missing journal type', () => {
    render(<DraftSummary d={d({ doc_type: 'payment', payload: {
      master: { dealWith: 'TNB' }, details: [{ accNo: '500-0000', description: 'Power', amount: 10, taxCode: 'TX-6', deptNo: 'KITCHEN' }],
    } })} />)
    expect(screen.getByText('Dept KITCHEN')).toBeTruthy()
    expect(screen.getByText('Tax TX-6')).toBeTruthy()
    expect(screen.getByText(/journal type missing/).className).toMatch(/text-bad/)
  })

  it('shows a knock-off\'s account and each document\'s side', () => {
    render(<DraftSummary d={d({ doc_type: 'knock_off', parent_id: 'p1', payload: {
      master: { accNo: '400-T001' }, details: [{ docNo: 'PI-000001', docType: 'PI', knockOffAmount: -80 }, { docNo: 'PV-000001', docType: 'PV', knockOffAmount: 80 }],
    } })} />)
    expect(screen.getByText('Account 400-T001 · settles a receipt or payment entered in Craft OS')).toBeTruthy()
    expect(screen.getByText('Credit')).toBeTruthy()
    expect(screen.getByText('Debit')).toBeTruthy()
    expect(screen.getAllByText('80.00')).toHaveLength(2)
  })

  it('still shows a journal\'s type, note, lines, department and tax code', () => {
    render(<DraftSummary d={d({ payload: {
      master: { journalType: 'GENERAL', note: 'Per payroll' },
      details: [{ accNo: '904-0000', description: 'Salaries', dr: 100, cr: 0, deptNo: 'KITCHEN', taxCode: 'SV-8' }, { accNo: '410-0000', description: 'Accruals', dr: 0, cr: 100 }],
    } })} />)
    expect(screen.getByText('Journal type GENERAL')).toBeTruthy()
    expect(screen.getByText('Dept KITCHEN')).toBeTruthy()
    expect(screen.getByText('Tax SV-8')).toBeTruthy()
    expect(screen.getAllByText('100.00')).toHaveLength(2)
  })

  it('shows a purchase invoice\'s supplier, bill number, lines, total and files', async () => {
    files.fetchAttachments.mockResolvedValue([{ id: 'a1', draft_id: 'x', path: 'x/1.pdf', file_name: 'bill.pdf', mime_type: 'application/pdf', size_bytes: 2048, created_at: '' }])
    render(<DraftSummary d={d({ doc_type: 'purchase_invoice', party_code: '400-T001', payload: {
      master: { creditorCode: '400-T001', creditorName: 'Supplier One', purchaseLocation: 'HQ', creditTerm: 'C.O.D.', supplierInvoiceNo: 'SUP-1', note: 'Urgent' },
      details: [{ accNo: '610-0000', description: 'Beans', qty: 2, unitPrice: 12.5, taxCode: 'SV-8', deptNo: '' }, { accNo: '610-0000', description: 'Milk', qty: 3, unitPrice: 33.33 }],
    } })} />)
    expect(screen.getByText('From Supplier One · 400-T001 · credit term C.O.D. · location HQ')).toBeTruthy()
    expect(screen.getByText('Supplier bill SUP-1')).toBeTruthy()
    expect(screen.getByText('Urgent')).toBeTruthy()
    expect(screen.getAllByText('610-0000')).toHaveLength(2)
    expect(screen.getByText('2 × 12.50')).toBeTruthy()
    expect(screen.getByText('25.00')).toBeTruthy()
    expect(screen.getByText('Tax SV-8')).toBeTruthy()
    expect(screen.getByText('3 × 33.33')).toBeTruthy()
    expect(screen.getByText('99.99')).toBeTruthy()
    expect(screen.getByText('Total before tax')).toBeTruthy()
    expect(screen.getByText('124.99')).toBeTruthy()
    expect(screen.queryByText(/e-Invoice/)).toBeNull()
    expect(await screen.findByRole('button', { name: 'Open bill.pdf' })).toBeTruthy()
    expect(files.fetchAttachments).toHaveBeenCalledWith('x')
    expect(screen.queryByLabelText('Add a photo or PDF')).toBeNull()
  })

  it('tells the approver when an invoice goes to LHDN', () => {
    const invoice = (submitEInvoice: boolean) => d({ doc_type: 'invoice', party_code: '300-T001', payload: {
      master: { debtorCode: '300-T001', debtorName: 'Customer One', salesLocation: 'HQ', creditTerm: 'C.O.D.', submitEInvoice },
      details: [{ accNo: '500-0000', description: 'Coffee service', qty: 1, unitPrice: 40 }],
    } })
    render(<DraftSummary d={invoice(true)} />)
    expect(screen.getByText('To Customer One · 300-T001 · credit term C.O.D. · location HQ')).toBeTruthy()
    expect(screen.getByText('e-Invoice: will be submitted to LHDN')).toBeTruthy()
    expect(screen.getByText('500-0000')).toBeTruthy()
    cleanup()
    render(<DraftSummary d={invoice(false)} />)
    expect(screen.getByText('e-Invoice: not submitted')).toBeTruthy()
  })

  it('shows a credit note\'s reason and the invoice it credits', () => {
    render(<DraftSummary d={d({ doc_type: 'credit_note', party_code: '300-T001', payload: {
      master: { debtorCode: '300-T001', debtorName: 'Customer One', salesLocation: 'HQ', creditTerm: 'C.O.D.', reason: 'Returned goods', ourInvoiceNo: 'I-000002', submitEInvoice: false },
      details: [{ accNo: '500-0000', description: 'Price correction', qty: 1, unitPrice: 5 }],
    } })} />)
    expect(screen.getByText('Reason: Returned goods')).toBeTruthy()
    expect(screen.getByText('Credits I-000002')).toBeTruthy()
    expect(screen.getByText('e-Invoice: not submitted')).toBeTruthy()
    expect(screen.getAllByText('5.00')).toHaveLength(2)
  })

  it('shows a quotation without accounts, to a prospect without a code', () => {
    render(<DraftSummary d={d({ doc_type: 'quotation', payload: {
      master: { debtorCode: '', debtorName: 'Prospect Sdn Bhd', salesLocation: 'HQ', creditTerm: 'C.O.D.' },
      details: [{ description: 'Setup', qty: 1.5, unitPrice: 55 }],
    } })} />)
    expect(screen.getByText(/^To Prospect Sdn Bhd/)).toBeTruthy()
    expect(screen.getByText('no customer account yet').className).not.toMatch(/text-bad/)
    expect(screen.getByText(/credit term C.O.D./)).toBeTruthy()
    expect(screen.getByText('1.5 × 55.00')).toBeTruthy()
    expect(screen.getAllByText('82.50')).toHaveLength(2)
    expect(screen.queryByText(/e-Invoice/)).toBeNull()
    expect(screen.queryByText(/^Credits/)).toBeNull()
  })

  it('flags a missing supplier bill number and a missing credit note reason in red', () => {
    render(<DraftSummary d={d({ doc_type: 'purchase_invoice', payload: { master: { creditorCode: '400-T001', creditorName: 'S', creditTerm: 'C.O.D.', purchaseLocation: 'HQ' }, details: [] } })} />)
    expect(screen.getByText('supplier bill number missing').className).toMatch(/text-bad/)
    cleanup()
    render(<DraftSummary d={d({ doc_type: 'credit_note', payload: { master: { debtorCode: '300-T001', debtorName: 'C', creditTerm: 'C.O.D.', salesLocation: 'HQ' }, details: [] } })} />)
    expect(screen.getByText('reason missing').className).toMatch(/text-bad/)
    expect(screen.queryByText(/^Credits/)).toBeNull()
    expect(screen.queryByText('no customer account yet')).toBeNull()
  })

  it('shows a purchase order without accounts and a purchase return with its reason and numbers', () => {
    render(<DraftSummary d={d({ doc_type: 'purchase_order', payload: {
      master: { creditorCode: '400-T001', creditorName: 'Supplier One', purchaseLocation: 'HQ', creditTerm: 'C.O.D.' },
      details: [{ description: 'Beans', qty: 10, unitPrice: 4.5 }],
    } })} />)
    expect(screen.getByText('From Supplier One · 400-T001 · credit term C.O.D. · location HQ')).toBeTruthy()
    expect(screen.getByText('10 × 4.50')).toBeTruthy()
    expect(screen.queryByText(/supplier bill/)).toBeNull()
    cleanup()
    render(<DraftSummary d={d({ doc_type: 'purchase_return', payload: {
      master: { creditorCode: '400-T001', creditorName: 'Supplier One', purchaseLocation: 'HQ', creditTerm: 'C.O.D.', reason: 'Damaged', supplierInvoiceNo: 'SUP-9', supplierCNNo: 'CN-77' },
      details: [{ accNo: '610-0000', description: 'Beans', qty: 1, unitPrice: 20 }],
    } })} />)
    expect(screen.getByText('Reason: Damaged')).toBeTruthy()
    expect(screen.getByText('Supplier bill SUP-9')).toBeTruthy()
    expect(screen.getByText('Supplier credit note CN-77')).toBeTruthy()
    expect(screen.getByText('610-0000')).toBeTruthy()
  })

  it('flags a purchase return with no reason', () => {
    render(<DraftSummary d={d({ doc_type: 'purchase_return', payload: { master: { creditorCode: '400-T001', creditorName: 'S', creditTerm: 'C.O.D.', purchaseLocation: 'HQ' }, details: [] } })} />)
    expect(screen.getByText('reason missing').className).toMatch(/text-bad/)
    expect(screen.queryByText(/supplier bill/)).toBeNull()
  })

  it('shows what a void cancels and why, and calls a knock-off\'s void a deletion', () => {
    render(<DraftSummary d={d({ doc_type: 'void', payload: { target: { docType: 'invoice', docNo: 'I-000001' }, voidReason: 'Wrong customer', docDate: '2026-12-10' } })} />)
    expect(screen.getByText('Void Invoice I-000001')).toBeTruthy()
    expect(screen.getByRole('link', { name: 'View document' }).getAttribute('href')).toBe('/accounts/view/invoice/I-000001')
    expect(screen.getByText('Reason: Wrong customer')).toBeTruthy()
    cleanup()
    render(<DraftSummary d={d({ doc_type: 'void', payload: { target: { docType: 'knock_off', docNo: 'KO-1' }, voidReason: 'Mismatch' } })} />)
    expect(screen.getByText('Delete knock-off KO-1')).toBeTruthy()
  })

  it('flags a void with no reason', () => {
    render(<DraftSummary d={d({ doc_type: 'void', payload: { target: { docType: 'receipt', docNo: 'OR-1' } } })} />)
    expect(screen.getByText('reason missing').className).toMatch(/text-bad/)
  })

  it('shows a new or changed customer or supplier with each filled field', () => {
    render(<DraftSummary d={d({ doc_type: 'customer', payload: { mode: 'create', record: {
      accNo: '300-T009', companyName: 'New Cafe Sdn Bhd', registerNo: '', address: '1 Jalan Kopi', phone1: '03-1234', creditTerm: '30 DAYS', currencyCode: 'MYR', isActive: true,
    } } })} />)
    expect(screen.getByText('New customer')).toBeTruthy()
    expect(screen.getByText('300-T009')).toBeTruthy()
    expect(screen.getByText('New Cafe Sdn Bhd')).toBeTruthy()
    expect(screen.getByText('1 Jalan Kopi')).toBeTruthy()
    expect(screen.getByText('03-1234')).toBeTruthy()
    expect(screen.getByText('30 DAYS')).toBeTruthy()
    expect(screen.getByText('Yes')).toBeTruthy()
    expect(screen.queryByText('Registration no.')).toBeNull()
    cleanup()
    render(<DraftSummary d={d({ doc_type: 'supplier', payload: { mode: 'edit', record: { accNo: '400-T001', companyName: 'Supplier One', isActive: false } } })} />)
    expect(screen.getByText('Change supplier')).toBeTruthy()
    expect(screen.getByText('No')).toBeTruthy()
  })

  it('shows the tax details of a new customer, every filled field', () => {
    render(<DraftSummary d={d({ doc_type: 'customer', payload: { mode: 'create', record: { accNo: '300-T009', companyName: 'New Cafe' },
      tax: { name: 'New Cafe Sdn Bhd', tin: 'C123', identityType: '', city: 'KL', stateCode: '14' } } })} />)
    expect(screen.getByText('Tax details')).toBeTruthy()
    expect(screen.getByText('TIN: C123')).toBeTruthy()
    expect(screen.getByText('Tax name: New Cafe Sdn Bhd')).toBeTruthy()
    expect(screen.getByText('State: 14')).toBeTruthy()
    expect(screen.queryByText(/Identity type/)).toBeNull()
  })

  it('shows only the changed tax fields beside the original, and no heading when none changed', () => {
    const tax = { name: 'A', tin: 'C123', city: 'KL', phone: '' }
    render(<DraftSummary d={d({ doc_type: 'supplier', payload: { mode: 'edit', record: { accNo: '400-T001', companyName: 'S' },
      tax: { ...tax, city: 'Ipoh', phone: '03-1' }, taxOriginal: tax } })} />)
    expect(screen.getByText('City: KL → Ipoh')).toBeTruthy()
    expect(screen.getByText('Tax phone: (none) → 03-1')).toBeTruthy()
    expect(screen.queryByText(/TIN/)).toBeNull()
    cleanup()
    render(<DraftSummary d={d({ doc_type: 'supplier', payload: { mode: 'edit', record: { accNo: '400-T001', companyName: 'S' }, tax, taxOriginal: tax } })} />)
    expect(screen.queryByText('Tax details')).toBeNull()
    cleanup()
    render(<DraftSummary d={d({ doc_type: 'supplier', payload: { mode: 'edit', record: { accNo: '400-T001', companyName: 'S' } } })} />)
    expect(screen.queryByText('Tax details')).toBeNull()
  })

  it('shows a change as Change <number>, a link to the document, and only what differs', () => {
    const rec = (desc: string, qty: number) => ({
      master: { docDate: '2026-12-01', debtorCode: '300-T001', debtorName: 'Customer One', creditTerm: '30 DAYS', salesLocation: 'HQ', description: desc, note: '' },
      details: [{ accNo: '500-0000', description: 'Service', qty, unitPrice: 10, taxCode: '', deptNo: '' }],
    })
    render(<DraftSummary d={d({ doc_type: 'amend', payload: { target: { docType: 'invoice', docNo: 'I-000004' }, basis: 'x', record: rec('Coffee, changed', 3), before: rec('Coffee', 2) } })} />)
    expect(screen.getByText('Change I-000004')).toBeTruthy()
    expect(screen.getByRole('link', { name: 'View document' }).getAttribute('href')).toBe('/accounts/view/invoice/I-000004')
    expect(screen.getByText('Description: Coffee → Coffee, changed')).toBeTruthy()
    expect(screen.getByText('Total before tax: 20.00 → 30.00')).toBeTruthy()
    expect(screen.queryByText(/^Date:/)).toBeNull()
    expect(screen.getByText('Before')).toBeTruthy()
    expect(screen.getByText('After')).toBeTruthy()
    expect(screen.getByText('2 × 10.00')).toBeTruthy()
    expect(screen.getByText('3 × 10.00')).toBeTruthy()
  })

  it('shows no line tables when only a header field changed, and says so when nothing differs', () => {
    const rec = (note: string) => ({ master: { docDate: '2026-12-01', journalType: 'GENERAL', note }, details: [{ accNo: 'A', dr: 5, cr: 0 }, { accNo: 'B', dr: 0, cr: 5 }] })
    const { unmount } = render(<DraftSummary d={d({ doc_type: 'amend', payload: { target: { docType: 'journal', docNo: 'GJ-1' }, record: rec('new'), before: rec('') } })} />)
    expect(screen.getByText('Note: (none) → new')).toBeTruthy()
    expect(screen.queryByText('Before')).toBeNull()
    unmount()
    render(<DraftSummary d={d({ doc_type: 'amend', payload: { target: { docType: 'journal', docNo: 'GJ-1' }, record: rec(''), before: rec('') } })} />)
    expect(screen.getByText('nothing differs from the document').className).toMatch(/text-bad/)
  })
})
