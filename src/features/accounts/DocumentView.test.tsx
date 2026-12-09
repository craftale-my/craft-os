// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'

const api = vi.hoisted(() => ({ fetchDocument: vi.fn(), fetchDraftByDocNo: vi.fn(), fetchStaffNames: vi.fn(), setDocStatus: vi.fn() }))
const files = vi.hoisted(() => ({ fetchAttachments: vi.fn(), attachmentUrl: vi.fn() }))
vi.mock('./accountsApi', () => api)
vi.mock('../../shared/lib/supabase', () => ({ supabase: {} }))
vi.mock('./attachmentsApi', async (original) => ({ ...(await original<typeof import('./attachmentsApi')>()), ...files }))

import DocumentViewPage from './DocumentView'

const show = (path: string) => render(
  <MemoryRouter initialEntries={[path]}>
    <Routes>
      <Route path="/accounts/view/:docType/:docNo" element={<DocumentViewPage />} />
      <Route path="*" element={<p>elsewhere</p>} />
    </Routes>
  </MemoryRouter>,
)
const INVOICE = {
  document: {
    master: {
      docNo: 'I-000001', docDate: '2026-12-01T00:00:00', dueDate: '2026-12-31T00:00:00', debtorCode: '300-T001', debtorName: 'Customer One', description: 'Coffee service',
      note: 'Thank you', ref: 'CO-1', creditTerm: '30 DAYS', status: 'Partial Payment', cancelled: false, totalExTax: 100, tax: 8, finalTotal: 108, outstandingAmount: 58,
    },
    details: [{ accNo: '500-0000', description: 'Service line', qty: 2, unitPrice: 50, taxCode: 'SV-8', subTotal: 100 }],
  },
  settledBy: [{ docNo: 'OR-000007', date: '2026-12-05', amount: 50 }],
}

beforeEach(() => {
  api.fetchDocument.mockResolvedValue(INVOICE)
  api.fetchDraftByDocNo.mockResolvedValue(null)
  api.fetchStaffNames.mockResolvedValue({ u1: 'Aina' })
  api.setDocStatus.mockResolvedValue(undefined)
  files.fetchAttachments.mockResolvedValue([])
})
afterEach(() => { cleanup(); vi.clearAllMocks() })

