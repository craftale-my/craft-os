// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'

const api = vi.hoisted(() => ({ fetchDrafts: vi.fn(), fetchDashboard: vi.fn() }))
vi.mock('./accountsApi', () => api)
vi.mock('../auth/AuthContext', () => ({ useAuth: () => ({ staff: { id: 'me' } }) }))

import AccountsOverviewPage from './AccountsOverview'

const DASH = {
  asOf: '2026-12-10',
  sales: { total: 300.5, days: [{ date: '2026-12-09', total: 100 }, { date: '2026-12-10', total: 200.5 }] },
  receivable: { total: 1000, overdue: 250.25, count: 4 },
  payable: { total: 500, overdue: 0, count: 1, truncated: true },
  quotations: { pending: { count: 3, total: 90 }, won: { count: 1, total: 40.5 }, lost: { count: 0, total: 0 } },
}

beforeEach(() => { api.fetchDashboard.mockResolvedValue(DASH) })
afterEach(() => { cleanup(); vi.clearAllMocks() })

describe('AccountsOverviewPage', () => {
  it('counts every document type and opens the all-documents list', async () => {
    api.fetchDrafts.mockResolvedValue([])
    const { container } = render(<MemoryRouter><AccountsOverviewPage /></MemoryRouter>)
    await waitFor(() => expect(api.fetchDrafts).toHaveBeenCalledWith({ limit: 1000 }))
    const links = [...container.querySelectorAll('a')].map(a => a.getAttribute('href'))
    expect(links).toContain('/accounts/documents?show=mine')
    expect(links).toContain('/accounts/documents?show=failed')
    expect(links).toContain('/accounts/receipts/new')
    expect(links).toContain('/accounts/payments/new')
  })

  it('starts an invoice or a purchase invoice from the overview', async () => {
    api.fetchDrafts.mockResolvedValue([])
    render(<MemoryRouter><AccountsOverviewPage /></MemoryRouter>)
    await waitFor(() => expect(api.fetchDrafts).toHaveBeenCalled())
    expect(screen.getByRole('link', { name: 'New invoice' }).getAttribute('href')).toBe('/accounts/invoices/new')
    expect(screen.getByRole('link', { name: 'New purchase invoice' }).getAttribute('href')).toBe('/accounts/bills/new')
    for (const name of ['New receipt', 'New payment', 'New journal entry']) expect(screen.getByRole('link', { name })).toBeTruthy()
  })

  it('shows the four figures from AutoCount above the queue cards', async () => {
    api.fetchDrafts.mockResolvedValue([])
    render(<MemoryRouter><AccountsOverviewPage /></MemoryRouter>)
    await screen.findByText('Sales, last 30 days')
    expect(screen.getByTestId('dash-sales').textContent).toContain('RM 300.50')
    expect(screen.getAllByTestId('sales-bar')).toHaveLength(2)
    const receivable = screen.getByTestId('dash-receivable')
    expect(receivable.textContent).toContain('RM 1,000.00')
    expect(receivable.textContent).toContain('RM 250.25 overdue')
    expect(receivable.getAttribute('href')).toBe('/accounts/aging')
    expect(receivable.querySelector('.text-bad')).not.toBeNull()
    const payable = screen.getByTestId('dash-payable')
    expect(payable.textContent).toContain('at least RM 500.00')
    expect(payable.querySelector('.text-bad')).toBeNull()
    expect(payable.getAttribute('href')).toBe('/accounts/aging?side=supplier')
    const q = screen.getByTestId('dash-quotations').textContent ?? ''
    expect(q).toContain('Quotations, last 12 months')
    expect(q).toContain('RM 40.50')
    expect(screen.getByText('My drafts')).toBeTruthy()
  })

  it('shows the time the figures were read, and marks truncated sales and quotations as at least', async () => {
    api.fetchDrafts.mockResolvedValue([])
    api.fetchDashboard.mockResolvedValue({
      ...DASH, asOf: new Date(2026, 11, 10, 14, 5).toISOString(),
      sales: { ...DASH.sales, truncated: true }, quotations: { ...DASH.quotations, truncated: true },
    })
    render(<MemoryRouter><AccountsOverviewPage /></MemoryRouter>)
    expect(await screen.findByText('As of 14:05')).toBeTruthy()
    expect(screen.getByTestId('dash-sales').textContent).toContain('at least RM 300.50')
    expect(screen.getByTestId('dash-quotations').textContent).toContain('at least RM 40.50')
    expect(screen.getByTestId('dash-receivable').textContent).not.toContain('at least')
  })

  it('shows no as-of line when asOf holds no time, and no at least when nothing is truncated', async () => {
    api.fetchDrafts.mockResolvedValue([])
    render(<MemoryRouter><AccountsOverviewPage /></MemoryRouter>)
    await screen.findByText('Sales, last 30 days')
    expect(screen.queryByText(/^As of/)).toBeNull()
    expect(screen.getByTestId('dash-sales').textContent).not.toContain('at least')
  })

  it('shows one quiet line when the figures fail and keeps the queue cards', async () => {
    api.fetchDrafts.mockResolvedValue([])
    api.fetchDashboard.mockRejectedValue(new Error('AutoCount is busy'))
    render(<MemoryRouter><AccountsOverviewPage /></MemoryRouter>)
    expect(await screen.findByText('The figures from AutoCount could not be loaded: AutoCount is busy')).toBeTruthy()
    expect(screen.queryByText('Sales, last 30 days')).toBeNull()
    expect(screen.getByText('Awaiting approval')).toBeTruthy()
    expect(screen.queryByText('Loading figures from AutoCount…')).toBeNull()
  })
})
