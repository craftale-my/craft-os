// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import type { AcDraft } from './types'

const api = vi.hoisted(() => ({
  fetchDraft: vi.fn(), fetchMaster: vi.fn(), fetchDocument: vi.fn(), fetchPaymentMethods: vi.fn(), fetchOpenItems: vi.fn(), saveDraft: vi.fn(), submitDraft: vi.fn(),
}))
const files = vi.hoisted(() => ({ fetchAttachments: vi.fn(), uploadAttachment: vi.fn(), removeAttachment: vi.fn(), attachmentUrl: vi.fn() }))
vi.mock('./accountsApi', () => api)
vi.mock('../../shared/lib/supabase', () => ({ supabase: {} }))
vi.mock('./attachmentsApi', async (original) => ({ ...(await original<typeof import('./attachmentsApi')>()), ...files }))
vi.mock('../../shared/lib/procurement', () => ({ businessDateMYT: () => '2026-12-10' }))
vi.mock('../auth/AuthContext', () => ({ useAuth: () => ({ staff: { id: 'me' } }) }))
vi.mock('../../shared/lib/permissions', () => ({ useCan: () => ({ can: () => false }) }))

import ChangeFormPage from './ChangeFormPage'

const show = (path: string) => render(
  <MemoryRouter initialEntries={[path]}>
    <Routes>
      <Route path="/accounts/changes/new" element={<ChangeFormPage />} />
      <Route path="/accounts/changes/:id" element={<ChangeFormPage />} />
      <Route path="/accounts/changes" element={<p>change list</p>} />
    </Routes>
  </MemoryRouter>,
)
const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } })
const value = (label: string) => (screen.getByLabelText(label) as HTMLInputElement).value
const row = (kind: string, code: string, name: string) => ({ kind, code, name, is_active: true, source: 'autocount' })
const MASTER: Record<string, [string, string][]> = {
  debtor: [['300-T001', 'Customer One']], creditor: [['400-T001', 'Supplier One']],
  account: [['500-0000', 'SALES'], ['300-T001', 'Customer One']], credit_term: [['C.O.D.', 'Cash on delivery'], ['30 DAYS', 'Net 30 days']],
  location: [['HQ', 'Headquarters']], tax_code: [['SV-8', 'Service tax 8%']], department: [], journal_type: [['GENERAL', 'General']],
}

const INVOICE = {
  document: {
    master: {
      docNo: 'I-000004', docDate: '2026-12-01T00:00:00', debtorCode: '300-T001', debtorName: 'Customer One', creditTerm: '30 DAYS', description: 'Coffee',
      note: '', salesLocation: 'HQ', inclusiveTax: false, cancelled: false, netTotal: 25, status: 'Pending', ref: 'CO-abc',
    },
    details: [{ accNo: '500-0000', description: 'Service', qty: 2, unitPrice: 12.5, taxCode: '', deptNo: '' }],
  },
  settledBy: [], basis: 'fp-live',
}
const JOURNAL = {
  document: {
    master: { docNo: 'GJ-000002', docDate: '2026-12-01T00:00:00', journalType: 'GENERAL', description: 'Accrual', note: '', cancelled: false, docNo2: 'CO-j' },
    details: [{ accNo: '500-0000', description: 'A', dr: 10, cr: 0 }, { accNo: '300-T001', description: 'B', dr: 0, cr: 10 }],
  },
  settledBy: [], basis: 'fp-j',
}
const RECEIPT = {
  document: {
    master: { docNo: 'OR-000007', docType: 'OR', docDate: '2026-12-05T00:00:00', dealWith: 'Customer One', description: 'Payment received', note: '', cancelled: false, docNo2: 'CO-r' },
    details: [{ accNo: '300-T001', description: 'Payment', amount: 130 }],
    paymentDetails: [{ paymentMethod: 'BANK', paymentAmt: 130, chequeNo: '' }],
  },
  settledBy: [], basis: 'fp-r',
}
const draft = (over: Partial<AcDraft> = {}) => ({
  id: 'c1', doc_type: 'amend', status: 'draft', created_by: 'me', fail_kind: null, reject_reason: null, last_error: null, voided_at: null, autocount_doc_no: null, parent_id: null,
  payload: {
    target: { docType: 'invoice', docNo: 'I-000004' }, basis: 'fp-first', docDate: '2026-12-09',
    record: {
      master: { docDate: '2026-12-01', debtorCode: '300-T001', debtorName: 'Customer One', salesLocation: 'HQ', creditTerm: '30 DAYS', currencyRate: 1, description: 'Coffee, changed', note: '', inclusiveTax: false, submitEInvoice: false },
      details: [{ accNo: '500-0000', description: 'Service', qty: 2, unitPrice: 12.5, taxCode: '', deptNo: '' }],
    },
    before: {
      master: { docDate: '2026-12-01', debtorCode: '300-T001', debtorName: 'Customer One', salesLocation: 'HQ', creditTerm: '30 DAYS', currencyRate: 1, description: 'Coffee', note: '', inclusiveTax: false, submitEInvoice: false },
      details: [{ accNo: '500-0000', description: 'Service', qty: 2, unitPrice: 12.5, taxCode: '', deptNo: '' }],
    },
  },
  ...over,
}) as AcDraft

