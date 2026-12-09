// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import type { AcDraft } from './types'

const api = vi.hoisted(() => ({
  fetchDraft: vi.fn(), fetchMaster: vi.fn(), fetchPaymentMethods: vi.fn(), fetchOpenItems: vi.fn(), saveDraft: vi.fn(), submitDraft: vi.fn(),
}))
vi.mock('./accountsApi', () => api)
vi.mock('../auth/AuthContext', () => ({ useAuth: () => ({ staff: { id: 'me' } }) }))

import CashFormPage from './CashForm'

const show = (path: string, kind: 'receipt' | 'payment' = 'receipt') => render(
  <MemoryRouter initialEntries={[path]}>
    <Routes>
      <Route path="/accounts/receipts/new" element={<CashFormPage kind={kind} />} />
      <Route path="/accounts/receipts/:id" element={<CashFormPage kind={kind} />} />
      <Route path="/accounts/payments/new" element={<CashFormPage kind={kind} />} />
      <Route path="/accounts/receipts" element={<p>receipt list</p>} />
      <Route path="/accounts/payments" element={<p>payment list</p>} />
    </Routes>
  </MemoryRouter>,
)
const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } })

beforeEach(() => {
  api.fetchMaster.mockImplementation(async (kind: string) =>
    kind === 'debtor' ? [{ kind, code: '300-T001', name: 'Customer One', is_active: true, source: 'autocount' }]
      : kind === 'creditor' ? [{ kind, code: '400-T001', name: 'Supplier One', is_active: true, source: 'autocount' }]
      : [{ kind, code: '300-T001', name: 'Customer One', is_active: true, source: 'autocount' }, { kind, code: '500-0000', name: 'SALES', is_active: true, source: 'autocount' }])
  api.fetchPaymentMethods.mockResolvedValue([{ code: 'BANK', journalType: 'BANK', acceptChequeNo: true }, { code: 'CASH', journalType: 'CASH', acceptChequeNo: false }])
  api.fetchOpenItems.mockResolvedValue([
    { docNo: 'I-000001', docType: 'IV', docDate: '2026-12-01', amount: 100, outstanding: 100, side: 'debit' },
    { docNo: 'OR-000009', docType: 'OR', docDate: '2026-12-02', amount: -5, outstanding: 5, side: 'credit' },
  ])
  api.saveDraft.mockResolvedValue(undefined)
  api.submitDraft.mockResolvedValue(undefined)
})
afterEach(() => { cleanup(); vi.clearAllMocks() })

describe('CashFormPage', () => {
  it('fills the name and first line from the customer and lists that customer\'s open invoices only', async () => {
    show('/accounts/receipts/new')
    await screen.findByLabelText('Customer (optional)')
    type('Customer (optional)', '300-T001')
    expect((screen.getByLabelText('Received from') as HTMLInputElement).value).toBe('Customer One')
    expect((screen.getByLabelText('Line 1 account') as HTMLInputElement).value).toBe('300-T001')
    expect(await screen.findByLabelText('Pay I-000001')).toBeTruthy()
    expect(screen.queryByLabelText('Pay OR-000009')).toBeNull()
    expect(api.fetchOpenItems).toHaveBeenCalledWith('300-T001', expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/))
  })

  it('saves and submits a receipt that settles an invoice', async () => {
    show('/accounts/receipts/new')
    await screen.findByLabelText('Customer (optional)')
    type('Customer (optional)', '300-T001')
    type('Description', 'Payment received')
    type('Line 1 amount', '100')
    type('Payment method 1', 'BANK')
    type('Payment method 1 amount', '100')
    type(((await screen.findByLabelText('Pay I-000001')) as HTMLInputElement).getAttribute('aria-label')!, '100')
    fireEvent.click(screen.getByRole('button', { name: 'Submit for approval' }))
    await waitFor(() => expect(api.submitDraft).toHaveBeenCalledTimes(1))
    const saved = api.saveDraft.mock.calls[0][0]
    expect(saved.docType).toBe('receipt')
    expect(saved.payload.partyCode).toBe('300-T001')
    expect(saved.payload.master.journalType).toBe('BANK')
    expect(saved.payload.settle).toEqual([{ docNo: 'I-000001', docType: 'IV', docDate: '2026-12-01', outstanding: 100, amount: 100 }])
    expect(await screen.findByText('receipt list')).toBeTruthy()
  })

  it('refuses to submit when lines and payment methods differ, and saves nothing', async () => {
    show('/accounts/receipts/new')
    await screen.findByLabelText('Customer (optional)')
    type('Received from', 'Walk-in')
    type('Description', 'Counter sale')
    type('Line 1 account', '500-0000')
    type('Line 1 amount', '50')
    type('Payment method 1', 'CASH')
    type('Payment method 1 amount', '40')
    fireEvent.click(screen.getByRole('button', { name: 'Submit for approval' }))
    expect(await screen.findByText('Lines (50.00) and payment methods (40.00) differ')).toBeTruthy()
    expect(api.saveDraft).not.toHaveBeenCalled()
    expect(api.fetchOpenItems).not.toHaveBeenCalled()
  })

  it('is a payment form when asked: supplier wording, payment list afterwards', async () => {
    show('/accounts/payments/new', 'payment')
    expect(await screen.findByLabelText('Supplier (optional)')).toBeTruthy()
    type('Pay to', 'TNB')
    type('Description', 'Electricity')
    type('Line 1 account', '500-0000')
    type('Line 1 amount', '10')
    type('Payment method 1', 'CASH')
    type('Payment method 1 amount', '10')
    fireEvent.click(screen.getByRole('button', { name: 'Save draft' }))
    await waitFor(() => expect(api.saveDraft).toHaveBeenCalledTimes(1))
    expect(api.saveDraft.mock.calls[0][0].docType).toBe('payment')
    expect(await screen.findByText('payment list')).toBeTruthy()
  })

  it('shows a posted receipt read-only and does not ask AutoCount for open items', async () => {
    api.fetchDraft.mockResolvedValue({
      id: 'd1', status: 'posted', created_by: 'me', doc_type: 'receipt', fail_kind: null, autocount_doc_no: 'OR-000010', reject_reason: null, last_error: null, parent_id: null,
      payload: { partyCode: '300-T001', master: { docDate: '2026-12-09', dealWith: 'Customer One', description: 'Done' },
        details: [{ accNo: '300-T001', amount: 5 }], paymentDetails: [{ paymentMethod: 'BANK', paymentAmt: 5 }], settle: [{ docNo: 'I-000001', docType: 'IV', docDate: '2026-12-01', outstanding: 100, amount: 5 }] },
    } as unknown as AcDraft)
    show('/accounts/receipts/d1')
    expect(await screen.findByText('OR-000010')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Submit for approval' })).toBeNull()
    expect((screen.getByLabelText('Pay I-000001') as HTMLInputElement).disabled).toBe(true)
    expect(api.fetchOpenItems).not.toHaveBeenCalled()
  })

  it('does not open another type\'s draft as a receipt', async () => {
    api.fetchDraft.mockResolvedValue({ id: 'd2', status: 'draft', created_by: 'me', doc_type: 'journal', payload: {} } as unknown as AcDraft)
    show('/accounts/receipts/d2')
    expect(await screen.findByText('This document does not exist.')).toBeTruthy()
  })
})
