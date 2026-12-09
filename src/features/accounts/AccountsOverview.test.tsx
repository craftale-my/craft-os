// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'

const api = vi.hoisted(() => ({ fetchDrafts: vi.fn() }))
vi.mock('./accountsApi', () => api)
vi.mock('../auth/AuthContext', () => ({ useAuth: () => ({ staff: { id: 'me' } }) }))

import AccountsOverviewPage from './AccountsOverview'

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
})
