// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'

const h = vi.hoisted(() => ({ discardDraft: vi.fn(), navigate: vi.fn(), approver: false }))
vi.mock('./accountsApi', () => ({ discardDraft: h.discardDraft }))
vi.mock('react-router-dom', () => ({ useNavigate: () => h.navigate }))
vi.mock('../auth/AuthContext', () => ({ useAuth: () => ({ staff: { id: 'me' } }) }))
vi.mock('../../shared/lib/permissions', () => ({ useCan: () => ({ can: () => h.approver }) }))

import { DiscardButton } from './DiscardButton'

const draft = (status: string, by = 'me') => ({ id: 'd1', status, created_by: by }) as never

afterEach(cleanup)
beforeEach(() => { vi.clearAllMocks(); h.approver = false })

describe('DiscardButton', () => {
  it('renders nothing when discarding is not allowed', () => {
    const { container, rerender } = render(<DiscardButton draft={null} backTo="/x" />)
    expect(container.innerHTML).toBe('')
    rerender(<DiscardButton draft={draft('submitted')} backTo="/x" />)
    expect(container.innerHTML).toBe('')
    rerender(<DiscardButton draft={draft('draft', 'other')} backTo="/x" />)
    expect(container.innerHTML).toBe('')
  })

  it('shows for an approver on someone else\'s failed document', () => {
    h.approver = true
    render(<DiscardButton draft={draft('failed', 'other')} backTo="/x" />)
    expect(screen.getByRole('button', { name: 'Discard' })).toBeTruthy()
  })

  it('asks first, and Keep backs out without calling the API', async () => {
    render(<DiscardButton draft={draft('draft')} backTo="/x" />)
    fireEvent.click(screen.getByRole('button', { name: 'Discard' }))
    expect(screen.getByText('Discard this for good?')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Keep' }))
    expect(screen.getByRole('button', { name: 'Discard' })).toBeTruthy()
    expect(h.discardDraft).not.toHaveBeenCalled()
  })

  it('discards and goes back on yes', async () => {
    h.discardDraft.mockResolvedValue(undefined)
    render(<DiscardButton draft={draft('draft')} backTo="/accounts/journal" />)
    fireEvent.click(screen.getByRole('button', { name: 'Discard' }))
    fireEvent.click(screen.getByRole('button', { name: 'Yes, discard' }))
    await waitFor(() => expect(h.navigate).toHaveBeenCalledWith('/accounts/journal'))
    expect(h.discardDraft).toHaveBeenCalledWith('d1')
  })

  it('shows the error and stays', async () => {
    h.discardDraft.mockRejectedValue(new Error('Only the author can discard this'))
    render(<DiscardButton draft={draft('draft')} backTo="/x" />)
    fireEvent.click(screen.getByRole('button', { name: 'Discard' }))
    fireEvent.click(screen.getByRole('button', { name: 'Yes, discard' }))
    expect((await screen.findByRole('alert')).textContent).toBe('Only the author can discard this')
    expect(h.navigate).not.toHaveBeenCalled()
    expect((screen.getByRole('button', { name: 'Yes, discard' }) as HTMLButtonElement).disabled).toBe(false)
  })
})
