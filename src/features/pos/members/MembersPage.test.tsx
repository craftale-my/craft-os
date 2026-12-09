// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import type { MemberLedger, MemberPage } from './membersApi'

const h = vi.hoisted(() => ({
  owner: false,
  search: vi.fn(), ledger: vi.fn(), adjust: vi.fn(), del: vi.fn(), settings: vi.fn(), saveSettings: vi.fn(), failures: vi.fn(), resolve: vi.fn(),
  saveRewardSettings: vi.fn(), birthday: vi.fn(), rewards: vi.fn(), stats: vi.fn(),
}))
vi.mock('../../../shared/lib/permissions', () => ({ useCan: () => ({ can: () => true, isOwner: h.owner }) }))
vi.mock('./membersApi', () => ({
  PAGE_SIZE: 50,
  searchMembers: (q: string, p: number) => h.search(q, p),
  fetchLedger: (id: string) => h.ledger(id),
  adjustPoints: (id: string, n: number, r: string) => h.adjust(id, n, r),
  deleteMember: (id: string) => h.del(id),
  fetchMemberSettings: () => h.settings(),
  saveMemberSettings: (s: unknown) => h.saveSettings(s),
  fetchEarnFailures: () => h.failures(),
  resolveEarnFailure: (id: string) => h.resolve(id),
  saveRewardSettings: (s: unknown) => h.saveRewardSettings(s),
  setMemberBirthday: (id: string, d: number | null, m: number | null) => h.birthday(id, d, m),
  fetchRewards: () => h.rewards(),
  saveReward: vi.fn(),
  fetchReturningStats: () => h.stats(),
  importReturning: vi.fn(),
}))
vi.mock('../menu/menuEditorApi', () => ({ fetchLookups: async () => ({ categories: [], catalogs: [], groups: [], addOns: [] }) }))

import MembersPage, { SEARCH_DEBOUNCE_MS } from './MembersPage'

const PAGE: MemberPage = {
  total: 2,
  rows: [
    { id: 'm1', phone: '+60123456789', points: 120, joinedAt: '2026-11-20T02:00:00Z', lastVisitAt: '2026-11-22T10:00:00Z' },
    { id: 'm2', phone: '+601100000201', points: 0, joinedAt: '2026-11-21T02:00:00Z', lastVisitAt: null },
  ],
}
const LEDGER: MemberLedger = {
  member: { ...PAGE.rows[0], deletedAt: null, birthdayDay: 14, birthdayMonth: 3 },
  entries: [
    { id: 'e2', at: '2026-11-22T10:00:00Z', kind: 'refund', points: -5, billId: 'b1', billNo: '261122-004', branchName: 'Craft Cafe Cheras', reason: null, staffName: null },
    { id: 'e1', at: '2026-11-22T09:00:00Z', kind: 'earn', points: 125, billId: 'b1', billNo: '261122-004', branchName: 'Craft Cafe Cheras', reason: null, staffName: null },
  ],
}
const SETTINGS = { rate: 1, qrEnabled: true, smsDailyCap: 300, smsSentToday: 4, rewardsEnabled: false, welcomePoints: 30, returningPoints: 50, expiryMonths: 12 }

const settle = async () => {
  for (let i = 0; i < 4; i++) await act(async () => { await Promise.resolve(); await Promise.resolve() })
}
async function openPage() {
  render(<MembersPage />)
  await settle()
}
async function openMember(label = '+60 12-345 6789') {
  fireEvent.click(screen.getByRole('button', { name: label }))
  await settle()
  return screen.getByRole('dialog', { name: `Member ${label}` })
}

