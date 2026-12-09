// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import type { AcDraft } from './types'

const api = vi.hoisted(() => ({ fetchDrafts: vi.fn(), callAutocount: vi.fn() }))
vi.mock('./accountsApi', () => api)
vi.mock('../auth/AuthContext', () => ({ useAuth: () => ({ staff: { id: 'me' } }) }))

import { AllDocumentsPage, ReceiptListPage } from './CashList'

afterEach(() => { cleanup(); vi.clearAllMocks() })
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
})