describe('DocumentViewPage', () => {
  it('shows an invoice with its status, lines, totals, what settled it and a Print link', async () => {
    api.fetchDraftByDocNo.mockResolvedValue({ id: 'd1', doc_type: 'invoice', created_by: 'u1' })
    show('/accounts/view/invoice/I-000001')
    expect(await screen.findByRole('heading', { name: 'Invoice I-000001' })).toBeTruthy()
    expect(api.fetchDocument).toHaveBeenCalledWith('invoice', 'I-000001')
    expect(screen.getByText('Partial Payment')).toBeTruthy()
    const partyLink = screen.getByRole('link', { name: '300-T001' })
    expect(partyLink.getAttribute('href')).toBe('/accounts/customers/300-T001')
    expect(partyLink.parentElement?.textContent).toBe('300-T001 · Customer One')
    expect(screen.getByText('2026-12-31')).toBeTruthy()
    expect(screen.getByText('30 DAYS')).toBeTruthy()
    expect(screen.getByText('Coffee service')).toBeTruthy()
    expect(screen.getByText('Thank you')).toBeTruthy()
    expect(screen.getByText('CO-1')).toBeTruthy()
    expect(screen.getByText('Service line')).toBeTruthy()
    expect(screen.getByText('SV-8')).toBeTruthy()
    expect(screen.getByText('Total before tax').nextSibling?.textContent).toBe('100.00')
    expect(screen.getByText('Tax').nextSibling?.textContent).toBe('8.00')
    expect(screen.getByText('Total').nextSibling?.textContent).toBe('108.00')
    expect(screen.getByText('Outstanding').nextSibling?.textContent).toBe('58.00')
    expect(screen.getByRole('link', { name: 'OR-000007' }).getAttribute('href')).toBe('/accounts/view/knock_off/OR-000007')
    const print = screen.getByRole('link', { name: 'Print' })
    expect(print.getAttribute('href')).toBe('/accounts/print/invoice/I-000001')
    expect(print.getAttribute('target')).toBe('_blank')
    expect(screen.getByRole('link', { name: 'Void' }).getAttribute('href')).toBe('/accounts/voids/new?type=invoice&no=I-000001')
    await waitFor(() => expect(screen.getByText(/Entered in Craft OS by Aina/)).toBeTruthy())
    expect(screen.getByRole('link', { name: 'Entered in Craft OS by Aina' }).getAttribute('href')).toBe('/accounts/invoices/d1')
    expect(files.fetchAttachments).toHaveBeenCalledWith('d1')
    expect(screen.queryByRole('button', { name: 'Mark won' })).toBeNull()
  })

  it('hides outstanding at zero and the settled list when nothing settled it', async () => {
    api.fetchDocument.mockResolvedValue({ document: { master: { docNo: 'I-2', status: 'Full Payment', finalTotal: 10, outstandingAmount: 0 } }, settledBy: [] })
    show('/accounts/view/invoice/I-2')
    await screen.findByText('Full Payment')
    expect(screen.queryByText('Outstanding')).toBeNull()
    expect(screen.queryByText('Settled by')).toBeNull()
  })

  it('shows a voided document with its reason and no Void button', async () => {
    api.fetchDocument.mockResolvedValue({ document: { master: { docNo: 'I-3', status: 'Pending', cancelled: true, voidReason: 'Wrong customer' } }, settledBy: null })
    show('/accounts/view/invoice/I-3')
    expect(await screen.findByText('Void')).toBeTruthy()
    expect(screen.getByText('Wrong customer')).toBeTruthy()
    expect(screen.queryByRole('link', { name: 'Void' })).toBeNull()
    expect(screen.queryByText('Pending')).toBeNull()
  })

  it('says when AutoCount could not list what settled it', async () => {
    api.fetchDocument.mockResolvedValue({ document: { master: { docNo: 'I-4' } }, settledBy: null })
    show('/accounts/view/invoice/I-4')
    expect(await screen.findByText('Could not load what settled this document.')).toBeTruthy()
  })

  it('shows a journal with debit and credit and a knock-off\'s wording', async () => {
    api.fetchDocument.mockResolvedValue({ document: { master: { docNo: 'J-1' }, details: [{ accNo: '904-0000', description: 'Salaries', dr: 100, cr: 0 }, { accNo: '410-0000', description: 'Accruals', dr: 0, cr: 100 }] }, settledBy: [] })
    show('/accounts/view/journal/J-1')
    expect(await screen.findByText('Salaries')).toBeTruthy()
    expect(screen.getByText('Debit')).toBeTruthy()
    expect(screen.getByText('Credit')).toBeTruthy()
    cleanup()
    api.fetchDocument.mockResolvedValue({ document: { master: { docNo: 'KO-1', accNo: '300-T001' }, details: [{ docNo: 'I-1', sourceType: 'IV', knockOffAmount: 50 }] }, settledBy: [] })
    show('/accounts/view/knock_off/KO-1')
    expect(await screen.findByRole('link', { name: 'Delete knock-off' })).toBeTruthy()
    expect(screen.getByText('I-1')).toBeTruthy()
    expect(screen.queryByRole('link', { name: 'Print' })).toBeNull()
  })

  it('shows a receipt\'s payment methods and offers Print', async () => {
    api.fetchDocument.mockResolvedValue({ document: { master: { docNo: 'OR-1', dealWith: 'Customer One' }, details: [{ accNo: '300-T001', description: 'Payment', amount: 130 }], paymentDetails: [{ paymentMethod: 'BANK', chequeNo: 'CHQ1', paymentAmt: 130 }] }, settledBy: [] })
    show('/accounts/view/receipt/OR-1')
    expect(await screen.findByText('BANK')).toBeTruthy()
    expect(screen.getByText('CHQ1')).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Print' })).toBeTruthy()
  })

  it('marks a pending quotation won, then reloads', async () => {
    api.fetchDocument.mockResolvedValue({ document: { master: { docNo: 'QT-1', status: 'Pending' } }, settledBy: [] })
    show('/accounts/view/quotation/QT-1')
    fireEvent.click(await screen.findByRole('button', { name: 'Mark won' }))
    await waitFor(() => expect(api.setDocStatus).toHaveBeenCalledWith('quotation', 'QT-1', 'success'))
    await waitFor(() => expect(api.fetchDocument).toHaveBeenCalledTimes(2))
    expect(screen.getByRole('link', { name: 'Copy to invoice' }).getAttribute('href')).toBe('/accounts/invoices/new?fromDoc=quotation:QT-1')
  })

  it('asks for a reason before marking a quotation lost', async () => {
    api.fetchDocument.mockResolvedValue({ document: { master: { docNo: 'QT-1', status: 'Pending' } }, settledBy: [] })
    show('/accounts/view/quotation/QT-1')
    fireEvent.click(await screen.findByRole('button', { name: 'Mark lost' }))
    const confirm = screen.getByRole('button', { name: 'Confirm lost' }) as HTMLButtonElement
    expect(confirm.disabled).toBe(true)
    fireEvent.change(screen.getByLabelText('Reason for losing'), { target: { value: 'Too dear' } })
    fireEvent.click(confirm)
    await waitFor(() => expect(api.setDocStatus).toHaveBeenCalledWith('quotation', 'QT-1', 'lost', 'Too dear'))
  })

  it('reopens a closed purchase order and shows a failed mark', async () => {
    api.fetchDocument.mockResolvedValue({ document: { master: { docNo: 'PO-1', status: 'Closed' } }, settledBy: [] })
    api.setDocStatus.mockRejectedValue(new Error('AutoCount said no'))
    show('/accounts/view/purchase_order/PO-1')
    fireEvent.click(await screen.findByRole('button', { name: 'Reopen' }))
    await waitFor(() => expect(api.setDocStatus).toHaveBeenCalledWith('purchase_order', 'PO-1', 'pending'))
    expect(await screen.findByText('AutoCount said no')).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Copy to purchase invoice' }).getAttribute('href')).toBe('/accounts/bills/new?fromDoc=purchase_order:PO-1')
  })

  it('shows the reason when the document cannot be loaded, and refuses an unknown type', async () => {
    api.fetchDocument.mockRejectedValue(new Error('AutoCount has no invoice X'))
    show('/accounts/view/invoice/X')
    expect(await screen.findByText('AutoCount has no invoice X')).toBeTruthy()
    cleanup()
    show('/accounts/view/customer/X')
    expect(await screen.findByText('This type of document has no view.')).toBeTruthy()
  })

  it('links a supplier code to the supplier page, encoded, and leaves a knock-off\'s account as plain text', async () => {
    api.fetchDocument.mockResolvedValue({ document: { master: { docNo: 'PI-1', creditorCode: '400/T 1', creditorName: 'Supplier One' } }, settledBy: [] })
    show('/accounts/view/purchase_invoice/PI-1')
    expect((await screen.findByRole('link', { name: '400/T 1' })).getAttribute('href')).toBe('/accounts/suppliers/400%2FT%201')
    cleanup()
    api.fetchDocument.mockResolvedValue({ document: { master: { docNo: 'KO-1', accNo: '300-T001' }, details: [] }, settledBy: [] })
    show('/accounts/view/knock_off/KO-1')
    await screen.findByText('300-T001')
    expect(screen.queryByRole('link', { name: '300-T001' })).toBeNull()
  })
})

