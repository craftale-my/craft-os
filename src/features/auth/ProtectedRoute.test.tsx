// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'

const state = vi.hoisted(() => ({
  auth: { user: { id: 'u' } as unknown, staff: { id: 's', rank: 'manager', onboarding_completed: true } as unknown, loading: false },
  lookups: { loading: false },
  allowed: true,
}))
vi.mock('./AuthContext', () => ({ useAuth: () => state.auth }))
vi.mock('../../shared/lib/permissions', () => ({ useCan: () => ({ can: () => state.allowed }) }))
vi.mock('../../shared/lib/lookups', () => ({ useLookups: () => state.lookups }))

import { ProtectedRoute } from './ProtectedRoute'

const show = () => render(
  <MemoryRouter initialEntries={['/accounts']}>
    <Routes>
      <Route path="/accounts" element={<ProtectedRoute requireCap={'accounts.view' as never}><p>secret page</p></ProtectedRoute>} />
      <Route path="/profile" element={<p>profile page</p>} />
    </Routes>
  </MemoryRouter>,
)
const spinner = (c: HTMLElement) => c.querySelector('.animate-spin')

beforeEach(() => {
  state.auth = { user: { id: 'u' }, staff: { id: 's', rank: 'manager', onboarding_completed: true }, loading: false }
  state.lookups = { loading: false }
  state.allowed = true
})
afterEach(cleanup)

describe('ProtectedRoute with requireCap', () => {
  it('shows a spinner, not the page or a redirect, while the role lookups load', () => {
    state.lookups = { loading: true }
    state.allowed = false
    const { container } = show()
    expect(spinner(container)).not.toBeNull()
    expect(screen.queryByText('secret page')).toBeNull()
    expect(screen.queryByText('profile page')).toBeNull()
  })

  it('renders the page once the lookups are in and the capability is held', () => {
    const { container } = show()
    expect(spinner(container)).toBeNull()
    expect(screen.getByText('secret page')).toBeTruthy()
  })

  it('redirects to the profile once the lookups are in and the capability is missing', () => {
    state.allowed = false
    show()
    expect(screen.getByText('profile page')).toBeTruthy()
    expect(screen.queryByText('secret page')).toBeNull()
  })
})
