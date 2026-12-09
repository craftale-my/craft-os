// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import type { TradeKind } from './trade'
import type { AcDraft } from './types'

const api = vi.hoisted(() => ({ fetchDraft: vi.fn(), fetchMaster: vi.fn(), saveDraft: vi.fn(), submitDraft: vi.fn() }))
const files = vi.hoisted(() => ({ fetchAttachments: vi.fn(), uploadAttachment: vi.fn(), removeAttachment: vi.fn(), attachmentUrl: vi.fn() }))
vi.mock('./accountsApi', () => api)
vi.mock('../../shared/lib/supabase', () => ({ supabase: {} }))
vi.mock('./attachmentsApi', async (original) => ({ ...(await original<typeof import('./attachmentsApi')>()), ...files }))
vi.mock('../auth/AuthContext', () => ({ useAuth: () => ({ staff: { id: 'me' } }) }))

import TradeFormPage from './TradeForm'

const BASE: Record<TradeKind, string> = { invoice: 'invoices', quotation: 'quotations', credit_note: 'credit-notes', purchase_invoice: 'bills' }
const show = (path: string, kind: TradeKind = 'invoice') => render(
  <MemoryRouter initialEntries={[path]}>
    <Routes>
      <Route path={`/accounts/${BASE[kind]}/new`} element={<TradeFormPage kind={kind} />} />
      <Route path={`/accounts/${BASE[kind]}/:id`} element={<TradeFormPage kind={kind} />} />
      <Route path={`/accounts/${BASE[kind]}`} element={<p>{`${kind} list`}</p>} />
    </Routes>
  </MemoryRouter>,
)
const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } })
const value = (label: string) => (screen.getByLabelText(label) as HTMLInputElement).value
const row = (kind: string, code: string, name: string) => ({ kind, code, name, is_active: true, source: 'autocount' })
const MASTER: Record<string, [string, string][]> = {
  debtor: [['300-T001', 'Customer One'], ['300-T002', 'Customer Two']], creditor: [['400-T001', 'Supplier One']],
  account: [['500-0000', 'SALES'], ['610-0000', 'PURCHASES']], credit_term: [['C.O.D.', 'Cash on delivery'], ['30 DAYS', 'Net 30 days']],
  location: [['HQ', 'Headquarters']], tax_code: [['SV-8', 'Service tax 8%']], department: [],
}
const masters = (over: Record<string, [string, string][]> = {}) =>
  api.fetchMaster.mockImplementation(async (kind: string) => ({ ...MASTER, ...over }[kind] ?? []).map(([code, name]) => row(kind, code, name)))
const draft = (over: Partial<AcDraft>) => ({
  id: 'd1', status: 'draft', created_by: 'me', doc_type: 'invoice', fail_kind: null, autocount_doc_no: null, reject_reason: null, last_error: null, parent_id: null, payload: {}, ...over,
}) as AcDraft
const QUOTE = {
  master: { docDate: '2026-11-01', debtorCode: '300-T001', debtorName: 'Customer One', salesLocation: 'HQ', creditTerm: 'C.O.D.', currencyRate: 1, description: 'Coffee bar', note: '', inclusiveTax: false },
  details: [{ description: 'Setup', qty: 1, unitPrice: 55, taxCode: '', deptNo: '' }],
}

beforeEach(() => {
  masters()
  api.saveDraft.mockResolvedValue(undefined)
  api.submitDraft.mockResolvedValue(undefined)
  files.fetchAttachments.mockResolvedValue([])
})
afterEach(() => { cleanup(); vi.clearAllMocks() })