beforeEach(() => {
  api.fetchMaster.mockImplementation(async (kind: string) => (MASTER[kind] ?? []).map(([code, name]) => row(kind, code, name)))
  api.fetchPaymentMethods.mockResolvedValue([{ code: 'BANK', journalType: 'BANK', acceptChequeNo: true }])
  api.fetchDocument.mockResolvedValue(INVOICE)
  api.saveDraft.mockResolvedValue(undefined)
  api.submitDraft.mockResolvedValue(undefined)
  files.fetchAttachments.mockResolvedValue([])
})
afterEach(() => { cleanup(); vi.clearAllMocks() })

describe('ChangeFormPage: a posted invoice', () => {
  it('starts from the live document, locks the customer, and offers no files', async () => {
    show('/accounts/changes/new?type=invoice&no=I-000004')
    expect(await screen.findByRole('heading', { name: 'Change Invoice I-000004' })).toBeTruthy()
    expect(screen.getByText('Nothing changes in AutoCount until someone else approves it')).toBeTruthy()
    expect(api.fetchDocument).toHaveBeenCalledWith('invoice', 'I-000004')
    expect(value('Date')).toBe('2026-12-01')
    expect(value('Customer')).toBe('300-T001')
    expect((screen.getByLabelText('Customer') as HTMLInputElement).disabled).toBe(true)
    expect((screen.getByLabelText('Customer name') as HTMLInputElement).disabled).toBe(false)
    expect(value('Line 1 account')).toBe('500-0000')
    expect(value('Line 1 price')).toBe('12.50')
    expect(screen.getByRole('link', { name: 'View document' }).getAttribute('href')).toBe('/accounts/view/invoice/I-000004')
    expect(screen.queryByText('Copy to invoice')).toBeNull()
    expect(files.fetchAttachments).not.toHaveBeenCalled()
  })

  it('saves an amend draft: contract payload, new total and party, before built from the live document', async () => {
    show('/accounts/changes/new?type=invoice&no=I-000004')
    await screen.findByLabelText('Description')
    type('Description', 'Coffee, changed')
    type('Line 1 quantity', '3')
    fireEvent.click(screen.getByRole('button', { name: 'Save draft' }))
    await waitFor(() => expect(api.saveDraft).toHaveBeenCalledTimes(1))
    const input = api.saveDraft.mock.calls[0][0]
    expect(input).toMatchObject({ docType: 'amend', docDate: '2026-12-10', partyCode: '300-T001', total: 37.5, description: 'Change I-000004' })
    expect(input.id).toMatch(/^[0-9a-f-]{36}$/)
    expect(input.payload).toEqual({
      target: { docType: 'invoice', docNo: 'I-000004' }, basis: 'fp-live', docDate: '2026-12-10',
      record: {
        master: { docDate: '2026-12-01', debtorCode: '300-T001', debtorName: 'Customer One', salesLocation: 'HQ', creditTerm: '30 DAYS', currencyRate: 1, description: 'Coffee, changed', note: '', inclusiveTax: false, submitEInvoice: false },
        details: [{ accNo: '500-0000', description: 'Service', qty: 3, unitPrice: 12.5, taxCode: '', deptNo: '' }],
      },
      before: {
        master: { docDate: '2026-12-01', debtorCode: '300-T001', debtorName: 'Customer One', salesLocation: 'HQ', creditTerm: '30 DAYS', currencyRate: 1, description: 'Coffee', note: '', inclusiveTax: false, submitEInvoice: false },
        details: [{ accNo: '500-0000', description: 'Service', qty: 2, unitPrice: 12.5, taxCode: '', deptNo: '' }],
      },
    })
    expect(api.submitDraft).not.toHaveBeenCalled()
    expect(await screen.findByText('change list')).toBeTruthy()
  })

  it('submits a real change for approval', async () => {
    show('/accounts/changes/new?type=invoice&no=I-000004')
    await screen.findByLabelText('Description')
    type('Line 1 price', '20')
    fireEvent.click(screen.getByRole('button', { name: 'Submit for approval' }))
    await waitFor(() => expect(api.submitDraft).toHaveBeenCalledWith(api.saveDraft.mock.calls[0][0].id))
  })

  it('refuses to submit when nothing differs from the document', async () => {
    show('/accounts/changes/new?type=invoice&no=I-000004')
    await screen.findByLabelText('Description')
    fireEvent.click(screen.getByRole('button', { name: 'Submit for approval' }))
    expect((await screen.findByRole('alert')).textContent).toContain('Nothing was changed')
    expect(api.saveDraft).not.toHaveBeenCalled()
  })

  it('still applies the form\'s usual problems', async () => {
    show('/accounts/changes/new?type=invoice&no=I-000004')
    await screen.findByLabelText('Description')
    type('Description', '')
    fireEvent.click(screen.getByRole('button', { name: 'Submit for approval' }))
    expect((await screen.findByRole('alert')).textContent).toContain('Add a description')
    expect(api.saveDraft).not.toHaveBeenCalled()
  })

  it('does not hold an inactive customer against a change', async () => {
    api.fetchMaster.mockImplementation(async (kind: string) => (kind === 'debtor' ? [] : (MASTER[kind] ?? [])).map(([code, name]) => row(kind, code, name)))
    show('/accounts/changes/new?type=invoice&no=I-000004')
    await screen.findByLabelText('Description')
    type('Description', 'Edited')
    fireEvent.click(screen.getByRole('button', { name: 'Submit for approval' }))
    await waitFor(() => expect(api.submitDraft).toHaveBeenCalled())
  })

  it('shows the error and no form for a void document', async () => {
    api.fetchDocument.mockResolvedValue({ ...INVOICE, document: { ...INVOICE.document, master: { ...INVOICE.document.master, cancelled: true } } })
    show('/accounts/changes/new?type=invoice&no=I-000004')
    expect((await screen.findByRole('alert')).textContent).toBe('I-000004 is void and cannot be changed.')
    expect(screen.queryByLabelText('Description')).toBeNull()
  })

  it('shows the error and no form for a document that was not entered in Craft OS', async () => {
    for (const ref of ['', 'INV-77']) {
      api.fetchDocument.mockResolvedValue({ ...INVOICE, document: { ...INVOICE.document, master: { ...INVOICE.document.master, ref } } })
      show('/accounts/changes/new?type=invoice&no=I-000004')
      expect((await screen.findByRole('alert')).textContent).toBe('I-000004 was not entered in Craft OS. Change it in AutoCount.')
      expect(screen.queryByLabelText('Description')).toBeNull()
      cleanup()
    }
    api.fetchDocument.mockResolvedValue({ ...JOURNAL, document: { ...JOURNAL.document, master: { ...JOURNAL.document.master, docNo2: '' } } })
    show('/accounts/changes/new?type=journal&no=GJ-000002')
    expect((await screen.findByRole('alert')).textContent).toBe('GJ-000002 was not entered in Craft OS. Change it in AutoCount.')
  })

  it('shows AutoCount\'s answer and no form when the document is gone', async () => {
    api.fetchDocument.mockRejectedValue(new Error('AutoCount has no invoice I-000004'))
    show('/accounts/changes/new?type=invoice&no=I-000004')
    expect((await screen.findByRole('alert')).textContent).toBe('AutoCount has no invoice I-000004')
    expect(screen.queryByLabelText('Description')).toBeNull()
  })

  it('refuses a document with tax-inclusive prices rather than change them silently', async () => {
    api.fetchDocument.mockResolvedValue({ ...INVOICE, document: { ...INVOICE.document, master: { ...INVOICE.document.master, inclusiveTax: true } } })
    show('/accounts/changes/new?type=invoice&no=I-000004')
    expect((await screen.findByRole('alert')).textContent).toContain('tax-inclusive')
  })

  it('refuses an e-Invoice, with no form', async () => {
    api.fetchDocument.mockResolvedValue({ ...INVOICE, document: { ...INVOICE.document, master: { ...INVOICE.document.master, submitEInvoice: true } } })
    show('/accounts/changes/new?type=invoice&no=I-000004')
    expect((await screen.findByRole('alert')).textContent).toBe('I-000004 was submitted as an e-Invoice. Change it in AutoCount.')
    expect(screen.queryByLabelText('Description')).toBeNull()
  })

  it('refuses what the form cannot carry', async () => {
    api.fetchDocument.mockResolvedValue({ ...INVOICE, document: { ...INVOICE.document, details: [{ ...INVOICE.document.details[0], discount: '10%' }] } })
    show('/accounts/changes/new?type=invoice&no=I-000004')
    expect((await screen.findByRole('alert')).textContent).toBe('I-000004 has a line discount, which cannot be changed here. Change it in AutoCount.')
    expect(screen.queryByLabelText('Description')).toBeNull()
  })

  it('shows the live e-Invoice flag disabled and saves it untouched', async () => {
    show('/accounts/changes/new?type=invoice&no=I-000004')
    await screen.findByLabelText('Description')
    const box = screen.getByLabelText('Submit e-Invoice to LHDN through AutoCount') as HTMLInputElement
    expect(box.disabled).toBe(true)
    expect(box.checked).toBe(false)
    type('Description', 'Edited')
    fireEvent.click(screen.getByRole('button', { name: 'Save draft' }))
    await waitFor(() => expect(api.saveDraft).toHaveBeenCalledTimes(1))
    const { payload } = api.saveDraft.mock.calls[0][0]
    expect(payload.record.master.submitEInvoice).toBe(false)
    expect(payload.before.master.submitEInvoice).toBe(false)
  })

  it('does not start a change when the server gave no basis', async () => {
    api.fetchDocument.mockResolvedValue({ ...INVOICE, basis: '' })
    show('/accounts/changes/new?type=invoice&no=I-000004')
    expect((await screen.findByRole('alert')).textContent).toBe('This document cannot be changed right now. Try again.')
    expect(screen.queryByLabelText('Description')).toBeNull()
  })

  it('names what to do when no document is given, or one that cannot be changed', async () => {
    show('/accounts/changes/new')
    expect((await screen.findByRole('alert')).textContent).toBe('Open a document and press Edit to start a change.')
    cleanup()
    show('/accounts/changes/new?type=knock_off&no=K-1')
    expect((await screen.findByRole('alert')).textContent).toBe('Open a document and press Edit to start a change.')
    expect(api.fetchDocument).not.toHaveBeenCalled()
  })
})

