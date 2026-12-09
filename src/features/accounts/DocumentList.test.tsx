// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import type { AcDraft } from './types'

const api = vi.hoisted(() => ({ fetchDrafts: vi.fn(), callAutocount: vi.fn() }))
vi.mock('./accountsApi', () => api)
vi.mock('../auth/AuthContext', () => ({ useAuth: () => ({ staff: { id: 'me' } }) }))

import { AllDocumentsPage, ChangeListPage, ReceiptListPage, VoidListPage } from './CashList'
import { InvoiceListPage } from './TradeList'

afterEach(() => { cleanup(); vi.useRealTimers(); vi.clearAllMocks() })
const row = (over: Partial<AcDraft>) => ({ id: 'a', doc_type: 'receipt', status: 'draft', doc_date: '2026-12-09', description: 'Payment received', total: 130, created_by: 'me', updated_at: '2026-12-09T02:00:00Z', autocount_doc_no: null, ...over }) as AcDraft

describe('document lists', () => {
  it('lists receipts from Craft OS and from AutoCount, with who each is from', async () => {
    api.fetchDrafts.mockResolvedValue([row({})])
    api.callAutocount.mockResolvedValue({ ok: true, data: { rows: [{ docNo: 'OR-000001', docDate: '2026-12-09', description: 'receipt 130', party: 'Customer One', total: 130, cancelled: false, ref: 'CO-1' }], more: false } })
    render(<MemoryRouter><ReceiptListPage /></MemoryRouter>)
    expect((await screen.findByText('Payment received')).closest('a')?.getAttribute('href')).toBe('/accounts/receipts/a')
    expect(await screen.findByText('Customer One · receipt 130')).toBeTruthy()
    expect(screen.getByText('From Craft OS')).toBeTruthy()
    expect(api.fetchDrafts).toHaveBeenCalledWith({ docType: 'receipt', limit: 500 })
    expect(api.callAutocount.mock.calls[0][0]).toMatchObject({ action: 'list_documents', docType: 'receipt', page: 1 })
    expect(screen.getByRole('link', { name: 'New receipt' }).getAttribute('href')).toBe('/accounts/receipts/new')
  })

  it('lists every type together, each opening its own page, and asks AutoCount for nothing', async () => {
    api.fetchDrafts.mockResolvedValue([row({}), row({ id: 'j', doc_type: 'journal', description: 'Accrual' }), row({ id: 'k', doc_type: 'knock_off', description: 'Knock-off 300-T001' })])
    render(<MemoryRouter><AllDocumentsPage /></MemoryRouter>)
    expect((await screen.findByText('Accrual')).closest('a')?.getAttribute('href')).toBe('/accounts/journal/j')
    expect(screen.getByText('Knock-off 300-T001').closest('a')?.getAttribute('href')).toBe('/accounts/knockoffs/k')
    expect(screen.getByText('Journal entry')).toBeTruthy()
    expect(api.fetchDrafts).toHaveBeenCalledWith({ limit: 500 })
    await waitFor(() => expect(screen.queryByText('In AutoCount')).toBeNull())
    expect(api.callAutocount).not.toHaveBeenCalled()
  })

  it('links each live number to its view and shows status, balance and Overdue', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-20T04:00:00Z'))
    api.fetchDrafts.mockResolvedValue([])
    const live = (over: object) => ({ docDate: '2026-12-01', description: '', party: '', total: 108, cancelled: false, ref: '', status: '', outstanding: null, dueDate: '', ...over })
    api.callAutocount.mockResolvedValue({ ok: true, data: { more: false, rows: [
      live({ docNo: 'I-1', status: 'Partial Payment', outstanding: 58, dueDate: '2026-12-10' }),
      live({ docNo: 'I-2', status: 'Partial Payment', outstanding: 20, dueDate: '2026-12-31' }),
      live({ docNo: 'I-3', status: 'Full Payment', outstanding: 0, dueDate: '2026-12-01' }),
      live({ docNo: 'I-4', cancelled: true, outstanding: 30, dueDate: '2026-12-01' }),
    ] } })
    render(<MemoryRouter><InvoiceListPage /></MemoryRouter>)
    expect((await screen.findByRole('link', { name: 'I-1' })).getAttribute('href')).toBe('/accounts/view/invoice/I-1')
    expect(screen.getByText('RM 58.00 due')).toBeTruthy()
    expect(screen.getByText('RM 20.00 due')).toBeTruthy()
    expect(screen.getAllByText('Overdue')).toHaveLength(1)
    expect(screen.queryByText('RM 30.00 due')).toBeNull()
    expect(screen.getAllByText('Partial Payment')).toHaveLength(2)
    expect(screen.getByText('Full Payment')).toBeTruthy()
    expect(screen.getByText('Void')).toBeTruthy()
    expect(screen.queryByText(/use AutoCount/)).toBeNull()
  })

  it('lists void requests as drafts only, each opening its own page', async () => {
    api.fetchDrafts.mockResolvedValue([row({ id: 'v1', doc_type: 'void', description: 'Void I-000001' })])
    render(<MemoryRouter><VoidListPage /></MemoryRouter>)
    expect((await screen.findByText('Void I-000001')).closest('a')?.getAttribute('href')).toBe('/accounts/voids/v1')
    expect(api.fetchDrafts).toHaveBeenCalledWith({ docType: 'void', limit: 500 })
    expect(screen.queryByText('In AutoCount')).toBeNull()
    expect(api.callAutocount).not.toHaveBeenCalled()
  })

  it('lists change drafts only, each opening on the changes pages, with the Changed tag on a changed original', async () => {
    api.fetchDrafts.mockResolvedValue([row({ id: 'c1', doc_type: 'amend', description: 'Change I-000004' })])
    render(<MemoryRouter><ChangeListPage /></MemoryRouter>)
    expect((await screen.findByText('Change I-000004')).closest('a')?.getAttribute('href')).toBe('/accounts/changes/c1')
    expect(api.fetchDrafts).toHaveBeenCalledWith({ docType: 'amend', limit: 500 })
    expect(api.callAutocount).not.toHaveBeenCalled()
  })

  it('tags a posted original that has been changed', async () => {
    api.fetchDrafts.mockResolvedValue([row({ id: 'i1', doc_type: 'invoice', status: 'posted', description: 'Coffee', amended_at: '2026-12-10T01:00:00Z' })])
    api.callAutocount.mockResolvedValue({ ok: true, data: { rows: [], more: false } })
    render(<MemoryRouter><InvoiceListPage /></MemoryRouter>)
    expect(await screen.findByText('Changed')).toBeTruthy()
  })
})
