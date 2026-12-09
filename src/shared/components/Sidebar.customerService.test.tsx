// src/shared/components/Sidebar.customerService.test.tsx
// @vitest-environment jsdom
//
// The Customer Service entry shows only for staff with cs_role, calls
// openCustomerService() on click, and shows its message when it fails.
// With the module switcher it is the switcher's last tile; in the flat
// sidebar (no switcher) it sits with the pinned items.
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest'
import { render, screen, cleanup, fireEvent, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'

// Same supabase stub as Sidebar.test.tsx: the module graph pulls in
// NotificationBell → supabase, and an unmocked import would hit PROD.
vi.mock('../lib/supabase', () => {
  const query: Record<string, unknown> = {}
  for (const m of ['select', 'eq', 'is', 'order', 'limit', 'update']) query[m] = () => query
  query.then = (ok: (v: unknown) => unknown) => Promise.resolve({ data: [], error: null }).then(ok)
  const channel = {
    on: () => channel,
    subscribe: (cb?: (s: string) => void) => { cb?.('SUBSCRIBED'); return channel },
  }
  return { supabase: { from: () => query, channel: () => channel, removeChannel: vi.fn() } }
})

const h = vi.hoisted(() => ({
  staff: { id: 's1', name: 'Yong', rank: 'manager', avatar: null, cs_role: 'agent' as string | null },
  open: vi.fn<() => Promise<string | null>>(),
  // true ⇒ every capability ⇒ many pages ⇒ module switcher; false ⇒ flat sidebar
  canAll: true,
}))

vi.mock('../../features/auth/AuthContext', () => ({
  useAuth: () => ({ staff: h.staff, signOut: vi.fn() }),
}))
vi.mock('../lib/permissions', () => ({ useCan: () => ({ can: () => h.canAll }) }))
vi.mock('../lib/customerService', () => ({ openCustomerService: h.open }))

const { SidebarContent } = await import('./Sidebar')

const renderSidebar = (onNavigate = vi.fn()) => {
  render(
    <MemoryRouter initialEntries={['/profile']}>
      <SidebarContent onNavigate={onNavigate} />
    </MemoryRouter>,
  )
  return { onNavigate }
}

beforeEach(() => {
  h.staff.cs_role = 'agent'
  h.canAll = true
  h.open.mockReset()
})
afterEach(() => cleanup())

const csButton = () => screen.queryByRole('button', { name: /customer service/i })
const openSwitcher = () => fireEvent.click(screen.getByRole('button', { name: /switch module/i }))

describe('Customer Service in the module switcher', () => {
  it('is not in the sidebar footer, only in the switcher', () => {
    renderSidebar()
    expect(csButton()).toBeNull()
    openSwitcher()
    expect(within(screen.getByRole('dialog')).getByRole('button', { name: /customer service/i })).toBeTruthy()
  })

  it('is hidden without cs_role', () => {
    h.staff.cs_role = null
    renderSidebar()
    openSwitcher()
    expect(csButton()).toBeNull()
  })

  it('opens Customer Service, closes the switcher and the drawer on success', async () => {
    h.open.mockResolvedValue(null)
    const { onNavigate } = renderSidebar()
    openSwitcher()
    fireEvent.click(csButton()!)
    expect(h.open).toHaveBeenCalledTimes(1)
    await waitFor(() => expect(onNavigate).toHaveBeenCalled())
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('shows the failure message inside the switcher and keeps it open', async () => {
    h.open.mockResolvedValue("You don't have Customer Service access yet. Ask an admin.")
    const { onNavigate } = renderSidebar()
    openSwitcher()
    fireEvent.click(csButton()!)
    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toMatch(/ask an admin/i)
    expect(screen.getByRole('dialog').contains(alert)).toBe(true)
    expect(onNavigate).not.toHaveBeenCalled()
  })
})

describe('Customer Service in the flat sidebar', () => {
  beforeEach(() => { h.canAll = false })

  it('has no switcher and keeps the entry in the footer', async () => {
    h.open.mockResolvedValue(null)
    const { onNavigate } = renderSidebar()
    expect(screen.queryByRole('button', { name: /switch module/i })).toBeNull()
    fireEvent.click(csButton()!)
    expect(h.open).toHaveBeenCalledTimes(1)
    await waitFor(() => expect(onNavigate).toHaveBeenCalled())
  })

  it('is hidden without cs_role', () => {
    h.staff.cs_role = null
    renderSidebar()
    expect(csButton()).toBeNull()
  })
})