describe('TradeFormPage', () => {
  it('saves a new invoice as the contract payload, with the facts SQL recomputes', async () => {
    show('/accounts/invoices/new')
    await screen.findByLabelText('Customer')
    type('Date', '2026-12-10')
    type('Customer', '300-T001')
    expect(value('Customer name')).toBe('Customer One')
    expect(value('Location')).toBe('HQ')
    type('Credit term', 'C.O.D.')
    type('Description', 'December service')
    type('Line 1 account', '500-0000')
    type('Line 1 description', 'Coffee service')
    type('Line 1 quantity', '2')
    type('Line 1 price', '12.50')
    type('Line 1 tax code', 'SV-8')
    expect(screen.getByText('Total before tax')).toBeTruthy()
    expect(screen.getAllByText('25.00')).toHaveLength(2)
    fireEvent.click(screen.getByRole('button', { name: 'Save draft' }))
    await waitFor(() => expect(api.saveDraft).toHaveBeenCalledTimes(1))
    expect(api.saveDraft.mock.calls[0][0]).toEqual({
      id: expect.stringMatching(/^[0-9a-f-]{36}$/), docType: 'invoice', docDate: '2026-12-10', partyCode: '300-T001', total: 25, description: 'December service',
      payload: {
        master: {
          docDate: '2026-12-10', debtorCode: '300-T001', debtorName: 'Customer One', salesLocation: 'HQ', creditTerm: 'C.O.D.',
          currencyRate: 1, description: 'December service', note: '', inclusiveTax: false, submitEInvoice: false,
        },
        details: [{ accNo: '500-0000', description: 'Coffee service', qty: 2, unitPrice: 12.5, taxCode: 'SV-8', deptNo: '' }],
      },
    })
    expect(api.submitDraft).not.toHaveBeenCalled()
    expect(await screen.findByText('invoice list')).toBeTruthy()
  })

  it('lists what is missing on Submit and saves nothing', async () => {
    show('/accounts/invoices/new')
    await screen.findByLabelText('Customer')
    type('Line 1 description', 'Coffee service')
    fireEvent.click(screen.getByRole('button', { name: 'Submit for approval' }))
    expect(await screen.findByText('Pick the customer')).toBeTruthy()
    expect(screen.getByText('Pick a credit term')).toBeTruthy()
    expect(screen.getByText('Line 1: pick an account')).toBeTruthy()
    expect(screen.getByText('Line 1: enter a price')).toBeTruthy()
    expect(api.saveDraft).not.toHaveBeenCalled()
    expect(api.submitDraft).not.toHaveBeenCalled()
  })

  it('submits a complete invoice with the e-Invoice tick', async () => {
    show('/accounts/invoices/new')
    await screen.findByLabelText('Customer')
    type('Customer', '300-T001')
    type('Credit term', 'C.O.D.')
    type('Description', 'December service')
    type('Line 1 account', '500-0000')
    type('Line 1 description', 'Coffee service')
    type('Line 1 price', '40')
    fireEvent.click(screen.getByLabelText('Submit e-Invoice to LHDN through AutoCount'))
    fireEvent.click(screen.getByRole('button', { name: 'Submit for approval' }))
    await waitFor(() => expect(api.submitDraft).toHaveBeenCalledTimes(1))
    expect(api.saveDraft.mock.calls[0][0].payload.master.submitEInvoice).toBe(true)
    expect(api.submitDraft).toHaveBeenCalledWith(api.saveDraft.mock.calls[0][0].id)
  })

  it('fills the supplier\'s name on a purchase invoice and asks for the bill number', async () => {
    show('/accounts/bills/new', 'purchase_invoice')
    await screen.findByLabelText('Supplier')
    type('Supplier', '400-T001')
    expect(value('Supplier name')).toBe('Supplier One')
    expect(screen.getByLabelText('Supplier bill number')).toBeTruthy()
    expect(screen.queryByLabelText('Submit e-Invoice to LHDN through AutoCount')).toBeNull()
    expect(api.fetchMaster).toHaveBeenCalledWith('creditor')
    type('Supplier bill number', 'SUP-1')
    fireEvent.click(screen.getByRole('button', { name: 'Save draft' }))
    await waitFor(() => expect(api.saveDraft).toHaveBeenCalledTimes(1))
    expect(api.saveDraft.mock.calls[0][0].payload.master).toMatchObject({ creditorCode: '400-T001', creditorName: 'Supplier One', purchaseLocation: 'HQ', supplierInvoiceNo: 'SUP-1' })
    expect(await screen.findByText('purchase_invoice list')).toBeTruthy()
  })

  it('replaces the name when the party changes, but not a name typed over it', async () => {
    show('/accounts/invoices/new')
    await screen.findByLabelText('Customer')
    type('Customer', '300-T001')
    type('Customer', '300-T002')
    expect(value('Customer name')).toBe('Customer Two')
    type('Customer name', 'Mr Lim')
    type('Customer', '300-T001')
    expect(value('Customer name')).toBe('Mr Lim')
  })

  it('shows Reason and the credited invoice on a credit note only', async () => {
    show('/accounts/credit-notes/new', 'credit_note')
    expect(await screen.findByLabelText('Reason')).toBeTruthy()
    expect(screen.getByLabelText('Invoice being credited (optional)')).toBeTruthy()
    expect(screen.getByLabelText('Submit e-Invoice to LHDN through AutoCount')).toBeTruthy()
    cleanup()
    show('/accounts/invoices/new')
    await screen.findByLabelText('Customer')
    expect(screen.queryByLabelText('Reason')).toBeNull()
    expect(screen.queryByLabelText('Invoice being credited (optional)')).toBeNull()
    expect(screen.queryByLabelText('Supplier bill number')).toBeNull()
  })

  it('gives a quotation no account column and no e-Invoice tick, and keeps a prospect\'s name without a code', async () => {
    show('/accounts/quotations/new', 'quotation')
    await screen.findByLabelText('Customer')
    expect(screen.queryByLabelText('Line 1 account')).toBeNull()
    expect(screen.queryByLabelText('Submit e-Invoice to LHDN through AutoCount')).toBeNull()
    expect(screen.queryByRole('link', { name: 'Copy to invoice' })).toBeNull()
    type('Customer', 'someone new')
    type('Customer name', 'Prospect Sdn Bhd')
    type('Line 1 description', 'Setup')
    type('Line 1 price', '55')
    fireEvent.click(screen.getByRole('button', { name: 'Save draft' }))
    await waitFor(() => expect(api.saveDraft).toHaveBeenCalledTimes(1))
    const saved = api.saveDraft.mock.calls[0][0]
    expect(saved.partyCode).toBeNull()
    expect(saved.payload.master.debtorCode).toBe('')
    expect(saved.payload.master.debtorName).toBe('Prospect Sdn Bhd')
    expect(saved.payload.details).toEqual([{ description: 'Setup', qty: 1, unitPrice: 55, taxCode: '', deptNo: '' }])
  })

  it('offers Copy to invoice on a saved quotation', async () => {
    api.fetchDraft.mockResolvedValue(draft({ id: 'q1', doc_type: 'quotation', status: 'posted', autocount_doc_no: 'QT-000001', payload: QUOTE }))
    show('/accounts/quotations/q1', 'quotation')
    expect((await screen.findByRole('link', { name: 'Copy to invoice' })).getAttribute('href')).toBe('/accounts/invoices/new?from=q1')
  })

  it('starts an invoice from a quotation with the lines kept and the accounts blank', async () => {
    api.fetchDraft.mockResolvedValue(draft({ id: 'q1', doc_type: 'quotation', status: 'posted', payload: QUOTE }))
    show('/accounts/invoices/new?from=q1')
    await screen.findByLabelText('Customer')
    expect(api.fetchDraft).toHaveBeenCalledWith('q1')
    expect(value('Customer')).toBe('300-T001')
    expect(value('Customer name')).toBe('Customer One')
    expect(value('Credit term')).toBe('C.O.D.')
    expect(value('Line 1 description')).toBe('Setup')
    expect(value('Line 1 price')).toBe('55.00')
    expect(value('Line 1 account')).toBe('')
    expect(value('Date')).not.toBe('2026-11-01')
    type('Line 1 account', '500-0000')
    fireEvent.click(screen.getByRole('button', { name: 'Save draft' }))
    await waitFor(() => expect(api.saveDraft).toHaveBeenCalledTimes(1))
    expect(api.saveDraft.mock.calls[0][0].id).not.toBe('q1')
    expect(api.saveDraft.mock.calls[0][0].docType).toBe('invoice')
  })

  it('does not carry the quotation\'s id into the invoice copied from it', async () => {
    api.fetchDraft.mockResolvedValue(draft({ id: 'q1', doc_type: 'quotation', status: 'draft', payload: QUOTE }))
    render(
      <MemoryRouter initialEntries={['/accounts/quotations/q1']}>
        <Routes>
          <Route path="/accounts/quotations/:id" element={<TradeFormPage kind="quotation" />} />
          <Route path="/accounts/invoices/new" element={<TradeFormPage kind="invoice" />} />
          <Route path="/accounts/invoices" element={<p>invoice list</p>} />
        </Routes>
      </MemoryRouter>,
    )
    fireEvent.click(await screen.findByRole('link', { name: 'Copy to invoice' }))
    type(((await screen.findByLabelText('Line 1 account')) as HTMLInputElement).getAttribute('aria-label')!, '500-0000')
    expect(screen.queryByRole('link', { name: 'Copy to invoice' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Save draft' }))
    await waitFor(() => expect(api.saveDraft).toHaveBeenCalledTimes(1))
    expect(api.saveDraft.mock.calls[0][0].docType).toBe('invoice')
    expect(api.saveDraft.mock.calls[0][0].id).not.toBe('q1')
    expect(api.saveDraft.mock.calls[0][0].payload.details[0]).toMatchObject({ accNo: '500-0000', description: 'Setup' })
  })

  it('ignores a from that is not a quotation', async () => {
    api.fetchDraft.mockResolvedValue(draft({ id: 'r1', doc_type: 'receipt', payload: { master: { description: 'Not this' }, details: [{ description: 'Nope', amount: 5 }] } }))
    show('/accounts/invoices/new?from=r1')
    await screen.findByLabelText('Customer')
    expect(value('Description')).toBe('')
    expect(value('Line 1 description')).toBe('')
    expect(screen.getByRole('button', { name: 'Save draft' })).toBeTruthy()
  })

  it('shows a posted invoice read-only', async () => {
    api.fetchDraft.mockResolvedValue(draft({
      status: 'posted', autocount_doc_no: 'I-000007',
      payload: { master: { docDate: '2026-12-09', debtorCode: '300-T001', debtorName: 'Customer One', salesLocation: 'HQ', creditTerm: 'C.O.D.', description: 'Done', submitEInvoice: false },
        details: [{ accNo: '500-0000', description: 'Coffee', qty: 1, unitPrice: 40, taxCode: '', deptNo: '' }] },
    }))
    show('/accounts/invoices/d1')
    expect(await screen.findByText('I-000007')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Submit for approval' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Save draft' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Add line' })).toBeNull()
    expect((screen.getByLabelText('Line 1 price') as HTMLInputElement).disabled).toBe(true)
    expect((screen.getByLabelText('Customer') as HTMLInputElement).disabled).toBe(true)
    expect(screen.queryByLabelText('Add a photo or PDF')).toBeNull()
  })

  it('shows someone else\'s draft read-only', async () => {
    api.fetchDraft.mockResolvedValue(draft({ created_by: 'someone', payload: QUOTE }))
    show('/accounts/invoices/d1')
    await screen.findByLabelText('Customer')
    expect(screen.queryByRole('button', { name: 'Save draft' })).toBeNull()
  })

  it('does not open another type\'s draft as an invoice', async () => {
    api.fetchDraft.mockResolvedValue(draft({ id: 'd2', doc_type: 'quotation' }))
    show('/accounts/invoices/d2')
    expect(await screen.findByText('This document does not exist.')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Save draft' })).toBeNull()
  })

  it('says where to add credit terms when there are none', async () => {
    masters({ credit_term: [] })
    show('/accounts/invoices/new')
    expect(await screen.findByText('No credit terms yet. Add them in Accounts Settings.')).toBeTruthy()
  })

  it('leaves the location to the accountant when there is more than one', async () => {
    masters({ location: [['HQ', 'Headquarters'], ['KEPONG', 'Kepong']] })
    show('/accounts/invoices/new')
    await screen.findByLabelText('Customer')
    expect(value('Location')).toBe('')
  })

  it('saves the draft before the first file goes up, and stays on the page', async () => {
    const order: string[] = []
    api.saveDraft.mockImplementation(async () => { order.push('save') })
    files.uploadAttachment.mockImplementation(async (draftId: string) => {
      order.push('upload')
      return { id: 'a1', draft_id: draftId, path: `${draftId}/x.pdf`, file_name: 'bill.pdf', mime_type: 'application/pdf', size_bytes: 2048, created_at: '' }
    })
    show('/accounts/bills/new', 'purchase_invoice')
    await screen.findByLabelText('Supplier')
    const file = new File(['x'], 'bill.pdf', { type: 'application/pdf' })
    fireEvent.change(screen.getByLabelText('Add a photo or PDF'), { target: { files: [file] } })
    expect(await screen.findByRole('button', { name: 'Open bill.pdf' })).toBeTruthy()
    expect(order).toEqual(['save', 'upload'])
    expect(files.uploadAttachment).toHaveBeenCalledWith(api.saveDraft.mock.calls[0][0].id, file)
    expect(api.saveDraft.mock.calls[0][0].docType).toBe('purchase_invoice')
    expect(screen.queryByText('purchase_invoice list')).toBeNull()
  })

  it('uploads nothing when the draft cannot be saved, and says why', async () => {
    api.saveDraft.mockRejectedValue(new Error('Bill SUP-1 from this supplier is already entered in Craft OS.'))
    show('/accounts/bills/new', 'purchase_invoice')
    await screen.findByLabelText('Supplier')
    fireEvent.change(screen.getByLabelText('Add a photo or PDF'), { target: { files: [new File(['x'], 'bill.pdf', { type: 'application/pdf' })] } })
    expect(await screen.findByText('Bill SUP-1 from this supplier is already entered in Craft OS.')).toBeTruthy()
    expect(files.uploadAttachment).not.toHaveBeenCalled()
  })
})
