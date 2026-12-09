// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'

const api = vi.hoisted(() => ({ fetchDrafts: vi.fn() }))
vi.mock('./accountsApi', () => api)
vi.mock('../auth/AuthContext', () => ({ useAuth: () => ({ staff: { id: 'me' } }) }))

import AccountsOverviewPage from './AccountsOverview'

afterEach(() => { cleanup(); vi.clearAllMocks() })

describe('AccountsOverviewPage', () => {
  it('counts journal entries only, since every counter opens the journal list', async () => {
    api.fetchDrafts.mockResolvedValue([])
    render(<MemoryRouter><AccountsOverviewPage /></MemoryRouter>)
    await waitFor(() => expect(api.fetchDrafts).toHaveBeenCalledWith({ docType: 'journal', limit: 1000 }))
  })
})