describe('ChangeFormPage: a saved change', () => {
  it('reopens with its own record, keeps its first basis and before, and saves under the same id', async () => {
    api.fetchDraft.mockResolvedValue(draft())
    api.fetchDocument.mockResolvedValue({ ...INVOICE, basis: 'fp-first' })
    show('/accounts/changes/c1')
    await screen.findByRole('heading', { name: 'Change Invoice I-000004' })
    expect(value('Description')).toBe('Coffee, changed')
    type('Line 1 price', '14')
    fireEvent.click(screen.getByRole('button', { name: 'Save draft' }))
    await waitFor(() => expect(api.saveDraft).toHaveBeenCalledTimes(1))
    const input = api.saveDraft.mock.calls[0][0]
    expect(input.id).toBe('c1')
    expect(input.payload.basis).toBe('fp-first')
    expect(input.payload.before).toEqual(draft().payload.before)
    expect(input.payload.record.details[0].unitPrice).toBe(14)
  })

  it('shows a notice, not the form, when the document changed after the change was entered', async () => {
    api.fetchDraft.mockResolvedValue(draft())
    api.fetchDocument.mockResolvedValue({ ...INVOICE, basis: 'fp-later' })
    show('/accounts/changes/c1')
    expect((await screen.findByRole('alert')).textContent).toBe('I-000004 changed in AutoCount after this change was entered. Discard this change and start again.')
    expect(screen.getByRole('button', { name: 'Discard' })).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Start again' }).getAttribute('href')).toBe('/accounts/changes/new?type=invoice&no=I-000004')
    expect(screen.queryByRole('button', { name: 'Submit for approval' })).toBeNull()
    expect(screen.queryByLabelText('Description')).toBeNull()
  })

  it('opens even when AutoCount cannot be reached', async () => {
    api.fetchDraft.mockResolvedValue(draft())
    api.fetchDocument.mockRejectedValue(new Error('AutoCount is not reachable'))
    show('/accounts/changes/c1')
    expect(await screen.findByRole('heading', { name: 'Change Invoice I-000004' })).toBeTruthy()
    expect(value('Description')).toBe('Coffee, changed')
  })

  it('is read-only for someone else\'s draft, and a draft of another type does not open', async () => {
    api.fetchDraft.mockResolvedValue(draft({ created_by: 'other' }))
    show('/accounts/changes/c1')
    await screen.findByLabelText('Description')
    expect((screen.getByLabelText('Description') as HTMLInputElement).disabled).toBe(true)
    expect(screen.queryByRole('button', { name: 'Save draft' })).toBeNull()
    cleanup()
    api.fetchDraft.mockResolvedValue(draft({ doc_type: 'void' }))
    show('/accounts/changes/c1')
    expect((await screen.findByRole('alert')).textContent).toBe('This document does not exist.')
  })

  it('shows an editable draft\'s void target as an error with its discard button', async () => {
    api.fetchDraft.mockResolvedValue(draft())
    api.fetchDocument.mockResolvedValue({ ...INVOICE, document: { ...INVOICE.document, master: { ...INVOICE.document.master, cancelled: true } } })
    show('/accounts/changes/c1')
    expect((await screen.findByRole('alert')).textContent).toBe('I-000004 is void and cannot be changed.')
    expect(screen.getByRole('button', { name: 'Discard' }).tagName).toBe('BUTTON')
  })
})

