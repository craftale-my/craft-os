// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import RedeemCode from './RedeemCode'

afterEach(() => { cleanup(); vi.useRealTimers() })

const start = { ok: true as const, code: '482913', expiresAt: '2026-12-09T10:05:00Z', rewardName: 'Any drink', pointsCost: 150 }
/** the code arrived at 10:00:01, so 4:59 is left */
function clockAt(iso = '2026-12-09T10:00:01Z') {
  vi.useFakeTimers()
  vi.setSystemTime(new Date(iso))
  return () => Date.now()
}

describe('RedeemCode', () => {
  it('the title, the reward, the points, the code read digit by digit, one use, the small print', () => {
    render(<RedeemCode start={start} onCancel={() => {}} onNew={() => {}} now={clockAt()} />)
    expect(screen.getByRole('heading', { name: 'Show the cashier' })).toBeTruthy()
    expect(screen.getByText('Any drink')).toBeTruthy()
    expect(screen.getByText('150 pts will be used')).toBeTruthy()
    const code = screen.getByLabelText('Code 4 8 2 9 1 3')
    expect(code.textContent).toBe('482 913')
    expect(screen.getByText('One use only.')).toBeTruthy()
    expect(screen.getByText('Points are only taken when the cashier confirms.')).toBeTruthy()
  })
  it('a reward that costs no points is Free', () => {
    render(<RedeemCode start={{ ...start, rewardName: 'Birthday dessert', pointsCost: 0 }} onCancel={() => {}} onNew={() => {}} now={clockAt()} />)
    expect(screen.getByText('Free')).toBeTruthy()
    expect(screen.queryByText(/pts will be used/)).toBeNull()
  })
  it('counts down each second', async () => {
    render(<RedeemCode start={start} onCancel={() => {}} onNew={() => {}} now={clockAt()} />)
    expect(screen.getByRole('timer').textContent).toBe('4:59')
    await act(async () => { vi.advanceTimersByTime(1000) })
    expect(screen.getByRole('timer').textContent).toBe('4:58')
  })
  it('at 0:00 the code goes, This code has expired., and Get a new code asks for one', async () => {
    const onNew = vi.fn()
    render(<RedeemCode start={start} onCancel={() => {}} onNew={onNew} now={clockAt()} />)
    await act(async () => { vi.advanceTimersByTime(299_000) })
    expect(screen.getByText('This code has expired.')).toBeTruthy()
    expect(screen.queryByLabelText('Code 4 8 2 9 1 3')).toBeNull()
    expect(screen.queryByRole('timer')).toBeNull()
    expect(vi.getTimerCount()).toBe(0)                                 // the second hand stops
    fireEvent.click(screen.getByRole('button', { name: 'Get a new code' }))
    expect(onNew).toHaveBeenCalledTimes(1)
  })
  it('a new code starts the count again', async () => {
    const now = clockAt()
    const { rerender } = render(<RedeemCode start={start} onCancel={() => {}} onNew={() => {}} now={now} />)
    await act(async () => { vi.advanceTimersByTime(300_000) })
    expect(screen.getByText('This code has expired.')).toBeTruthy()
    rerender(<RedeemCode start={{ ...start, code: '000123', expiresAt: '2026-12-09T10:10:01Z' }} onCancel={() => {}} onNew={() => {}} now={now} />)
    expect(screen.getByLabelText('Code 0 0 0 1 2 3').textContent).toBe('000 123')
    expect(screen.getByRole('timer').textContent).toBe('5:00')
    await act(async () => { vi.advanceTimersByTime(1000) })
    expect(screen.getByRole('timer').textContent).toBe('4:59')
  })
  it('a phone clock far ahead still shows the fresh code for 5:00', () => {
    render(<RedeemCode start={start} onCancel={() => {}} onNew={() => {}} now={clockAt('2026-12-09T10:20:00Z')} />)
    expect(screen.getByRole('timer').textContent).toBe('5:00')
  })
  it('Get a new code and Cancel are disabled while one is on its way', async () => {
    render(<RedeemCode start={start} busy onCancel={() => {}} onNew={() => {}} now={clockAt()} />)
    await act(async () => { vi.advanceTimersByTime(300_000) })
    expect((screen.getByRole('button', { name: 'Get a new code' }) as HTMLButtonElement).disabled).toBe(true)
    expect((screen.getByRole('button', { name: 'Cancel' }) as HTMLButtonElement).disabled).toBe(true)
  })
  it('Cancel, while the code runs and after it expired', async () => {
    const onCancel = vi.fn()
    render(<RedeemCode start={start} onCancel={onCancel} onNew={() => {}} now={clockAt()} />)
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    await act(async () => { vi.advanceTimersByTime(300_000) })
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(onCancel).toHaveBeenCalledTimes(2)
  })
  it('the timer is cleared when it closes', () => {
    const { unmount } = render(<RedeemCode start={start} onCancel={() => {}} onNew={() => {}} now={clockAt()} />)
    expect(vi.getTimerCount()).toBe(1)
    unmount()
    expect(vi.getTimerCount()).toBe(0)
  })
})
