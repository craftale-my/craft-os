// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import type { AdminReward } from './membersApi'

const h = vi.hoisted(() => ({ list: vi.fn(), save: vi.fn(), lookups: vi.fn() }))
vi.mock('./membersApi', () => ({
  fetchRewards: () => h.list(),
  saveReward: (r: unknown) => h.save(r),
}))
vi.mock('../menu/menuEditorApi', () => ({ fetchLookups: () => h.lookups() }))

import RewardsSection from './RewardsSection'

const REWARDS: AdminReward[] = [
  { id: 'b', name: 'Birthday dessert', kind: 'birthday', pointsCost: 0, sortOrder: 0, isActive: true,
    slots: [{ slotNo: 1, label: 'Dessert', capSen: 1800, categoryIds: ['cake'] }] },
  { id: 'r1', name: 'RM 3 off a drink', kind: 'points', pointsCost: 50, sortOrder: 1, isActive: true,
    slots: [{ slotNo: 1, label: 'Drink', capSen: 300, categoryIds: ['coffee', 'tea'] }] },
  { id: 'r2', name: 'Any drink', kind: 'points', pointsCost: 150, sortOrder: 2, isActive: true,
    slots: [{ slotNo: 1, label: 'Drink', capSen: 1800, categoryIds: ['coffee', 'tea'] }] },
  { id: 'r3', name: 'Drink + cake', kind: 'points', pointsCost: 300, sortOrder: 3, isActive: false,
    slots: [{ slotNo: 1, label: 'Drink', capSen: 1800, categoryIds: ['coffee'] }, { slotNo: 2, label: 'Cake', capSen: 1800, categoryIds: ['cake'] }] },
]
const CATS = [
  { id: 'coffee', name: 'Coffee', isActive: true, sortOrder: 1, productCount: 3 },
  { id: 'tea', name: 'Tea', isActive: true, sortOrder: 2, productCount: 3 },
  { id: 'cake', name: 'DESSERT', isActive: true, sortOrder: 3, productCount: 3 },
]

const settle = async () => {
  for (let i = 0; i < 4; i++) await act(async () => { await Promise.resolve(); await Promise.resolve() })
}
async function open(isOwner = true) {
  render(<RewardsSection isOwner={isOwner} />)
  await settle()
  return screen.getByRole('region', { name: 'Rewards' })
}

beforeEach(() => {
  h.list.mockReset().mockResolvedValue(REWARDS)
  h.save.mockReset().mockImplementation(async (r: AdminReward) => ({ ...r, id: r.id ?? 'new' }))
  h.lookups.mockReset().mockResolvedValue({ categories: CATS, catalogs: [], groups: [], addOns: [] })
})
afterEach(cleanup)