describe('ChangeFormPage: a posted journal entry', () => {
  it('saves record and before in the journal payload shape', async () => {
    api.fetchDocument.mockResolvedValue(JOURNAL)
    show('/accounts/changes/new?type=journal&no=GJ-000002')
    expect(await screen.findByRole('heading', { name: 'Change Journal entry GJ-000002' })).toBeTruthy()
    expect(value('Description')).toBe('Accrual')
    type('Line 1 debit', '12')
    type('Line 2 credit', '12')
    fireEvent.click(screen.getByRole('button', { name: 'Submit for approval' }))
    await waitFor(() => expect(api.submitDraft).toHaveBeenCalled())
    const input = api.saveDraft.mock.calls[0][0]
    expect(input).toMatchObject({ docType: 'amend', partyCode: null, total: 12, description: 'Change GJ-000002' })
    expect(input.payload.basis).toBe('fp-j')
    expect(input.payload.target).toEqual({ docType: 'journal', docNo: 'GJ-000002' })
    expect(input.payload.record).toMatchObject({
      master: { docDate: '2026-12-01', journalType: 'GENERAL', description: 'Accrual' },
      details: [{ accNo: '500-0000', dr: 12, cr: 0 }, { accNo: '300-T001', dr: 0, cr: 12 }], saveApprove: null,
    })
    expect(input.payload.before.details).toMatchObject([{ dr: 10 }, { cr: 10 }])
  })

  it('refuses an untouched entry', async () => {
    api.fetchDocument.mockResolvedValue(JOURNAL)
    show('/accounts/changes/new?type=journal&no=GJ-000002')
    await screen.findByLabelText('Description')
    fireEvent.click(screen.getByRole('button', { name: 'Submit for approval' }))
    expect(await screen.findByText('Nothing was changed')).toBeTruthy()
    expect(api.saveDraft).not.toHaveBeenCalled()
  })
})