beforeEach(() => {
  h.owner = false
  h.search.mockReset().mockResolvedValue(PAGE)
  h.ledger.mockReset().mockResolvedValue(LEDGER)
  h.adjust.mockReset().mockResolvedValue(125)
  h.del.mockReset().mockResolvedValue(undefined)
  h.settings.mockReset().mockResolvedValue(SETTINGS)
  h.saveSettings.mockReset().mockImplementation(async (s: object) => ({ ...SETTINGS, ...s }))
  h.failures.mockReset().mockResolvedValue([])
  h.resolve.mockReset().mockResolvedValue(undefined)
  h.saveRewardSettings.mockReset().mockImplementation(async (s: object) => ({ ...SETTINGS, ...s }))
  h.birthday.mockReset().mockResolvedValue(undefined)
  h.rewards.mockReset().mockResolvedValue([])
  h.stats.mockReset().mockResolvedValue({ total: 0, joined: 0 })
})
afterEach(() => { cleanup(); vi.useRealTimers() })

describe('MembersPage', () => {
  it('loading, then the list: full number, joined, points, last visit', async () => {
    let resolve: (p: MemberPage) => void = () => {}
    h.search.mockReturnValue(new Promise<MemberPage>((r) => { resolve = r }))
    h.rewards.mockReturnValue(new Promise(() => {}))        // the rewards list below loads too
    render(<MembersPage />)
    expect(screen.getAllByText('Loading…')).toHaveLength(1)     // the rewards list waits for the settings
    await settle()
    expect(screen.getAllByText('Loading…')).toHaveLength(2)
    await act(async () => { resolve(PAGE) })
    await settle()
    expect(h.search).toHaveBeenCalledWith('', 0)
    const rows = screen.getAllByRole('row')
    expect(within(rows[1]).getByText('+60 12-345 6789')).toBeTruthy()
    expect(rows[1].textContent).toContain('20 Nov 2026')
    expect(rows[1].textContent).toContain('120')
    expect(rows[1].textContent).toContain('22 Nov 2026')
    expect(rows[2].textContent).toContain('—')
    expect(screen.getByText('1–2 of 2')).toBeTruthy()
  })

  it('empty: no members yet; a search with no hit says so', async () => {
    h.search.mockResolvedValue({ total: 0, rows: [] })
    await openPage()
    expect(screen.getByText('No members yet.')).toBeTruthy()
    vi.useFakeTimers()
    fireEvent.change(screen.getByLabelText('Search by phone number'), { target: { value: '99' } })
    await act(async () => { vi.advanceTimersByTime(SEARCH_DEBOUNCE_MS) })
    vi.useRealTimers()
    await settle()
    expect(screen.getByText('No member has a number like that.')).toBeTruthy()
  })

  it('the search waits for typing to stop and sends digits only', async () => {
    await openPage()
    vi.useFakeTimers()
    const box = screen.getByLabelText('Search by phone number')
    fireEvent.change(box, { target: { value: '01' } })
    fireEvent.change(box, { target: { value: '012-34' } })
    await act(async () => { vi.advanceTimersByTime(SEARCH_DEBOUNCE_MS - 1) })
    expect(h.search).toHaveBeenCalledTimes(1)
    await act(async () => { vi.advanceTimersByTime(1) })
    expect(h.search).toHaveBeenLastCalledWith('01234', 0)
    expect(h.search).toHaveBeenCalledTimes(2)
  })

  it('pages 50 at a time', async () => {
    h.search.mockResolvedValue({ total: 120, rows: PAGE.rows })
    await openPage()
    expect((screen.getByRole('button', { name: 'Previous' }) as HTMLButtonElement).disabled).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: 'Next' }))
    await settle()
    expect(h.search).toHaveBeenLastCalledWith('', 1)
  })

  it('a load error offers Retry', async () => {
    h.search.mockRejectedValueOnce(new Error('You cannot see members.'))
    await openPage()
    expect(screen.getByRole('alert').textContent).toContain('You cannot see members.')
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    await settle()
    expect(screen.getByText('+60 12-345 6789')).toBeTruthy()
  })

  it('a row opens the ledger: date, outlet, kind, points, bill no., staff', async () => {
    await openPage()
    const panel = await openMember()
    expect(h.ledger).toHaveBeenCalledWith('m1')
    const table = within(panel).getByRole('table', { name: 'Ledger' })
    const rows = within(table).getAllByRole('row')
    expect(rows[1].textContent).toContain('22 Nov 2026, 18:00')
    expect(rows[1].textContent).toContain('Craft Cafe Cheras')
    expect(rows[1].textContent).toContain('Refund')
    expect(rows[1].textContent).toContain('−5')
    expect(rows[2].textContent).toContain('Earned')
    expect(rows[2].textContent).toContain('+125')
    expect(rows[2].textContent).toContain('261122-004')
  })

  it('a manager sees no owner controls', async () => {
    h.failures.mockResolvedValue([{ id: 'f', billId: 'b', billNo: '261122-009', branchName: 'Cheras', error: 'boom', at: '2026-11-22T10:00:00Z' }])
    await openPage()
    const panel = await openMember()
    expect(within(panel).queryByRole('button', { name: 'Adjust points' })).toBeNull()
    expect(within(panel).queryByRole('button', { name: 'Delete member' })).toBeNull()
    expect(screen.queryByText('Earn problems')).toBeNull()
    expect(screen.queryByText('Points per RM 1')).toBeNull()
    expect(h.failures).not.toHaveBeenCalled()
    expect(h.settings).toHaveBeenCalledTimes(1)     // read (back office may) only to know whether Craft Rewards is installed
  })

  it('the owner: adjust is checked first, then confirmed, then sent', async () => {
    h.owner = true
    await openPage()
    const panel = await openMember()
    const amount = within(panel).getByLabelText('Points (+ or −)')
    const reason = within(panel).getByLabelText('Reason')
    const go = within(panel).getByRole('button', { name: 'Adjust points' })
    fireEvent.click(go)
    expect(within(panel).getByRole('alert').textContent).toBe('Enter a whole number of points, like 20 or -20.')
    fireEvent.change(amount, { target: { value: '0' } })
    fireEvent.click(go)
    expect(within(panel).getByRole('alert').textContent).toBe('Enter a number of points between -100000 and 100000, not 0.')
    fireEvent.change(amount, { target: { value: '5' } })
    fireEvent.click(go)
    expect(within(panel).getByRole('alert').textContent).toBe('A reason is required.')
    expect(h.adjust).not.toHaveBeenCalled()
    fireEvent.change(reason, { target: { value: 'Missed at the counter' } })
    fireEvent.click(go)
    const dialog = screen.getByRole('dialog', { name: 'Adjust points' })
    expect(dialog.textContent).toContain('+5 points for +60 12-345 6789. Reason: Missed at the counter')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Adjust points' }))
    await settle()
    expect(h.adjust).toHaveBeenCalledWith('m1', 5, 'Missed at the counter')
    expect(h.ledger).toHaveBeenCalledTimes(2)
  })

  it('the owner: a refused adjust shows the server\'s words', async () => {
    h.owner = true
    h.adjust.mockRejectedValue(new Error('Points cannot go below zero.'))
    await openPage()
    const panel = await openMember()
    fireEvent.change(within(panel).getByLabelText('Points (+ or −)'), { target: { value: '-500' } })
    fireEvent.change(within(panel).getByLabelText('Reason'), { target: { value: 'x' } })
    fireEvent.click(within(panel).getByRole('button', { name: 'Adjust points' }))
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Adjust points' })).getByRole('button', { name: 'Adjust points' }))
    await settle()
    expect(within(panel).getByRole('alert').textContent).toBe('Points cannot go below zero.')
  })

  it('the owner: delete asks with the agreed words, then closes the panel and reloads', async () => {
    h.owner = true
    await openPage()
    const panel = await openMember()
    fireEvent.click(within(panel).getByRole('button', { name: 'Delete member' }))
    const dialog = screen.getByRole('dialog', { name: 'Delete this member? Their number is removed; past bills keep their totals.' })
    expect(dialog.textContent).toContain('Delete this member? Their number is removed; past bills keep their totals.')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete member' }))
    await settle()
    expect(h.del).toHaveBeenCalledWith('m1')
    expect(screen.queryByRole('dialog', { name: 'Member +60 12-345 6789' })).toBeNull()
    expect(h.search).toHaveBeenCalledTimes(2)
  })

  it('the owner: earn problems at the bottom when there are any, with the hint', async () => {
    h.owner = true
    h.failures.mockResolvedValue([{ id: 'f', billId: 'b', billNo: '261122-009', branchName: 'Cheras', error: 'boom', at: '2026-11-22T10:00:00Z' }])
    await openPage()
    const section = screen.getByRole('region', { name: 'Earn problems' })
    expect(section.textContent).toContain('Use Adjust points to credit these by hand.')
    expect(section.textContent).toContain('261122-009')
    expect(section.textContent).toContain('Cheras')
    expect(section.textContent).toContain('boom')
  })

  it('the owner: Mark done asks first, then the row leaves the list', async () => {
    h.owner = true
    const rows = [
      { id: 'f1', billId: 'b', billNo: '261122-009', branchName: 'Cheras', error: 'boom', at: '2026-11-22T10:00:00Z' },
      { id: 'f2', billId: 'c', billNo: '261122-010', branchName: 'Cheras', error: 'bang', at: '2026-11-22T11:00:00Z' },
    ]
    h.failures.mockResolvedValueOnce(rows).mockResolvedValue([rows[1]])
    await openPage()
    const section = screen.getByRole('region', { name: 'Earn problems' })
    fireEvent.click(within(section).getAllByRole('button', { name: 'Mark done' })[0])
    const dialog = screen.getByRole('dialog', { name: 'Mark this as handled?' })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    expect(h.resolve).not.toHaveBeenCalled()
    fireEvent.click(within(section).getAllByRole('button', { name: 'Mark done' })[0])
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Mark this as handled?' })).getByRole('button', { name: 'Mark done' }))
    await settle()
    expect(h.resolve).toHaveBeenCalledWith('f1')
    const after = screen.getByRole('region', { name: 'Earn problems' })
    expect(after.textContent).not.toContain('261122-009')
    expect(after.textContent).toContain('261122-010')
  })

  it('the owner: a refused Mark done shows why and keeps the row', async () => {
    h.owner = true
    h.failures.mockResolvedValue([{ id: 'f1', billId: 'b', billNo: '261122-009', branchName: 'Cheras', error: 'boom', at: '2026-11-22T10:00:00Z' }])
    h.resolve.mockRejectedValue(new Error('Only the owner can do this.'))
    await openPage()
    const section = screen.getByRole('region', { name: 'Earn problems' })
    fireEvent.click(within(section).getByRole('button', { name: 'Mark done' }))
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Mark this as handled?' })).getByRole('button', { name: 'Mark done' }))
    await settle()
    expect(within(section).getByRole('alert').textContent).toBe('Only the owner can do this.')
    expect(section.textContent).toContain('261122-009')
  })

  it('a page that comes back empty steps back one page; the pager stays while there are members', async () => {
    h.search.mockImplementation(async (_q: string, p: number) => (p === 0 ? { total: 51, rows: PAGE.rows } : { total: 50, rows: [] }))
    await openPage()
    fireEvent.click(screen.getByRole('button', { name: 'Next' }))
    await settle()
    expect(h.search).toHaveBeenCalledWith('', 1)
    expect(h.search).toHaveBeenLastCalledWith('', 0)
    expect(screen.getByRole('button', { name: 'Next' })).toBeTruthy()
    expect(screen.queryByText('No members yet.')).toBeNull()
  })

  it('a slower answer for an older search never replaces the newer one', async () => {
    await openPage()
    const answers: Record<string, (p: MemberPage) => void> = {}
    h.search.mockImplementation((q: string) => new Promise<MemberPage>((r) => { answers[q] = r }))
    vi.useFakeTimers()
    const box = screen.getByLabelText('Search by phone number')
    fireEvent.change(box, { target: { value: '0123' } })
    await act(async () => { vi.advanceTimersByTime(SEARCH_DEBOUNCE_MS) })
    fireEvent.change(box, { target: { value: '0198' } })
    await act(async () => { vi.advanceTimersByTime(SEARCH_DEBOUNCE_MS) })
    vi.useRealTimers()
    await act(async () => { answers['0198']({ total: 1, rows: [{ ...PAGE.rows[1], id: 'new', phone: '+60198000000' }] }) })
    await act(async () => { answers['0123']({ total: 1, rows: [PAGE.rows[0]] }) })
    await settle()
    expect(screen.getByText('+60 19-800 0000')).toBeTruthy()
    expect(screen.queryByText('+60 12-345 6789')).toBeNull()
  })

  it('a tap on the confirm\'s backdrop cancels the confirm and leaves the member panel open', async () => {
    h.owner = true
    await openPage()
    await openMember()
    fireEvent.click(screen.getByRole('button', { name: 'Delete member' }))
    const confirm = screen.getByRole('dialog', { name: 'Delete this member? Their number is removed; past bills keep their totals.' })
    fireEvent.click(confirm.parentElement as HTMLElement)
    expect(screen.queryByRole('dialog', { name: /Delete this member/ })).toBeNull()
    expect(screen.getByRole('dialog', { name: 'Member +60 12-345 6789' })).toBeTruthy()
  })

  it('the member panel is not inside the spaced list (its margin pushed the fixed panel down)', async () => {
    await openPage()
    const panel = await openMember()
    let el: HTMLElement | null = panel
    while (el) { expect(el.className ?? '').not.toContain('space-y'); el = el.parentElement }
  })

  it('the owner: the reason stops at 200 characters', async () => {
    h.owner = true
    await openPage()
    const panel = await openMember()
    const reason = within(panel).getByLabelText('Reason') as HTMLInputElement
    expect(reason.maxLength).toBe(200)
    fireEvent.change(within(panel).getByLabelText('Points (+ or −)'), { target: { value: '5' } })
    fireEvent.change(reason, { target: { value: 'x'.repeat(201) } })
    fireEvent.click(within(panel).getByRole('button', { name: 'Adjust points' }))
    expect(within(panel).getByRole('alert').textContent).toBe('Keep the reason to 200 characters.')
    expect(screen.queryByRole('dialog', { name: 'Adjust points' })).toBeNull()
  })

  it('the owner: no earn problems section when the list is empty', async () => {
    h.owner = true
    await openPage()
    expect(screen.queryByRole('region', { name: 'Earn problems' })).toBeNull()
  })

  it('the owner: settings load, are checked, and save with member_settings_set', async () => {
    h.owner = true
    await openPage()
    const section = screen.getByRole('region', { name: 'Member settings' })
    const rate = within(section).getByLabelText('Points per RM 1') as HTMLInputElement
    expect(rate.value).toBe('1')
    expect((within(section).getByRole('switch', { name: 'Members on QR page' }) as HTMLInputElement).checked).toBe(true)
    expect((within(section).getByLabelText('Sign-in codes per day') as HTMLInputElement).value).toBe('300')
    fireEvent.change(rate, { target: { value: '101' } })
    fireEvent.click(within(section).getByRole('button', { name: 'Save' }))
    expect(within(section).getByRole('alert').textContent).toBe('Points per RM 1 must be a number from 0 to 100.')
    expect(h.saveSettings).not.toHaveBeenCalled()
    fireEvent.change(rate, { target: { value: '2' } })
    fireEvent.click(within(section).getByRole('switch', { name: 'Members on QR page' }))
    fireEvent.click(within(section).getByRole('button', { name: 'Save' }))
    await settle()
    expect(h.saveSettings).toHaveBeenCalledWith({ rate: 2, qrEnabled: false, smsDailyCap: 300 })
    expect(h.saveRewardSettings).not.toHaveBeenCalled()
    expect(within(section).getByRole('status').textContent).toBe('Saved')
  })

  it('the owner: the reward settings load, are checked, and save with member_reward_settings_set', async () => {
    h.owner = true
    await openPage()
    const section = screen.getByRole('region', { name: 'Member settings' })
    const sw = within(section).getByRole('switch', { name: 'Rewards' }) as HTMLInputElement
    expect(sw.checked).toBe(false)
    expect((within(section).getByLabelText('Welcome points') as HTMLInputElement).value).toBe('30')
    expect((within(section).getByLabelText('Returning member points') as HTMLInputElement).value).toBe('50')
    const months = within(section).getByLabelText('Points expire after (months)') as HTMLInputElement
    expect(months.value).toBe('12')
    expect(within(section).getByText('0 = never')).toBeTruthy()
    fireEvent.change(months, { target: { value: '121' } })
    fireEvent.click(within(section).getByRole('button', { name: 'Save' }))
    expect(within(section).getByRole('alert').textContent).toBe('Points expire after 0 to 120 months.')
    expect(h.saveRewardSettings).not.toHaveBeenCalled()
    fireEvent.change(months, { target: { value: '0' } })
    fireEvent.click(sw)
    fireEvent.change(within(section).getByLabelText('Welcome points'), { target: { value: '40' } })
    fireEvent.click(within(section).getByRole('button', { name: 'Save' }))
    let dialog = screen.getByRole('dialog', { name: 'Switch Rewards on?' })
    expect(dialog.textContent).toContain('Members will see rewards on the QR page, and members already signed in get their welcome points the next time they open their points. Points given cannot be taken back in bulk.')
    expect(dialog.textContent).not.toContain('Points expire')      // expiry 0 = never
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    await settle()
    expect(h.saveRewardSettings).not.toHaveBeenCalled()
    expect((within(section).getByRole('switch', { name: 'Rewards' }) as HTMLInputElement).checked).toBe(true)
    expect((within(section).getByLabelText('Welcome points') as HTMLInputElement).value).toBe('40')
    fireEvent.click(within(section).getByRole('button', { name: 'Save' }))
    dialog = screen.getByRole('dialog', { name: 'Switch Rewards on?' })
    expect(screen.queryByRole('dialog', { name: 'Start points expiry?' })).toBeNull()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Switch on' }))
    await settle()
    expect(h.saveRewardSettings).toHaveBeenCalledWith({ rewardsEnabled: true, welcomePoints: 40, returningPoints: 50, expiryMonths: 0 })
    expect(h.saveSettings).not.toHaveBeenCalled()
    expect(within(section).getByRole('status').textContent).toBe('Saved')
    expect((within(section).getByRole('switch', { name: 'Rewards' }) as HTMLInputElement).checked).toBe(true)
  })

  it('the owner: expiry from never to a number of months while Rewards is on asks first', async () => {
    h.owner = true
    h.settings.mockResolvedValue({ ...SETTINGS, rewardsEnabled: true, expiryMonths: 0 })
    await openPage()
    const section = screen.getByRole('region', { name: 'Member settings' })
    fireEvent.change(within(section).getByLabelText('Points expire after (months)'), { target: { value: '6' } })
    fireEvent.click(within(section).getByRole('button', { name: 'Save' }))
    let dialog = screen.getByRole('dialog', { name: 'Start points expiry?' })
    expect(dialog.textContent).toBe('Start points expiry?Members who have not received points for more than 6 months lose their points at 4:00 am.CancelStart expiry')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    expect(h.saveRewardSettings).not.toHaveBeenCalled()
    expect((within(section).getByLabelText('Points expire after (months)') as HTMLInputElement).value).toBe('6')
    fireEvent.click(within(section).getByRole('button', { name: 'Save' }))
    dialog = screen.getByRole('dialog', { name: 'Start points expiry?' })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Start expiry' }))
    await settle()
    expect(h.saveRewardSettings).toHaveBeenCalledWith({ rewardsEnabled: true, welcomePoints: 30, returningPoints: 50, expiryMonths: 6 })
    expect(within(section).getByRole('status').textContent).toBe('Saved')
  })

  it('the owner: switching Rewards on with expiry set says when points expire', async () => {
    h.owner = true
    await openPage()
    const section = screen.getByRole('region', { name: 'Member settings' })
    fireEvent.click(within(section).getByRole('switch', { name: 'Rewards' }))
    fireEvent.click(within(section).getByRole('button', { name: 'Save' }))
    const dialog = screen.getByRole('dialog', { name: 'Switch Rewards on?' })
    expect(dialog.textContent).toContain('Points given cannot be taken back in bulk. Points expire after 12 months without new points.')
  })

  it('the owner: the figure under the settings counts every code sent today', async () => {
    h.owner = true
    await openPage()
    expect(screen.getByRole('region', { name: 'Member settings' }).textContent).toContain('Codes sent today: 4')
    expect(screen.queryByText(/Sign-in codes sent today/)).toBeNull()
  })

  it('the owner: other reward setting changes save without a dialog', async () => {
    h.owner = true
    h.settings.mockResolvedValue({ ...SETTINGS, rewardsEnabled: true })
    await openPage()
    const section = screen.getByRole('region', { name: 'Member settings' })
    fireEvent.change(within(section).getByLabelText('Returning member points'), { target: { value: '80' } })
    fireEvent.click(within(section).getByRole('switch', { name: 'Rewards' }))
    fireEvent.click(within(section).getByRole('button', { name: 'Save' }))
    await settle()
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(h.saveRewardSettings).toHaveBeenCalledWith({ rewardsEnabled: false, welcomePoints: 30, returningPoints: 80, expiryMonths: 12 })
  })

  it('the rewards list shows for everyone; returning members for the owner only', async () => {
    await openPage()
    expect(screen.getByRole('region', { name: 'Rewards' })).toBeTruthy()
    expect(screen.queryByRole('region', { name: 'Returning members' })).toBeNull()
    expect(h.stats).not.toHaveBeenCalled()
    cleanup()
    h.owner = true
    await openPage()
    expect(screen.getByRole('region', { name: 'Returning members' })).toBeTruthy()
  })

  it('the member panel: the new ledger kinds and the birthday, with Change for the owner only', async () => {
    h.ledger.mockResolvedValue({ ...LEDGER, entries: [
      { id: 'e4', at: '2026-12-09T10:00:00Z', kind: 'redeem', points: -150, billId: 'b2', billNo: '261209-001', branchName: 'Craft Cafe Cheras', reason: 'Any drink', staffName: 'Ana' },
      { id: 'e3', at: '2026-12-09T09:00:00Z', kind: 'bonus', points: 30, billId: null, billNo: null, branchName: null, reason: 'welcome', staffName: null },
    ] })
    await openPage()
    let panel = await openMember()
    const rows = within(within(panel).getByRole('table', { name: 'Ledger' })).getAllByRole('row')
    expect(rows[1].textContent).toContain('Reward')
    expect(rows[1].textContent).toContain('261209-001 · Any drink')
    expect(rows[2].textContent).toContain('Bonus')
    expect(rows[2].textContent).toContain('Welcome')
    expect(rows[2].textContent).not.toContain('welcome')
    expect(panel.textContent).toContain('Birthday 14 March')
    expect(within(panel).queryByRole('button', { name: 'Change' })).toBeNull()
    cleanup()
    h.owner = true
    await openPage()
    panel = await openMember()
    expect(within(panel).getByRole('button', { name: 'Change' })).toBeTruthy()
  })

  it('the owner changes a birthday: a real date is checked, then sent, then the ledger reloads', async () => {
    h.owner = true
    await openPage()
    const panel = await openMember()
    fireEvent.click(within(panel).getByRole('button', { name: 'Change' }))
    const day = within(panel).getByLabelText('Day') as HTMLSelectElement
    const month = within(panel).getByLabelText('Month') as HTMLSelectElement
    expect(day.value).toBe('14')
    expect(month.value).toBe('3')
    fireEvent.change(day, { target: { value: '31' } })
    fireEvent.change(month, { target: { value: '4' } })
    fireEvent.click(within(panel).getByRole('button', { name: 'Save birthday' }))
    const group = within(panel).getByRole('group', { name: 'Birthday' })
    expect(within(group).getByRole('alert').textContent).toBe('That birthday is not a real date.')
    expect(within(within(panel).getByRole('form', { name: 'Adjust points' })).queryByRole('alert')).toBeNull()
    expect(panel.querySelectorAll('[role="alert"]')).toHaveLength(1)
    expect(h.birthday).not.toHaveBeenCalled()
    fireEvent.change(day, { target: { value: '30' } })
    fireEvent.click(within(panel).getByRole('button', { name: 'Save birthday' }))
    await settle()
    expect(h.birthday).toHaveBeenCalledWith('m1', 30, 4)
    expect(within(panel).queryByRole('alert')).toBeNull()
    expect(h.ledger).toHaveBeenCalledTimes(2)
    expect(within(panel).queryByLabelText('Day')).toBeNull()
  })

  it('a refused birthday save shows the server\'s words next to the selects', async () => {
    h.owner = true
    h.birthday.mockRejectedValue(new Error('Only the owner can do this.'))
    await openPage()
    const panel = await openMember()
    fireEvent.click(within(panel).getByRole('button', { name: 'Change' }))
    fireEvent.click(within(panel).getByRole('button', { name: 'Save birthday' }))
    await settle()
    expect(within(within(panel).getByRole('group', { name: 'Birthday' })).getByRole('alert').textContent).toBe('Only the owner can do this.')
  })

  it('Craft Rewards installed: the rewards list, returning members and the birthday show', async () => {
    h.owner = true
    await openPage()
    expect(h.settings).toHaveBeenCalledTimes(1)                    // read once, by the page
    expect(screen.getByRole('region', { name: 'Rewards' })).toBeTruthy()
    expect(screen.getByRole('region', { name: 'Returning members' })).toBeTruthy()
    expect(within(screen.getByRole('region', { name: 'Member settings' })).getByRole('switch', { name: 'Rewards' })).toBeTruthy()
    const panel = await openMember()
    expect(panel.textContent).toContain('Birthday 14 March')
  })

  it('Craft Rewards not installed: the page looks as before (no rewards, returning members, reward settings or birthday)', async () => {
    const { rewardsEnabled: _r, welcomePoints: _w, returningPoints: _p, expiryMonths: _e, ...before } = SETTINGS
    h.settings.mockResolvedValue(before)
    const { birthdayDay: _d, birthdayMonth: _m, ...member } = LEDGER.member
    h.ledger.mockResolvedValue({ ...LEDGER, member })
    for (const owner of [false, true]) {
      h.owner = owner
      await openPage()
      expect(screen.queryByRole('region', { name: 'Rewards' })).toBeNull()
      expect(screen.queryByRole('region', { name: 'Returning members' })).toBeNull()
      expect(screen.queryByRole('switch', { name: 'Rewards' })).toBeNull()
      expect(h.rewards).not.toHaveBeenCalled()
      expect(h.stats).not.toHaveBeenCalled()
      const panel = await openMember()
      expect(panel.textContent).not.toContain('Birthday')
      expect(within(panel).queryByRole('button', { name: 'Change' })).toBeNull()
      cleanup()
    }
  })

  it('while the settings are not known, or could not be read, the rewards parts stay hidden', async () => {
    h.settings.mockReturnValue(new Promise(() => {}))
    await openPage()
    expect(screen.queryByRole('region', { name: 'Rewards' })).toBeNull()
    expect((await openMember()).textContent).not.toContain('Birthday')
    cleanup()
    h.owner = true
    h.settings.mockRejectedValue(new Error('boom'))
    await openPage()
    expect(screen.queryByRole('region', { name: 'Rewards' })).toBeNull()
    expect(screen.queryByRole('region', { name: 'Returning members' })).toBeNull()
    expect(within(screen.getByRole('region', { name: 'Member settings' })).getByRole('alert').textContent).toBe('Could not load the settings: boom')
  })

  it('a member without a birthday says so', async () => {
    h.ledger.mockResolvedValue({ ...LEDGER, member: { ...LEDGER.member, birthdayDay: null, birthdayMonth: null } })
    await openPage()
    const panel = await openMember()
    expect(panel.textContent).toContain('Birthday not set')
  })
})
