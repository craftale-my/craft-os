// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'

const h = vi.hoisted(() => ({ stats: vi.fn(), imp: vi.fn() }))
vi.mock('./membersApi', () => ({
  fetchReturningStats: () => h.stats(),
  importReturning: (p: string[]) => h.imp(p),
}))

import ReturningMembers from './ReturningMembers'

const settle = async () => {
  for (let i = 0; i < 4; i++) await act(async () => { await Promise.resolve(); await Promise.resolve() })
}
async function open() {
  render(<ReturningMembers />)
  await settle()
  return screen.getByRole('region', { name: 'Returning members' })
}

beforeEach(() => {
  h.stats.mockReset().mockResolvedValue({ total: 0, joined: 0 })
  h.imp.mockReset().mockResolvedValue({ accepted: 1, refused: 1, total: 1, joined: 0 })
})
afterEach(cleanup)

describe('ReturningMembers', () => {
  it('shows the list so far', async () => {
    h.stats.mockResolvedValue({ total: 40, joined: 1 })
    const section = await open()
    expect(section.textContent).toContain('40 on the list, 1 has joined.')
  })

  it('pasting three lines and Import sends three strings, then shows the counts as the server gives them', async () => {
    const section = await open()
    const box = within(section).getByLabelText('Phone numbers, one per line')
    const go = within(section).getByRole('button', { name: 'Import' }) as HTMLButtonElement
    expect(go.disabled).toBe(true)
    fireEvent.change(box, { target: { value: '012-345 6789\n\n0123456789\nnot a number\n' } })
    fireEvent.click(go)
    fireEvent.click(go)                                       // a second click while importing sends nothing more
    await settle()
    expect(h.imp).toHaveBeenCalledTimes(1)
    expect(h.imp).toHaveBeenCalledWith(['012-345 6789', '0123456789', 'not a number'])
    expect(within(section).getByRole('status').textContent).toBe('1 accepted, 1 not a valid number. 1 on the list, 0 have joined.')
    expect((box as HTMLTextAreaElement).value).toBe('')
  })

  it('more than 5,000 numbers are refused before the server is asked', async () => {
    const section = await open()
    const lines = Array.from({ length: 5001 }, (_, i) => `01${String(20000000 + i)}`).join('\n')
    fireEvent.change(within(section).getByLabelText('Phone numbers, one per line'), { target: { value: lines } })
    fireEvent.click(within(section).getByRole('button', { name: 'Import' }))
    await settle()
    expect(within(section).getByRole('alert').textContent).toBe('Import at most 5,000 numbers at a time.')
    expect(h.imp).not.toHaveBeenCalled()
  })

  it('a refused import shows the server\'s words and keeps the list', async () => {
    h.imp.mockRejectedValue(new Error('Only the owner can do this.'))
    const section = await open()
    const box = within(section).getByLabelText('Phone numbers, one per line') as HTMLTextAreaElement
    fireEvent.change(box, { target: { value: '0123456789' } })
    fireEvent.click(within(section).getByRole('button', { name: 'Import' }))
    await settle()
    expect(within(section).getByRole('alert').textContent).toBe('Only the owner can do this.')
    expect(box.value).toBe('0123456789')
  })

  it('an uploaded file fills the box', async () => {
    const section = await open()
    const file = new File(['0123456789\n0198765432\n'], 'members.txt', { type: 'text/plain' })
    fireEvent.change(within(section).getByLabelText('Upload a list'), { target: { files: [file] } })
    await settle()
    expect((within(section).getByLabelText('Phone numbers, one per line') as HTMLTextAreaElement).value).toBe('0123456789\n0198765432\n')
  })

  it('an uploaded file with several columns keeps the first, and the help line says so', async () => {
    const section = await open()
    expect(section.textContent).toContain('For a file with several columns, the phone number must be in the first column.')
    const file = new File(['"0123456789",Ali Tan,120\n0198765432,Mei,5\n'], 'feedme.csv', { type: 'text/csv' })
    fireEvent.change(within(section).getByLabelText('Upload a list'), { target: { files: [file] } })
    await settle()
    expect((within(section).getByLabelText('Phone numbers, one per line') as HTMLTextAreaElement).value).toBe('0123456789\n0198765432\n')
  })

  it('a box with no numbers at all keeps Import off', async () => {
    const section = await open()
    fireEvent.change(within(section).getByLabelText('Phone numbers, one per line'), { target: { value: ' ,\n ; \n' } })
    expect((within(section).getByRole('button', { name: 'Import' }) as HTMLButtonElement).disabled).toBe(true)
  })
})