describe('ChangeFormPage: a posted receipt', () => {
  it('locks the party and the payer, has no settle section, and saves without settle', async () => {
    api.fetchDocument.mockResolvedValue(RECEIPT)
    show('/accounts/changes/new?type=receipt&no=OR-000007')
    expect(await screen.findByRole('heading', { name: 'Change Receipt OR-000007' })).toBeTruthy()
    expect(value('Customer (optional)')).toBe('300-T001')
    expect((screen.getByLabelText('Customer (optional)') as HTMLInputElement).disabled).toBe(true)
    expect((screen.getByLabelText('Received from') as HTMLInputElement).disabled).toBe(true)
    expect(screen.queryByText('Invoices this receipt pays')).toBeNull()
    await waitFor(() => expect(screen.getByRole('button', { name: 'Submit for approval' })).toBeTruthy())
    type('Line 1 amount', '150')
    type('Payment method 1 amount', '150')
    fireEvent.click(screen.getByRole('button', { name: 'Save draft' }))
    await waitFor(() => expect(api.saveDraft).toHaveBeenCalledTimes(1))
    const input = api.saveDraft.mock.calls[0][0]
    expect(input).toMatchObject({ docType: 'amend', partyCode: '300-T001', total: 150, description: 'Change OR-000007' })
    expect(input.payload.record).toEqual({
      partyCode: '300-T001',
      master: { docDate: '2026-12-05', currencyCode: 'MYR', currencyRate: 1, journalType: 'BANK', dealWith: 'Customer One', description: 'Payment received', note: '' },
      details: [{ accNo: '300-T001', toAccountRate: 1, description: 'Payment', amount: 150, taxCode: '', deptNo: '', inclusiveTax: false }],
      paymentDetails: [{ paymentMethod: 'BANK', chequeNo: '', paymentAmt: 150, toBankRate: 1, bankCharge: 0 }],
      autoFillOption: { taxCode: false, tariffCode: false }, saveApprove: null,
    })
    expect('settle' in input.payload.before).toBe(false)
    expect(input.payload.before.details[0].amount).toBe(130)
    expect(api.fetchOpenItems).not.toHaveBeenCalled()
  })

  it('will not save a change while the payment methods are missing', async () => {
    api.fetchPaymentMethods.mockRejectedValue(new Error('AutoCount is busy'))
    api.fetchDocument.mockResolvedValue(RECEIPT)
    show('/accounts/changes/new?type=receipt&no=OR-000007')
    await screen.findByLabelText('Received from')
    type('Line 1 amount', '150')
    fireEvent.click(screen.getByRole('button', { name: 'Save draft' }))
    expect(await screen.findByText('Payment methods could not be loaded. Try again.')).toBeTruthy()
    expect(api.saveDraft).not.toHaveBeenCalled()
  })

  it('refuses an untouched receipt', async () => {
    api.fetchDocument.mockResolvedValue(RECEIPT)
    show('/accounts/changes/new?type=receipt&no=OR-000007')
    await screen.findByLabelText('Received from')
    await waitFor(() => expect(screen.getByRole('button', { name: 'Submit for approval' }).hasAttribute('disabled')).toBe(false))
    fireEvent.click(screen.getByRole('button', { name: 'Submit for approval' }))
    expect(await screen.findByText('Nothing was changed')).toBeTruthy()
    expect(api.saveDraft).not.toHaveBeenCalled()
  })

  it('uses the payment side for a payment', async () => {
    api.fetchDocument.mockResolvedValue({ ...RECEIPT, document: { ...RECEIPT.document, details: [{ accNo: '400-T001', description: 'Pay', amount: 130 }] } })
    show('/accounts/changes/new?type=payment&no=PV-000001')
    expect(await screen.findByRole('heading', { name: 'Change Payment PV-000001' })).toBeTruthy()
    expect(value('Supplier (optional)')).toBe('400-T001')
  })
})
