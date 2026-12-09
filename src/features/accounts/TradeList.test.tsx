// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'

const api = vi.hoisted(() => ({ fetchDrafts: vi.fn(), callAutocount: vi.fn() }))
vi.mock('./accountsApi', () => api)
vi.mock('../auth/AuthContext', () => ({ useAuth: () => ({ staff: { id: 'me' } }) }))

import { PurchaseOrderListPage, PurchaseReturnListPage } from './TradeList'

afterEach(() => { cleanup(); vi.clearAllMocks() })

describe('purchase order and purchase return lists', () => {
  it('lists purchase orders from Craft OS and AutoCount, linking drafts and numbers', async () => {
    api.fetchDrafts.mockResolvedValue([{ id: 'p1', doc_type: 'purchase_order', status: 'draft', doc_date: '2026-12-09', description: 'Beans', total: 45, created_by: 'me', autocount_doc_no: null }])
    api.callAutocount.mockResolvedValue({ ok: true, data: { rows: [{ docNo: 'PO-000001', docDate: '2026-12-09', description: 'Beans', party: 'Supplier One', total: 45, cancelled: false, ref: '', status: 'Pending', outstanding: null, dueDate: '' }], more: false } })
    render(<MemoryRouter><PurchaseOrderListPage /></MemoryRouter>)
    expect((await screen.findByText('Beans', { selector: 'a' })).getAttribute('href')).toBe('/accounts/purchase-orders/p1')
    expect((await screen.findByRole('link', { name: 'PO-000001' })).getAttribute('href')).toBe('/accounts/view/purchase_order/PO-000001')
    expect(api.fetchDrafts).toHaveBeenCalledWith({ docType: 'purchase_order', limit: 500 })
    expect(api.callAutocount.mock.calls[0][0]).toMatchObject({ action: 'list_documents', docType: 'purchase_order' })
    expect(screen.getByRole('heading', { name: 'Purchase Orders' })).toBeTruthy()
    expect(screen.getByRole('link', { name: 'New purchase order' }).getAttribute('href')).toBe('/accounts/purchase-orders/new')
  })

  it('lists purchase returns', async () => {
    api.fetchDrafts.mockResolvedValue([])
    api.callAutocount.mockResolvedValue({ ok: true, data: { rows: [], more: false } })
    render(<MemoryRouter><PurchaseReturnListPage /></MemoryRouter>)
    expect(await screen.findByText('No purchase returns in this month.')).toBeTruthy()
    expect(api.callAutocount.mock.calls[0][0]).toMatchObject({ docType: 'purchase_return' })
    expect(screen.getByRole('heading', { name: 'Purchase Returns' })).toBeTruthy()
    expect(screen.getByRole('link', { name: 'New purchase return' }).getAttribute('href')).toBe('/accounts/purchase-returns/new')
  })
})
