// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react'
import type { Staff } from '../../shared/types'

type Res = { data: unknown; error: { message: string } | null }

const h = vi.hoisted(() => {
  const state = {
    rows: [] as unknown[],
    listError: null as { message: string } | null,
    rpcCalls: [] as { fn: string; args: unknown }[],
    rpcResult: { data: null, error: null } as Res,
  }
  const query: Record<string, unknown> = {}
  query.select = () => query
  query.eq = () => query
  query.order = () => query
  query.then = (ok: (v: unknown) => unknown) =>
    Promise.resolve(state.listError ? { data: null, error: state.listError } : { data: state.rows, error: null }).then(ok)
  return {
    state,
    supabase: {
      from: () => query,
      rpc: (fn: string, args: unknown) => { state.rpcCalls.push({ fn, args }); return Promise.resolve(state.rpcResult) },
    },
  }
})

vi.mock('../../shared/lib/supabase', () => ({ supabase: h.supabase }))

const { PhCreditsModal } = await import('./PhCreditsModal')

const ALI = { id: 'staff-1', name: 'Ali' } as unknown as Staff
const AUTO = {
  id: 'c1', staff_id: 'staff-1', reason: 'Christmas 2026-12-25', expires_at: '2027-03-25',
  status: 'available', grant_source: 'worked', granted_at: '2026-12-26T00:00:00Z',
}
const MANUAL = {
  id: 'c2', staff_id: 'staff-1', reason: null, expires_at: '2027-04-01',
  status: 'available', grant_source: 'manual', granted_at: '2027-01-01T00:00:00Z',
}

beforeEach(() => {
  h.state.rows = [AUTO, MANUAL]
  h.state.listError = null
  h.state.rpcCalls.length = 0
  h.state.rpcResult = { data: null, error: null }
})
afterEach(() => cleanup())

describe('PhCreditsModal', () => {
  it('lists the available credits with their holiday and an Auto tag on automatic ones', async () => {
    render(<PhCreditsModal staff={ALI} canRemove onClose={vi.fn()} onChanged={vi.fn()} />)
    expect(await screen.findByText('Christmas 2026-12-25')).toBeTruthy()
    expect(screen.getAllByText('Auto')).toHaveLength(1)
    expect(screen.getByText('Granted by a manager')).toBeTruthy()
  })

  it('says so when there are none', async () => {
    h.state.rows = []
    render(<PhCreditsModal staff={ALI} canRemove onClose={vi.fn()} onChanged={vi.fn()} />)
    expect(await screen.findByText('No PH credits available.')).toBeTruthy()
  })

  it('shows an error when the list cannot be loaded', async () => {
    h.state.listError = { message: 'boom' }
    render(<PhCreditsModal staff={ALI} canRemove onClose={vi.fn()} onChanged={vi.fn()} />)
    expect(await screen.findByText("Couldn't load PH credits: boom")).toBeTruthy()
    expect(screen.queryByText('No PH credits available.')).toBeNull()
  })

  it('hides Remove from people who cannot remove', async () => {
    render(<PhCreditsModal staff={ALI} canRemove={false} onClose={vi.fn()} onChanged={vi.fn()} />)
    await screen.findByText('Christmas 2026-12-25')
    expect(screen.queryByText('Remove')).toBeNull()
  })

  it('will not remove without a reason', async () => {
    render(<PhCreditsModal staff={ALI} canRemove onClose={vi.fn()} onChanged={vi.fn()} />)
    await screen.findByText('Christmas 2026-12-25')
    fireEvent.click(screen.getByLabelText('Remove Christmas 2026-12-25'))
    fireEvent.click(screen.getByText('Remove credit'))
    expect(await screen.findByText('Give a reason.')).toBeTruthy()
    expect(h.state.rpcCalls).toEqual([])
  })

  it('removes through the RPC with the trimmed reason, then reloads and reports the change', async () => {
    const onChanged = vi.fn()
    render(<PhCreditsModal staff={ALI} canRemove onClose={vi.fn()} onChanged={onChanged} />)
    await screen.findByText('Christmas 2026-12-25')
    fireEvent.click(screen.getByLabelText('Remove Christmas 2026-12-25'))
    fireEvent.change(screen.getByLabelText('Reason for removing'), { target: { value: '  Paid instead  ' } })
    h.state.rows = [MANUAL]
    fireEvent.click(screen.getByText('Remove credit'))
    await waitFor(() => expect(h.state.rpcCalls).toEqual([
      { fn: 'remove_ph_credit', args: { p_id: 'c1', p_reason: 'Paid instead' } },
    ]))
    await waitFor(() => expect(screen.queryByText('Christmas 2026-12-25')).toBeNull())
    expect(onChanged).toHaveBeenCalledTimes(1)
  })

  it('shows the database message when the removal is refused, and keeps the credit listed', async () => {
    h.state.rpcResult = { data: null, error: { message: 'Only a manager can remove a PH credit.' } }
    const onChanged = vi.fn()
    render(<PhCreditsModal staff={ALI} canRemove onClose={vi.fn()} onChanged={onChanged} />)
    await screen.findByText('Christmas 2026-12-25')
    fireEvent.click(screen.getByLabelText('Remove Christmas 2026-12-25'))
    fireEvent.change(screen.getByLabelText('Reason for removing'), { target: { value: 'x' } })
    fireEvent.click(screen.getByText('Remove credit'))
    expect(await screen.findByText('Only a manager can remove a PH credit.')).toBeTruthy()
    expect(screen.getByText('Christmas 2026-12-25')).toBeTruthy()
    expect(onChanged).not.toHaveBeenCalled()
  })
})
