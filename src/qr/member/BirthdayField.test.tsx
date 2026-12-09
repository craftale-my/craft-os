// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import BirthdayField from './BirthdayField'

afterEach(cleanup)

const choose = (day: string, month: string) => {
  fireEvent.change(screen.getByLabelText('Day'), { target: { value: day } })
  fireEvent.change(screen.getByLabelText('Month'), { target: { value: month } })
}
const save = () => screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement

describe('BirthdayField', () => {
  it('two labelled selects, day 1–31 and the twelve months, the once-only note', () => {
    render(<BirthdayField onSave={vi.fn(async () => ({ ok: true as const }))} onCancel={() => {}} />)
    const day = screen.getByLabelText('Day') as HTMLSelectElement
    const month = screen.getByLabelText('Month') as HTMLSelectElement
    expect(day.tagName).toBe('SELECT'); expect(month.tagName).toBe('SELECT')
    expect(Array.from(day.options).filter((o) => o.value !== '').map((o) => o.value)).toEqual(Array.from({ length: 31 }, (_, i) => String(i + 1)))
    expect(Array.from(month.options).filter((o) => o.value !== '').map((o) => o.text)).toEqual(
      ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'])
    expect(screen.getByText('You can set this once.')).toBeTruthy()
  })
  it('Save waits for both, then sends day and month as numbers', async () => {
    const onSave = vi.fn(async () => ({ ok: true as const }))
    render(<BirthdayField onSave={onSave} onCancel={() => {}} />)
    expect(save().disabled).toBe(true)
    fireEvent.change(screen.getByLabelText('Day'), { target: { value: '14' } })
    expect(save().disabled).toBe(true)
    fireEvent.change(screen.getByLabelText('Month'), { target: { value: '3' } })
    expect(save().disabled).toBe(false)
    await act(async () => { fireEvent.click(save()) })
    expect(onSave).toHaveBeenCalledWith(14, 3)
  })
  it('a double tap saves once', async () => {
    let done: (v: { ok: true }) => void = () => {}
    const onSave = vi.fn(() => new Promise<{ ok: true }>((r) => { done = r }))
    render(<BirthdayField onSave={onSave} onCancel={() => {}} />)
    choose('14', '3')
    fireEvent.click(save()); fireEvent.click(save())
    expect(onSave).toHaveBeenCalledTimes(1)
    expect(save().disabled).toBe(true)
    await act(async () => { done({ ok: true }) })
  })
  it.each([
    ['invalid', 'That date does not exist.'],
    ['already_set', 'Your birthday is already set. Ask our staff to change it.'],
    ['network', 'No connection. Try again.'],
  ])('refused (%s) shows its copy', async (reason, text) => {
    render(<BirthdayField onSave={vi.fn(async () => ({ ok: false as const, reason }))} onCancel={() => {}} />)
    choose('31', '2')
    await act(async () => { fireEvent.click(save()) })
    expect(screen.getByRole('alert').textContent).toBe(text)
    expect(save().disabled).toBe(false)
  })
  it('a save that throws reads as no connection', async () => {
    render(<BirthdayField onSave={vi.fn(async () => { throw new Error('Load failed') })} onCancel={() => {}} />)
    choose('1', '1')
    await act(async () => { fireEvent.click(save()) })
    expect(screen.getByRole('alert').textContent).toBe('No connection. Try again.')
  })
  it('Cancel', () => {
    const onCancel = vi.fn()
    render(<BirthdayField onSave={vi.fn(async () => ({ ok: true as const }))} onCancel={onCancel} />)
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(onCancel).toHaveBeenCalled()
  })
})
