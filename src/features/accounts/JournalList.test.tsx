// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'

const api = vi.hoisted(() => ({ fetchDrafts: vi.fn(), callAutocount: vi.fn() }))
vi.mock('./accountsApi', () => api)
vi.mock('../auth/AuthContext', () => ({ useAuth: () => ({ staff: { id: 'me' } }) }))

import JournalListPage from './JournalList'

afterEach(() => { cleanup(); vi.clearAllMocks() })
const show = () => render(<MemoryRouter><JournalListPage /></MemoryRouter>)

describe('JournalListPage', () => {
  it('says when AutoCount sent only the first 100 entries', async () => {
    api.fetchDrafts.mockResolvedValue([])
    api.callAutocount.mockResolvedValue({ ok: true, data: { rows: [], more: true } })
    show()
    expect(await screen.findByText('Showing the first 100 entries.')).toBeTruthy()
  })

  it('shows the error when the live list call throws', async () => {
    api.fetchDrafts.mockResolvedValue([])
    api.callAutocount.mockRejectedValue(new Error('Network down'))
    show()
    expect(await screen.findByText('Network down')).toBeTruthy()
  })

  it('does not mention a limit when there is no more', async () => {
    api.fetchDrafts.mockResolvedValue([])
    api.callAutocount.mockResolvedValue({ ok: true, data: { rows: [], more: false } })
    show()
    await waitFor(() => expect(screen.getByText('No journal entries in this month.')).toBeTruthy())
    expect(screen.queryByText('Showing the first 100 entries.')).toBeNull()
  })
})