describe('DocumentViewPage route', () => {
  it('asks for the decoded document number', async () => {
    show('/accounts/view/invoice/IV%2F001')
    await screen.findByRole('heading', { name: /Invoice/ })
    expect(api.fetchDocument).toHaveBeenCalledWith('invoice', 'IV/001')
  })

  it('offers Edit to a live document, left of Void, and not to a void one or a knock-off', async () => {
    show('/accounts/view/invoice/I-000001')
    const edit = await screen.findByRole('link', { name: 'Edit' })
    expect(edit.getAttribute('href')).toBe('/accounts/changes/new?type=invoice&no=I-000001')
    const links = screen.getAllByRole('link').map(a => a.textContent)
    expect(links.indexOf('Edit')).toBeLessThan(links.indexOf('Void'))
    cleanup()
    api.fetchDocument.mockResolvedValue({ ...INVOICE, document: { ...INVOICE.document, master: { ...INVOICE.document.master, cancelled: true } } })
    show('/accounts/view/invoice/I-000001')
    await screen.findByRole('heading', { name: 'Invoice I-000001' })
    expect(screen.queryByRole('link', { name: 'Edit' })).toBeNull()
    cleanup()
    api.fetchDocument.mockResolvedValue({ document: { master: { docNo: 'KO-1', accNo: '300-T001' }, details: [] }, settledBy: [] })
    show('/accounts/view/knock_off/KO-1')
    await screen.findByRole('heading', { name: 'Knock-off KO-1' })
    expect(screen.queryByRole('link', { name: 'Edit' })).toBeNull()
  })

  it('offers Receive payment on an invoice with money outstanding, and Pay on a bill', async () => {
    show('/accounts/view/invoice/I-000001')
    const receive = await screen.findByRole('link', { name: 'Receive payment' })
    expect(receive.getAttribute('href')).toBe('/accounts/receipts/new?party=300-T001&settle=I-000001')
    cleanup()
    api.fetchDocument.mockResolvedValue({ ...INVOICE, document: { ...INVOICE.document, master: { ...INVOICE.document.master, outstandingAmount: 0 } } })
    show('/accounts/view/invoice/I-000001')
    await screen.findByRole('heading', { name: 'Invoice I-000001' })
    expect(screen.queryByRole('link', { name: 'Receive payment' })).toBeNull()
    cleanup()
    api.fetchDocument.mockResolvedValue({ document: { master: { docNo: 'B-1', creditorCode: '400-T001', creditorName: 'Supplier One', status: 'Unpaid', cancelled: false }, details: [] }, settledBy: [] })
    show('/accounts/view/purchase_invoice/B-1')
    const pay = await screen.findByRole('link', { name: 'Pay' })
    expect(pay.getAttribute('href')).toBe('/accounts/payments/new?party=400-T001&settle=B-1')
  })

  it('tags a document whose Craft OS draft has been changed since', async () => {
    api.fetchDraftByDocNo.mockResolvedValue({ id: 'd1', doc_type: 'invoice', created_by: 'u1', amended_at: '2026-12-10T01:00:00Z' })
    show('/accounts/view/invoice/I-000001')
    expect(await screen.findByText('Changed')).toBeTruthy()
  })
})
