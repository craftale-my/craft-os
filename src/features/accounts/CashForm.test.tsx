// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { Link, MemoryRouter, Route, Routes } from 'react-router-dom'
import type { AcDraft } from './types'

const api = vi.hoisted(() => ({
  fetchDraft: vi.fn(), fetchMaster: vi.fn(), fetchPaymentMethods: vi.fn(), fetchOpenItems: vi.fn(), saveDraft: vi.fn(), submitDraft: vi.fn(),
}))
vi.mock('./accountsApi', () => api)
vi.mock('../auth/AuthContext', () => ({ useAuth: () => ({ staff: { id: 'me' } }) }))
vi.mock('../../shared/lib/permissions', () => ({ useCan: () => ({ can: () => false }) }))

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
  it('swaps the name and first account when the party changes, but not what was typed over them', async () => {
    api.fetchMaster.mockImplementation(async (kind: string) =>
      kind === 'debtor' ? [{ kind, code: '300-T001', name: 'Customer One', is_active: true, source: 'autocount' }, { kind, code: '300-T002', name: 'Customer Two', is_active: true, source: 'autocount' }]
        : [])
    show('/accounts/receipts/new')
    await screen.findByLabelText('Customer (optional)')
    type('Customer (optional)', '300-T001')
    type('Customer (optional)', '300-T002')
    expect((screen.getByLabelText('Received from') as HTMLInputElement).value).toBe('Customer Two')
    expect((screen.getByLabelText('Line 1 account') as HTMLInputElement).value).toBe('300-T002')
    type('Received from', 'Mr Lim')
    type('Customer (optional)', '300-T001')
    expect((screen.getByLabelText('Received from') as HTMLInputElement).value).toBe('Mr Lim')
    expect((screen.getByLabelText('Line 1 account') as HTMLInputElement).value).toBe('300-T001')
  })

  it('labels the settle column by kind, and says when nothing is open', async () => {
    api.fetchOpenItems.mockResolvedValue([])
    show('/accounts/payments/new', 'payment')
    await screen.findByLabelText('Supplier (optional)')
    type('Supplier (optional)', '400-T001')
    expect(await screen.findByText('Nothing is open for this supplier.')).toBeTruthy()
  })

  it('names the column Receive now on a receipt and shows a checking line while it loads', async () => {
    let done: (v: unknown[]) => void = () => {}
    api.fetchOpenItems.mockReturnValue(new Promise(r => { done = r }))
    show('/accounts/receipts/new')
    await screen.findByLabelText('Customer (optional)')
    type('Customer (optional)', '300-T001')
    expect(await screen.findByText('Checking open invoices…')).toBeTruthy()
    done([{ docNo: 'I-000001', docType: 'IV', docDate: '2026-12-01', amount: 100, outstanding: 100, side: 'debit' }])
    expect(await screen.findByText('Receive now')).toBeTruthy()
  })

  it('does not store typed party text that is not a known account', async () => {
    show('/accounts/receipts/new')
    await screen.findByLabelText('Customer (optional)')
    type('Customer (optional)', 'someone')
    type('Received from', 'Walk-in')
    type('Description', 'Sale')
    type('Line 1 account', '500-0000')
    type('Line 1 amount', '5')
    type('Payment method 1', 'CASH')
    type('Payment method 1 amount', '5')
    fireEvent.click(screen.getByRole('button', { name: 'Save draft' }))
    await waitFor(() => expect(api.saveDraft).toHaveBeenCalledTimes(1))
    expect(api.saveDraft.mock.calls[0][0].partyCode).toBeNull()
    expect(api.saveDraft.mock.calls[0][0].payload.partyCode).toBe('')
  })

  it('says so and blocks Submit when the payment methods did not load', async () => {
    api.fetchPaymentMethods.mockRejectedValue(new Error('network down'))
    show('/accounts/receipts/new')
    expect(await screen.findByText(/Could not load the payment methods: network down/)).toBeTruthy()
    expect((screen.getByRole('button', { name: 'Submit for approval' }) as HTMLButtonElement).disabled).toBe(true)
    expect((screen.getByRole('button', { name: 'Save draft' }) as HTMLButtonElement).disabled).toBe(false)
  })

  it('refuses to submit a payment method AutoCount gave no journal type', async () => {
    api.fetchPaymentMethods.mockResolvedValue([{ code: 'CASH', journalType: '', acceptChequeNo: false }])
    show('/accounts/receipts/new')
    await screen.findByLabelText('Customer (optional)')
    type('Received from', 'Walk-in')
    type('Description', 'Sale')
    type('Line 1 account', '500-0000')
    type('Line 1 amount', '5')
    type('Payment method 1', 'CASH')
    type('Payment method 1 amount', '5')
    fireEvent.click(screen.getByRole('button', { name: 'Submit for approval' }))
    expect(await screen.findByText('Payment method 1: AutoCount has no journal type for "CASH". Sync master data in Accounts Settings.')).toBeTruthy()
    expect(api.saveDraft).not.toHaveBeenCalled()
  })

  it('flags a reopened settle line that AutoCount no longer lists as open', async () => {
    api.fetchDraft.mockResolvedValue({
      id: 'd9', status: 'draft', created_by: 'me', doc_type: 'receipt', fail_kind: null, autocount_doc_no: null, reject_reason: null, last_error: null, parent_id: null,
      payload: { partyCode: '300-T001', master: { docDate: '2026-12-09', dealWith: 'Customer One', description: 'x', journalType: 'BANK' },
        details: [{ accNo: '300-T001', amount: 50 }], paymentDetails: [{ paymentMethod: 'BANK', paymentAmt: 50 }], settle: [{ docNo: 'I-000077', docType: 'IV', docDate: '2026-12-01', outstanding: 50, amount: 50 }] },
    } as unknown as AcDraft)
    show('/accounts/receipts/d9')
    expect(await screen.findByText('No longer open')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Submit for approval' }))
    expect(await screen.findByText('I-000077: 50.00 is more than the 0.00 still open')).toBeTruthy()
  })

  it('preselects the customer named in ?party= on a new receipt and lists its open invoices', async () => {
    show('/accounts/receipts/new?party=300-T001')
    await waitFor(() => expect((screen.getByLabelText('Customer (optional)') as HTMLInputElement).value).toBe('300-T001'))
    expect((screen.getByLabelText('Received from') as HTMLInputElement).value).toBe('Customer One')
    expect((screen.getByLabelText('Line 1 account') as HTMLInputElement).value).toBe('300-T001')
    expect(await screen.findByLabelText('Pay I-000001')).toBeTruthy()
    expect(api.fetchOpenItems).toHaveBeenCalledWith('300-T001', expect.any(String))
  })

  it('preselects the supplier on a new payment, and ignores a code that is not in the list', async () => {
    show('/accounts/payments/new?party=400-T001', 'payment')
    await waitFor(() => expect((screen.getByLabelText('Supplier (optional)') as HTMLInputElement).value).toBe('400-T001'))
    cleanup()
    show('/accounts/payments/new?party=NOPE', 'payment')
    await screen.findByLabelText('Supplier (optional)')
    expect((screen.getByLabelText('Supplier (optional)') as HTMLInputElement).value).toBe('')
  })

  it('settles the document named in ?settle= once the open items load', async () => {
    show('/accounts/receipts/new?party=300-T001&settle=I-000001')
    const pay = (await screen.findByLabelText('Pay I-000001')) as HTMLInputElement
    await waitFor(() => expect(pay.value).toBe('100.00'))
    expect((screen.getByLabelText('Line 1 amount') as HTMLInputElement).value).toBe('100.00')
    // Only once: the person can change it afterwards and a reload of the list does not put it back.
    type('Pay I-000001', '40')
    type('Date', '2026-12-08')
    await waitFor(() => expect(api.fetchOpenItems).toHaveBeenCalledTimes(2))
    expect((screen.getByLabelText('Pay I-000001') as HTMLInputElement).value).toBe('40')
  })

  it('also fills the first payment method\'s amount', async () => {
    show('/accounts/receipts/new?party=300-T001&settle=I-000001')
    await waitFor(() => expect((screen.getByLabelText('Payment method 1 amount') as HTMLInputElement).value).toBe('100.00'))
  })

  it('prefills again when the settle link changes without leaving the page', async () => {
    api.fetchOpenItems.mockResolvedValue([
      { docNo: 'I-000001', docType: 'IV', docDate: '2026-12-01', amount: 100, outstanding: 100, side: 'debit' },
      { docNo: 'I-000002', docType: 'IV', docDate: '2026-12-02', amount: 60, outstanding: 60, side: 'debit' },
    ])
    render(
      <MemoryRouter initialEntries={['/accounts/receipts/new?party=300-T001&settle=I-000001']}>
        <Link to="/accounts/receipts/new?party=300-T001&settle=I-000002">next</Link>
        <Routes><Route path="/accounts/receipts/new" element={<CashFormPage kind="receipt" />} /></Routes>
      </MemoryRouter>,
    )
    await waitFor(() => expect((screen.getByLabelText('Pay I-000001') as HTMLInputElement).value).toBe('100.00'))
    fireEvent.click(screen.getByText('next'))
    await waitFor(() => expect((screen.getByLabelText('Pay I-000002') as HTMLInputElement).value).toBe('60.00'))
  })

  it('does nothing for a settle number AutoCount does not list, or without a party', async () => {
    show('/accounts/receipts/new?party=300-T001&settle=NOPE')
    await screen.findByLabelText('Pay I-000001')
    expect((screen.getByLabelText('Pay I-000001') as HTMLInputElement).value).toBe('')
    expect((screen.getByLabelText('Line 1 amount') as HTMLInputElement).value).toBe('')
    cleanup()
    show('/accounts/receipts/new?settle=I-000001')
    await screen.findByLabelText('Customer (optional)')
    expect(api.fetchOpenItems).toHaveBeenCalledTimes(1)
  })
})
