// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react'
import type { Branch } from '../../shared/types'

type Res = { data: unknown; error: { message: string; code?: string } | null }

const h = vi.hoisted(() => {
  const state = {
    rows: [] as unknown[],
    listError: null as { message: string } | null,
    rpcCalls: [] as { fn: string; args: unknown }[],
    rpcResult: { data: 'new-id', error: null } as Res,
    deleteResult: { data: [{ id: 'h1' }], error: null } as Res,
    deleting: false,
  }
  const query: Record<string, unknown> = {}
  query.select = () => query
  query.gte = () => query
  query.lte = () => query
  query.order = () => query
  query.eq = () => query
  query.delete = () => { state.deleting = true; return query }
  query.then = (ok: (v: unknown) => unknown) => {
    const res = state.deleting ? state.deleteResult : state.listError ? { data: null, error: state.listError } : { data: state.rows, error: null }
    state.deleting = false
    return Promise.resolve(res).then(ok)
  }
  return {
    state,
    supabase: {
      from: () => query,
      rpc: (fn: string, args: unknown) => { state.rpcCalls.push({ fn, args }); return Promise.resolve(state.rpcResult) },
    },
  }
})

vi.mock('../../shared/lib/supabase', () => ({ supabase: h.supabase }))

const { PublicHolidaysTab } = await import('./PublicHolidaysTab')

const BRANCHES = [
  { id: 'b1', name: 'Cheras', is_active: true },
  { id: 'b2', name: 'Kepong', is_active: true },
] as unknown as Branch[]

const LABOUR = { id: 'h1', date: '2027-05-01', name: 'Labour Day', public_holiday_branches: [{ branch_id: 'b1' }, { branch_id: 'b2' }] }
const FT_DAY = { id: 'h2', date: '2027-02-01', name: 'Federal Territory Day', public_holiday_branches: [{ branch_id: 'b1' }] }

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2027-01-15T04:00:00Z'))
  h.state.rows = [FT_DAY, LABOUR]
  h.state.listError = null
  h.state.rpcCalls.length = 0
  h.state.rpcResult = { data: 'new-id', error: null }
  h.state.deleteResult = { data: [{ id: 'h1' }], error: null }
})
afterEach(() => { cleanup(); vi.useRealTimers() })

describe('PublicHolidaysTab', () => {
  it('lists the year with outlet names, "All outlets" when every outlet is listed', async () => {
    render(<PublicHolidaysTab branches={BRANCHES} canEdit />)
    expect(await screen.findByText('Labour Day')).toBeTruthy()
    expect(screen.getByText('All outlets')).toBeTruthy()
    expect(screen.getByText('Federal Territory Day')).toBeTruthy()
    expect(screen.getByText('Cheras')).toBeTruthy()
  })

  it('hides the editing controls from people who cannot edit', async () => {
    render(<PublicHolidaysTab branches={BRANCHES} canEdit={false} />)
    await screen.findByText('Labour Day')
    expect(screen.queryByText('Add holiday')).toBeNull()
    expect(screen.queryByLabelText('Edit Labour Day')).toBeNull()
  })

  it('saves a new holiday through the RPC with every outlet ticked by default', async () => {
    render(<PublicHolidaysTab branches={BRANCHES} canEdit />)
    await screen.findByText('Labour Day')
    fireEvent.click(screen.getByText('Add holiday'))
    fireEvent.change(screen.getByLabelText('Date'), { target: { value: '2027-08-31' } })
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'National Day' } })
    fireEvent.click(screen.getByText('Save'))
    await waitFor(() => expect(h.state.rpcCalls).toEqual([{
      fn: 'save_public_holiday',
      args: { p_id: null, p_date: '2027-08-31', p_name: 'National Day', p_branch_ids: ['b1', 'b2'] },
    }]))
  })

  it('refuses to save without a date, a name and an outlet', async () => {
    render(<PublicHolidaysTab branches={BRANCHES} canEdit />)
    await screen.findByText('Labour Day')
    fireEvent.click(screen.getByText('Add holiday'))
    fireEvent.click(screen.getByText('Save'))
    expect(await screen.findByText('Date, name and at least one outlet are required.')).toBeTruthy()
    expect(h.state.rpcCalls).toEqual([])
  })

  it('shows the database message when the save is rejected', async () => {
    h.state.rpcResult = { data: null, error: { message: 'This holiday has already granted PH credits.', code: '23514' } }
    render(<PublicHolidaysTab branches={BRANCHES} canEdit />)
    await screen.findByText('Labour Day')
    fireEvent.click(screen.getByLabelText('Edit Labour Day'))
    fireEvent.click(screen.getByText('Save'))
    expect(await screen.findByText('This holiday has already granted PH credits.')).toBeTruthy()
  })

  it('names the clash when the date is already taken', async () => {
    h.state.rpcResult = { data: null, error: { message: 'duplicate key value', code: '23505' } }
    render(<PublicHolidaysTab branches={BRANCHES} canEdit />)
    await screen.findByText('Labour Day')
    fireEvent.click(screen.getByLabelText('Edit Labour Day'))
    fireEvent.click(screen.getByText('Save'))
    expect(await screen.findByText('There is already a holiday on that date.')).toBeTruthy()
  })

  it('explains why a holiday with credits cannot be deleted', async () => {
    h.state.deleteResult = { data: null, error: { message: 'violates foreign key constraint', code: '23503' } }
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    render(<PublicHolidaysTab branches={BRANCHES} canEdit />)
    await screen.findByText('Labour Day')
    fireEvent.click(screen.getByLabelText('Delete Labour Day'))
    expect(await screen.findByText('This holiday has already granted PH credits.')).toBeTruthy()
  })

  it('reports a delete that removed nothing', async () => {
    h.state.deleteResult = { data: [], error: null }
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    render(<PublicHolidaysTab branches={BRANCHES} canEdit />)
    await screen.findByText('Labour Day')
    fireEvent.click(screen.getByLabelText('Delete Labour Day'))
    expect(await screen.findByText("Couldn't delete: it was not saved — you may have been signed out.")).toBeTruthy()
  })

  it('shows a load error instead of "no holidays" when the list cannot be fetched', async () => {
    h.state.listError = { message: 'boom' }
    render(<PublicHolidaysTab branches={BRANCHES} canEdit />)
    expect(await screen.findByText("Couldn't load public holidays. Check your connection and try again.")).toBeTruthy()
    expect(screen.queryByText(/No holidays entered/)).toBeNull()
    expect(screen.queryByText('Loading…')).toBeNull()
  })
})
