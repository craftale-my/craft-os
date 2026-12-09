// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'

const api = vi.hoisted(() => ({ fetchAging: vi.fn() }))
vi.mock('./accountsApi', () => api)
vi.mock('../../shared/lib/supabase', () => ({ supabase: {} }))
vi.mock('../../shared/lib/procurement', () => ({ businessDateMYT: () => '2026-12-10' }))

import AgingPage from './AgingPage'

const show = (path: string) => render(
  <MemoryRouter initialEntries={[path]}><Routes><Route path="/accounts/aging" element={<AgingPage />} /></Routes></MemoryRouter>,
)
const doc = (over: Record<string, unknown>) => ({
  partyCode: '300-T001', partyName: 'Customer One', docNo: 'I-1', docDate: '2026-10-01', dueDate: '2026-11-01', total: 200, outstanding: 120, ...over,
})

beforeEach(() => {
  api.fetchAging.mockResolvedValue({
    rows: [doc({}), doc({ docNo: 'I-2', dueDate: '2026-12-20', outstanding: 30 }), doc({ partyCode: '300-T002', partyName: 'Bee', docNo: 'I-3', dueDate: '2026-12-01', outstanding: 10 })],
    truncated: false,
  })
})
afterEach(() => { cleanup(); vi.clearAllMocks() })

describe('AgingPage', () => {
  it('defaults to customers and shows a row per party with a column per bucket, plus a grand total', async () => {
    show('/accounts/aging')
    await screen.findByText('Customer One')
    expect(api.fetchAging).toHaveBeenCalledWith('customer')
    expect(screen.getByText('What each customer still owes, by days past the due date')).toBeTruthy()
    for (const h of ['Not due', '1–30', '31–60', '61–90', 'Over 90', 'Total']) expect(screen.getByRole('columnheader', { name: h })).toBeTruthy()
    const row = screen.getByText('Customer One').closest('tr')!
    const cells = within(row).getAllByRole('cell').map(c => c.textContent)
    expect(cells).toContain('30.00')
    expect(cells).toContain('120.00')
    expect(cells[cells.length - 1]).toBe('150.00')
    const grand = screen.getByText('Total outstanding').closest('tr')!
    expect(within(grand).getAllByRole('cell').pop()!.textContent).toBe('160.00')
  })

  it('reads the supplier side from the address and says what it counts', async () => {
    show('/accounts/aging?side=supplier')
    await screen.findByText('Customer One')
    expect(api.fetchAging).toHaveBeenCalledWith('supplier')
    expect(screen.getByText(/counts bills only/i)).toBeTruthy()
    expect(screen.getByText('What we still owe each supplier, by days past the due date')).toBeTruthy()
    expect(screen.getByText("This counts bills only; unapplied credits and payments show on the supplier's page.")).toBeTruthy()
  })

  it('opens a party to its documents, each linking to its view', async () => {
    show('/accounts/aging')
    await screen.findByText('Customer One')
    expect(screen.queryByRole('link', { name: 'I-1' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /Customer One/ }))
    expect(screen.getByRole('link', { name: 'I-1' }).getAttribute('href')).toBe('/accounts/view/invoice/I-1')
    expect(screen.getByRole('link', { name: 'I-2' })).toBeTruthy()
  })

  it('links a supplier document to the purchase invoice view', async () => {
    show('/accounts/aging?side=supplier')
    fireEvent.click(await screen.findByRole('button', { name: /Customer One/ }))
    expect(screen.getByRole('link', { name: 'I-1' }).getAttribute('href')).toBe('/accounts/view/purchase_invoice/I-1')
  })

  it('warns when the list was cut short', async () => {
    api.fetchAging.mockResolvedValue({ rows: [doc({})], truncated: true })
    show('/accounts/aging')
    await screen.findByText(/not complete/i)
  })

  it('shows an empty state and a load failure', async () => {
    api.fetchAging.mockResolvedValueOnce({ rows: [], truncated: false })
    show('/accounts/aging')
    await screen.findByText('Nothing is outstanding.')
    cleanup()
    api.fetchAging.mockRejectedValueOnce(new Error('AutoCount is busy'))
    show('/accounts/aging')
    await screen.findByText('AutoCount is busy')
  })
})
