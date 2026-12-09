// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'

const api = vi.hoisted(() => ({ fetchDocument: vi.fn(), fetchCompanyProfile: vi.fn() }))
vi.mock('./accountsApi', () => api)

import PrintDocumentPage from './PrintDocument'

const show = (path: string) => render(
  <MemoryRouter initialEntries={[path]}>
    <Routes><Route path="/accounts/print/:docType/:docNo" element={<PrintDocumentPage />} /></Routes>
  </MemoryRouter>,
)
const INVOICE = {
  document: {
    master: { docNo: 'I-000001', docDate: '2026-12-01', dueDate: '2026-12-31', creditTerm: '30 DAYS', debtorName: 'Customer One', address1: '9 Jalan Teh', description: 'Coffee', note: 'Thank you', totalExTax: 100, tax: 8, finalTotal: 108 },
    details: [{ accNo: '500-0000', description: 'Service', qty: 2, unitPrice: 50, subTotal: 100 }],
  },
  settledBy: [],
}

beforeEach(() => {
  api.fetchDocument.mockResolvedValue(INVOICE)
  api.fetchCompanyProfile.mockResolvedValue({ companyName: 'Craftale Sdn Bhd', registerNo: '2020', address1: '1 Jalan Kopi' })
})
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.clearAllMocks() })

describe('PrintDocumentPage', () => {
  it('lays out the sheet and prints on the button', async () => {
    const print = vi.spyOn(window, 'print').mockImplementation(() => {})
    show('/accounts/print/invoice/I-000001')
    expect(await screen.findByText('INVOICE')).toBeTruthy()
    expect(api.fetchDocument).toHaveBeenCalledWith('invoice', 'I-000001')
    expect(screen.getByAltText('Craft logo').getAttribute('src')).toBe('/craft-logo.jpg')
    expect(screen.getByText('Craftale Sdn Bhd')).toBeTruthy()
    expect(screen.getByText(/2020/)).toBeTruthy()
    expect(screen.getByText('1 Jalan Kopi')).toBeTruthy()
    expect(screen.getByText('Customer One')).toBeTruthy()
    expect(screen.getByText('9 Jalan Teh')).toBeTruthy()
    expect(screen.getByText('01/12/2026')).toBeTruthy()
    expect(screen.getByText('31/12/2026')).toBeTruthy()
    expect(screen.getByText('Service')).toBeTruthy()
    expect(screen.getByText('108.00')).toBeTruthy()
    expect(screen.getByText('Thank you')).toBeTruthy()
    expect(screen.getByText('This is a computer-generated document.')).toBeTruthy()
    expect(screen.queryByText('VOID')).toBeNull()
    expect(document.title).toBe('INVOICE I-000001')
    fireEvent.click(screen.getByRole('button', { name: 'Print or save as PDF' }))
    expect(print).toHaveBeenCalledTimes(1)
    expect(document.querySelector('style')?.textContent).toMatch(/@media print[\s\S]*no-print/)
  })

  it('stamps a cancelled document VOID', async () => {
    api.fetchDocument.mockResolvedValue({ document: { master: { docNo: 'I-1', cancelled: true } }, settledBy: [] })
    show('/accounts/print/invoice/I-1')
    expect(await screen.findByText('VOID')).toBeTruthy()
  })

  it('still prints when the company profile cannot be read', async () => {
    api.fetchCompanyProfile.mockRejectedValue(new Error('down'))
    show('/accounts/print/invoice/I-000001')
    expect(await screen.findByText('INVOICE')).toBeTruthy()
    expect(screen.queryByText('Craftale Sdn Bhd')).toBeNull()
  })

  it('shows the reason when the document cannot be loaded, and refuses an unprintable type', async () => {
    api.fetchDocument.mockRejectedValue(new Error('AutoCount has no invoice X'))
    show('/accounts/print/invoice/X')
    expect(await screen.findByText('AutoCount has no invoice X')).toBeTruthy()
    cleanup()
    show('/accounts/print/journal/J-1')
    expect(await screen.findByText('This type of document cannot be printed.')).toBeTruthy()
  })

  it('shows a receipt\'s payment methods', async () => {
    api.fetchDocument.mockResolvedValue({ document: { master: { docNo: 'OR-1', dealWith: 'Customer One' }, details: [{ description: 'Payment', amount: 130 }], paymentDetails: [{ paymentMethod: 'BANK', paymentAmt: 130 }] }, settledBy: [] })
    show('/accounts/print/receipt/OR-1')
    expect(await screen.findByText('OFFICIAL RECEIPT')).toBeTruthy()
    expect(screen.getByText('Received from')).toBeTruthy()
    expect(screen.getByText('BANK')).toBeTruthy()
  })
})

describe('PrintDocumentPage extras', () => {
  it('restores the document title on unmount', async () => {
    document.title = 'Craft OS'
    show('/accounts/print/invoice/I-000001')
    await screen.findByText('INVOICE')
    expect(document.title).toBe('INVOICE I-000001')
    cleanup()
    expect(document.title).toBe('Craft OS')
  })

  it('does not print our internal reference, but prints another one', async () => {
    api.fetchDocument.mockResolvedValue({ ...INVOICE, document: { ...INVOICE.document, master: { ...INVOICE.document.master, ref: 'CO-123' } } })
    show('/accounts/print/invoice/I-000001')
    await screen.findByText('INVOICE')
    expect(screen.queryByText('Reference')).toBeNull()
    expect(screen.queryByText('CO-123')).toBeNull()
    cleanup()
    api.fetchDocument.mockResolvedValue({ ...INVOICE, document: { ...INVOICE.document, master: { ...INVOICE.document.master, ref: 'PO 77' } } })
    show('/accounts/print/invoice/I-000001')
    expect(await screen.findByText('PO 77')).toBeTruthy()
  })

  it('fixes the VOID watermark so it repeats on every page', async () => {
    api.fetchDocument.mockResolvedValue({ ...INVOICE, document: { ...INVOICE.document, master: { ...INVOICE.document.master, cancelled: true } } })
    show('/accounts/print/invoice/I-000001')
    const mark = (await screen.findByText('VOID')).parentElement!
    expect(mark.className).toContain('print:fixed')
  })
})