describe('RewardsSection', () => {
  it('loading, then the four rewards with their points, items and caps', async () => {
    let resolve: (r: AdminReward[]) => void = () => {}
    h.list.mockReturnValue(new Promise<AdminReward[]>((r) => { resolve = r }))
    render(<RewardsSection isOwner />)
    expect(screen.getByText('Loading…')).toBeTruthy()
    await act(async () => { resolve(REWARDS) })
    await settle()
    const rows = within(screen.getByRole('table')).getAllByRole('row')
    expect(rows).toHaveLength(5)
    expect(rows[1].textContent).toContain('Birthday dessert')
    expect(rows[1].textContent).toContain('DESSERT')
    expect(rows[2].textContent).toContain('RM 3 off a drink')
    expect(rows[2].textContent).toContain('50')
    expect(rows[2].textContent).toContain('Up to RM 3')
    expect(rows[3].textContent).toContain('Any drink')
    expect(rows[3].textContent).toContain('150')
    expect(rows[3].textContent).toContain('Up to RM 18')
    expect(rows[3].textContent).toContain('Coffee, Tea')
    expect(rows[4].textContent).toContain('300')
    expect(rows[4].textContent).toContain('Off')
  })

  it('a load error offers Retry', async () => {
    h.list.mockRejectedValueOnce(new Error('You cannot see members.'))
    const section = await open()
    expect(within(section).getByRole('alert').textContent).toContain('You cannot see members.')
    fireEvent.click(within(section).getByRole('button', { name: 'Retry' }))
    await settle()
    expect(within(section).getByText('Any drink')).toBeTruthy()
  })

  it('the birthday row has no points field and no delete', async () => {
    const section = await open()
    const rows = within(section).getAllByRole('row')
    fireEvent.click(within(rows[1]).getByRole('button', { name: 'Edit' }))
    const form = within(section).getByRole('form', { name: 'Reward' })
    expect((within(rows[2]).getByRole('button', { name: 'Edit' }) as HTMLButtonElement).disabled).toBe(true)
    expect(within(form).queryByLabelText('Points')).toBeNull()
    expect(within(form).queryByRole('button', { name: /Delete/ })).toBeNull()
    expect(within(form).queryByRole('button', { name: 'Add a second item' })).toBeNull()
    expect((within(form).getByLabelText('Name') as HTMLInputElement).value).toBe('Birthday dessert')
    expect((within(form).getByLabelText('Up to RM') as HTMLInputElement).value).toBe('18')
    expect(within(section).queryByRole('button', { name: /Delete/ })).toBeNull()
  })

  it('Add reward opens an empty form with one item; Save waits for a valid reward and says what is missing', async () => {
    const section = await open()
    fireEvent.click(within(section).getByRole('button', { name: 'Add reward' }))
    const form = within(section).getByRole('form', { name: 'Reward' })
    expect((within(form).getByLabelText('Name') as HTMLInputElement).value).toBe('')
    expect(within(form).getAllByLabelText('Up to RM')).toHaveLength(1)
    expect(within(form).getByRole('button', { name: 'Add a second item' })).toBeTruthy()
    const save = within(form).getByRole('button', { name: 'Save' }) as HTMLButtonElement
    expect(save.disabled).toBe(true)
    expect(within(form).getByRole('status').textContent).toBe('Enter a name')
    for (const b of within(section).getAllByRole('button', { name: 'Edit' })) expect((b as HTMLButtonElement).disabled).toBe(true)
    expect(within(section).queryByRole('button', { name: 'Add reward' })).toBeNull()
    fireEvent.change(within(form).getByLabelText('Name'), { target: { value: 'Two drinks' } })
    expect(form.textContent).toContain('Enter the points')
    fireEvent.change(within(form).getByLabelText('Points'), { target: { value: '400' } })
    fireEvent.change(within(form).getByLabelText('Label'), { target: { value: 'Drink' } })
    fireEvent.change(within(form).getByLabelText('Up to RM'), { target: { value: '0' } })
    expect(form.textContent).toContain('Enter an amount above RM 0.00')
    fireEvent.change(within(form).getByLabelText('Up to RM'), { target: { value: '18' } })
    expect(form.textContent).toContain('Choose at least one category')
    expect(save.disabled).toBe(true)
    fireEvent.click(within(form).getByRole('checkbox', { name: 'Coffee' }))
    expect(save.disabled).toBe(false)
    fireEvent.click(within(form).getByRole('button', { name: 'Add a second item' }))
    expect(within(form).getAllByLabelText('Up to RM')).toHaveLength(2)
    expect(within(form).queryByRole('button', { name: 'Add a second item' })).toBeNull()
    expect(save.disabled).toBe(true)
    fireEvent.click(within(form).getByRole('button', { name: 'Remove item 2' }))
    expect(save.disabled).toBe(false)
    fireEvent.click(save)
    fireEvent.click(save)                                   // a second click while saving sends nothing more
    await settle()
    expect(h.save).toHaveBeenCalledTimes(1)
    expect(h.save).toHaveBeenCalledWith({
      id: null, name: 'Two drinks', kind: 'points', pointsCost: 400, sortOrder: 4, isActive: true,
      slots: [{ slotNo: 1, label: 'Drink', capSen: 1800, categoryIds: ['coffee'] }],
    })
    expect(within(section).queryByRole('form', { name: 'Reward' })).toBeNull()
    expect(within(section).getByText('Two drinks')).toBeTruthy()
    expect(within(section).getByRole('status').textContent).toBe('Saved')
  })

  it('an edit sends caps in sen and keeps the id', async () => {
    const section = await open()
    const rows = within(section).getAllByRole('row')
    fireEvent.click(within(rows[2]).getByRole('button', { name: 'Edit' }))
    const form = within(section).getByRole('form', { name: 'Reward' })
    fireEvent.change(within(form).getByLabelText('Up to RM'), { target: { value: '3.30' } })
    fireEvent.click(within(form).getByRole('checkbox', { name: 'Active' }))
    fireEvent.click(within(form).getByRole('button', { name: 'Save' }))
    await settle()
    expect(h.save).toHaveBeenCalledWith(expect.objectContaining({
      id: 'r1', pointsCost: 50, isActive: false, slots: [{ slotNo: 1, label: 'Drink', capSen: 330, categoryIds: ['coffee', 'tea'] }],
    }))
  })

  it('a refused save shows the server\'s sentence and keeps the form', async () => {
    h.save.mockRejectedValue(new Error('The birthday dessert has one item.'))
    const section = await open()
    fireEvent.click(within(within(section).getAllByRole('row')[1]).getByRole('button', { name: 'Edit' }))
    const form = within(section).getByRole('form', { name: 'Reward' })
    fireEvent.click(within(form).getByRole('button', { name: 'Save' }))
    await settle()
    expect(within(form).getByRole('alert').textContent).toBe('The birthday dessert has one item.')
    expect(within(section).getByRole('form', { name: 'Reward' })).toBeTruthy()
  })

  it('a non-owner sees the list read-only', async () => {
    const section = await open(false)
    expect(within(section).getByText('Any drink')).toBeTruthy()
    expect(within(section).queryByRole('button', { name: 'Add reward' })).toBeNull()
    expect(within(section).queryByRole('button', { name: 'Edit' })).toBeNull()
    expect(within(section).queryByRole('button', { name: 'Save' })).toBeNull()
  })

  it('without the categories (no menu access) the list counts them instead', async () => {
    h.lookups.mockRejectedValue(new Error('Not allowed to edit the menu'))
    const section = await open(false)
    const rows = within(section).getAllByRole('row')
    expect(rows[2].textContent).toContain('2 categories')
    expect(within(section).queryByRole('alert')).toBeNull()
  })
})
