// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import MemberSheet, { FOCUSABLE, entryText } from './MemberSheet'
import type { Member } from './useMember'
import type { MemberApi, MemberMe, MemberReward, MemberRewards, RedeemReason, RedeemStart, RequestReason, VerifyReason } from './memberApi'

afterEach(() => { cleanup(); vi.useRealTimers() })

const outMember = (over: Partial<Member> = {}): Member => ({
  status: 'out', me: null, token: null, rate: 1, welcomePoints: 0, rewardsEnabled: false,
  refresh: vi.fn(async () => {}), signIn: vi.fn(async () => null), signOut: vi.fn(async () => {}), forget: vi.fn(), ...over,
})
const inMember = (over: Partial<Member> = {}): Member => outMember({
  status: 'in', token: 'tok',
  me: { phoneMasked: '+60 ••• ••6789', points: 120, rate: 1, rewardsEnabled: false, expiryMonths: 12, entries: [
    { at: '2026-11-22T06:00:00Z', branchName: 'Craft Cafe Cheras', points: 42, kind: 'earn', reason: null },
    { at: '2026-11-21T06:00:00Z', branchName: null, points: -5, kind: 'refund', reason: null },
  ] }, ...over,
})
type Api = Pick<MemberApi, 'requestCode' | 'verifyCode' | 'memberRewards' | 'redeemStart' | 'redeemCancel' | 'setBirthday'>
const api = (over: Partial<Api> = {}): Api => ({
  requestCode: vi.fn(async () => ({ ok: true as const })),
  verifyCode: vi.fn(async () => ({ ok: true as const, token: 'tok' })),
  memberRewards: vi.fn(async () => null),
  redeemStart: vi.fn(async () => null),
  redeemCancel: vi.fn(async () => {}),
  setBirthday: vi.fn(async () => ({ ok: true as const })),
  ...over,
})

const typeNumber = (v: string) => fireEvent.change(screen.getByLabelText('Phone number'), { target: { value: v } })
async function toCodeStep(a: Api, member = outMember()) {
  render(<MemberSheet member={member} api={a} tableToken="TABLETOK" onClose={() => {}} />)
  typeNumber('12-345 6789')
  fireEvent.click(screen.getByRole('button', { name: 'Send code' }))
  await screen.findByRole('heading', { name: 'Enter the code we sent to your WhatsApp' })
}

describe('MemberSheet — the code step copy', () => {
  it('the number under the heading, and what to do when nothing arrives', async () => {
    await toCodeStep(api())
    expect(screen.getByText('+60 12-345 6789')).toBeTruthy()
    expect(screen.getByText('Nothing in WhatsApp? Check the number, or ask our staff to add it for you.')).toBeTruthy()
  })
})

describe('MemberSheet — the number', () => {
  it('fixed +60, numeric keypad, tel-national, the small print', () => {
    render(<MemberSheet member={outMember()} api={api()} tableToken="TABLETOK" onClose={() => {}} />)
    expect(screen.getByRole('heading', { name: 'Collect points with your phone number' })).toBeTruthy()
    expect(screen.getByText('+60')).toBeTruthy()
    const input = screen.getByLabelText('Phone number')
    expect(input.getAttribute('inputmode')).toBe('numeric')
    expect(input.getAttribute('autocomplete')).toBe('tel-national')
    expect(screen.getByText('We send a 6-digit code to your WhatsApp. We only use your number for your points.')).toBeTruthy()
  })
  it('How we use your number opens the notice inside the sheet', () => {
    render(<MemberSheet member={outMember()} api={api()} tableToken="TABLETOK" onClose={() => {}} />)
    expect(screen.queryByRole('note')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'How we use your number' }))
    const note = screen.getByRole('note')
    expect(note.textContent).toContain('We keep your phone number, your points and the visits they came from, the type of device you sign in on, and — for two days — the network address used to ask for a code. We use them only to run your points. The code is sent through WhatsApp.')
    expect(note.textContent).toContain('To delete your details, ask our staff.')
    expect(note.textContent).not.toMatch(/@|email/i)
  })
  it('a number that is not a Malaysian mobile is refused without a call', () => {
    const a = api()
    render(<MemberSheet member={outMember()} api={a} tableToken="TABLETOK" onClose={() => {}} />)
    typeNumber('3-1234 5678')
    fireEvent.click(screen.getByRole('button', { name: 'Send code' }))
    expect(screen.getByRole('alert').textContent).toBe('Enter a Malaysian mobile number, like 012-345 6789.')
    expect(a.requestCode).not.toHaveBeenCalled()
  })
  const requestCases: [RequestReason, string][] = [
    ['invalid_phone', 'Enter a Malaysian mobile number, like 012-345 6789.'],
    ['rate', 'Too many tries. Please ask our staff to add your number.'],
    ['busy', 'Sign-in is busy right now. Please ask our staff to add your number.'],
    ['unavailable', 'Sign-in is not available yet.'],
    ['network', 'No connection. Try again.'],
  ]
  it.each(requestCases)('request refused (%s) shows its copy', async (reason, text) => {
    render(<MemberSheet member={outMember()} api={api({ requestCode: vi.fn(async () => ({ ok: false as const, reason })) })} tableToken="TABLETOK" onClose={() => {}} />)
    typeNumber('012-345 6789')
    fireEvent.click(screen.getByRole('button', { name: 'Send code' }))
    expect((await screen.findByRole('alert')).textContent).toBe(text)
  })
  it('sends the number in E.164', async () => {
    const a = api()
    await toCodeStep(a)
    expect(a.requestCode).toHaveBeenCalledWith('+60123456789', 'TABLETOK')
  })
})

describe('MemberSheet — the code', () => {
  it('one input drawn as six boxes, one-time-code, submits itself at six digits', async () => {
    const a = api()
    const member = outMember()
    await toCodeStep(a, member)
    const input = screen.getByLabelText('6-digit code')
    expect(document.querySelectorAll('input').length).toBe(1)
    expect(screen.getAllByTestId('code-box').length).toBe(6)
    expect(input.getAttribute('autocomplete')).toBe('one-time-code')
    expect(input.getAttribute('inputmode')).toBe('numeric')
    expect(input.getAttribute('maxlength')).toBeNull()               // a paste arrives whole, then the digits are taken
    fireEvent.change(input, { target: { value: '12345' } })
    expect(a.verifyCode).not.toHaveBeenCalled()
    fireEvent.change(input, { target: { value: '123 456' } })      // a paste with a space
    await waitFor(() => expect(a.verifyCode).toHaveBeenCalledWith('+60123456789', '123456'))
    await waitFor(() => expect(member.signIn).toHaveBeenCalledWith('tok'))
    await screen.findByRole('heading', { name: "You're in!" })
  })
  it.each([
    ['a pasted WhatsApp message', '654321 is your verification code. For your security, do not share this code.'],
    ['spaces and dashes', ' 65-43 21 '],
    ['full-width digits', '６５４３２１'],
    ['more than six digits', '6543219999'],
  ])('%s: the first six digits are the code', async (_name, pasted) => {
    const a = api()
    await toCodeStep(a)
    fireEvent.change(screen.getByLabelText('6-digit code'), { target: { value: pasted } })
    await waitFor(() => expect(a.verifyCode).toHaveBeenCalledWith('+60123456789', '654321'))
  })
  it('after any verify error the code input has focus', async () => {
    for (const reason of ['wrong', 'expired', 'locked', 'network'] as VerifyReason[]) {
      cleanup()
      await toCodeStep(api({ verifyCode: vi.fn(async () => ({ ok: false as const, reason })) }))
      const input = screen.getByLabelText('6-digit code')
      ;(screen.getByRole('button', { name: 'Change number' }) as HTMLButtonElement).focus()
      fireEvent.change(input, { target: { value: '000000' } })
      await screen.findByRole('alert')
      await waitFor(() => expect(document.activeElement).toBe(input))
    }
  })
  const verifyCases: [VerifyReason, string][] = [
    ['wrong', 'That code is not right. Try again.'],
    ['expired', 'That code has expired. Send a new one.'],
    ['locked', 'Too many wrong tries. Send a new code — if that does not work, try again in an hour or ask our staff.'],
    ['unavailable', 'Sign-in is not available yet.'],
    ['network', 'No connection. Try again.'],
  ]
  it.each(verifyCases)('verify refused (%s) shows its copy', async (reason, text) => {
    await toCodeStep(api({ verifyCode: vi.fn(async () => ({ ok: false as const, reason })) }))
    fireEvent.change(screen.getByLabelText('6-digit code'), { target: { value: '000000' } })
    expect((await screen.findByRole('alert')).textContent).toBe(text)
  })
  it('Send again waits 60 s, then asks for a new code', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const a = api()
    await toCodeStep(a)
    await act(async () => {})                                       // the countdown's interval starts in an effect
    const again = () => screen.getByRole('button', { name: /Send again/ }) as HTMLButtonElement
    expect(again().disabled).toBe(true)
    expect(again().textContent).toBe('Send again in 60 s')
    await act(async () => { vi.advanceTimersByTime(30_000) })
    expect(again().textContent).toBe('Send again in 30 s')
    await act(async () => { vi.advanceTimersByTime(30_000) })
    expect(again().disabled).toBe(false)
    expect(again().textContent).toBe('Send again')
    fireEvent.click(again())
    await waitFor(() => expect(a.requestCode).toHaveBeenCalledTimes(2))
    await waitFor(() => expect(again().disabled).toBe(true))
  })
  it('Change number goes back to the number, kept', async () => {
    await toCodeStep(api())
    fireEvent.click(screen.getByRole('button', { name: 'Change number' }))
    expect((screen.getByLabelText('Phone number') as HTMLInputElement).value).toBe('12-345 6789')
  })
})

describe('MemberSheet — signed in', () => {
  it('masked number, balance, last entries, how points work, sign out', () => {
    const member = inMember({ rate: 1 })
    const onClose = vi.fn()
    render(<MemberSheet member={member} api={api()} tableToken="TABLETOK" onClose={onClose} />)
    expect(screen.getByText('+60 ••• ••6789')).toBeTruthy()
    expect(screen.getByText('120 points')).toBeTruthy()
    expect(screen.getByText('22 Nov · Craft Cafe Cheras · +42')).toBeTruthy()
    expect(screen.getByText('21 Nov · −5')).toBeTruthy()
    expect(screen.getByText('How points work: 1 point for every RM 1 you pay.')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Sign out' }))
    expect(member.signOut).toHaveBeenCalled()
    expect(onClose).toHaveBeenCalled()
  })
  it('the rate comes from the server', () => {
    render(<MemberSheet member={inMember({ rate: 2 })} api={api()} tableToken="TABLETOK" onClose={() => {}} />)
    expect(screen.getByText('How points work: 2 points for every RM 1 you pay.')).toBeTruthy()
  })
  it('shows at most five entries', () => {
    const e = { at: '2026-11-22T06:00:00Z', branchName: 'X', points: 1, kind: 'earn', reason: null }
    render(<MemberSheet member={inMember({ me: { phoneMasked: 'm', points: 7, rate: 1, rewardsEnabled: false, expiryMonths: 12, entries: Array(7).fill(e) } })} api={api()} tableToken="TABLETOK" onClose={() => {}} />)
    expect(screen.getByRole('list', { name: 'Last entries' }).children.length).toBe(5)
  })
  it('entry dates are Malaysia days', () => {
    expect(entryText({ at: '2026-11-21T17:30:00Z', branchName: 'Craft Cafe Cheras', points: 3, kind: 'earn', reason: null })).toBe('22 Nov · Craft Cafe Cheras · +3')
  })
})

describe('MemberSheet — success copy', () => {
  it("You're in!, the balance only, and when points are added — no claim about whose number the bill goes to", async () => {
    const member = outMember({ signIn: vi.fn(async () => null) })
    const { rerender } = render(<MemberSheet member={member} api={api()} tableToken="TABLETOK" onClose={() => {}} />)
    typeNumber('12-345 6789')
    fireEvent.click(screen.getByRole('button', { name: 'Send code' }))
    fireEvent.change(await screen.findByLabelText('6-digit code'), { target: { value: '123456' } })
    await screen.findByRole('heading', { name: "You're in!" })
    const dialog = screen.getByRole('dialog')
    expect(dialog.textContent).toContain('Loading your points…')
    expect(dialog.textContent).toContain('Order from this table and your points are added when the bill is paid.')
    expect(dialog.textContent).not.toMatch(/go to|••/)
    rerender(<MemberSheet member={inMember({ me: { phoneMasked: 'm', points: 0, rate: 1, rewardsEnabled: false, expiryMonths: 12, entries: [] } })} api={api()} tableToken="TABLETOK" onClose={() => {}} />)
    expect(screen.getByText('0 points')).toBeTruthy()
    rerender(<MemberSheet member={inMember()} api={api()} tableToken="TABLETOK" onClose={() => {}} />)
    expect(screen.getByText('120 points')).toBeTruthy()
  })
  it('no table token: no call, Sign-in is not available', async () => {
    const a = api()
    render(<MemberSheet member={outMember()} api={a} tableToken={null} onClose={() => {}} />)
    typeNumber('12-345 6789')
    fireEvent.click(screen.getByRole('button', { name: 'Send code' }))
    expect((await screen.findByRole('alert')).textContent).toBe('Sign-in is not available yet.')
    expect(a.requestCode).not.toHaveBeenCalled()
  })
  it('signed in before the balance is back: Loading your points…', () => {
    render(<MemberSheet member={inMember({ me: null })} api={api()} tableToken="TABLETOK" onClose={() => {}} />)
    expect(screen.getByRole('heading', { name: 'Your points' })).toBeTruthy()
    expect(screen.getByText('Loading your points…')).toBeTruthy()
  })
})

describe('MemberSheet — dialog', () => {
  it('a modal dialog labelled by its title on every step, with a Close button', async () => {
    const a = api({ verifyCode: vi.fn(async () => ({ ok: true as const, token: 'tok' })) })
    render(<MemberSheet member={outMember()} api={a} tableToken="TABLETOK" onClose={() => {}} />)
    const d = () => screen.getByRole('dialog', { name: 'Collect points with your phone number' })
    expect(d().getAttribute('aria-modal')).toBe('true')
    expect(screen.getByRole('button', { name: 'Close' })).toBeTruthy()
    typeNumber('12-345 6789')
    fireEvent.click(screen.getByRole('button', { name: 'Send code' }))
    expect(await screen.findByRole('dialog', { name: 'Enter the code we sent to your WhatsApp' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Close' })).toBeTruthy()
    fireEvent.change(screen.getByLabelText('6-digit code'), { target: { value: '123456' } })
    expect(await screen.findByRole('dialog', { name: "You're in!" })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Close' })).toBeTruthy()
    cleanup()
    render(<MemberSheet member={inMember()} api={api()} tableToken="TABLETOK" onClose={() => {}} />)
    expect(screen.getByRole('dialog', { name: 'Your points' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Close' })).toBeTruthy()
  })
  it('Escape and ✕ close it', () => {
    const onClose = vi.fn()
    render(<MemberSheet member={outMember()} api={api()} tableToken="TABLETOK" onClose={onClose} />)
    fireEvent.keyDown(screen.getByLabelText('Phone number'), { key: 'Escape' })
    expect(onClose).toHaveBeenCalledTimes(1)
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    expect(onClose).toHaveBeenCalledTimes(2)
  })
  it('focus moves in on open and back to the strip button on close', () => {
    const strip = document.createElement('button')
    strip.setAttribute('data-member-button', '')
    document.body.appendChild(strip)
    strip.focus()
    const { unmount } = render(<MemberSheet member={outMember()} api={api()} tableToken="TABLETOK" onClose={() => {}} />)
    expect(document.activeElement).toBe(screen.getByLabelText('Phone number'))
    unmount()
    expect(document.activeElement).toBe(strip)
    strip.remove()
  })
  it('Tab stays inside the dialog', () => {
    render(<MemberSheet member={inMember()} api={api()} tableToken="TABLETOK" onClose={() => {}} />)
    const buttons = screen.getAllByRole('button')
    const first = buttons[0], last = buttons[buttons.length - 1]
    last.focus()
    fireEvent.keyDown(last, { key: 'Tab' })
    expect(document.activeElement).toBe(first)
    fireEvent.keyDown(first, { key: 'Tab', shiftKey: true })
    expect(document.activeElement).toBe(last)
  })
  it('the busy text is announced politely', async () => {
    let done: (v: { ok: true }) => void = () => {}
    const a = api({ requestCode: vi.fn(() => new Promise<{ ok: true }>((r) => { done = r })) })
    render(<MemberSheet member={outMember()} api={a} tableToken="TABLETOK" onClose={() => {}} />)
    typeNumber('12-345 6789')
    fireEvent.click(screen.getByRole('button', { name: 'Send code' }))
    const live = document.querySelector('[aria-live="polite"]')!
    await waitFor(() => expect(live.textContent).toBe('Sending…'))
    await act(async () => { done({ ok: true }) })
    expect(live.textContent).toBe('')
  })
})

// ── Craft Rewards (spec 2026-12-09-loyalty-rewards-design.md §5 Guest) ──────────────────────────────────────────
const small: MemberReward = { id: 'r1', name: 'RM 3 off a drink', kind: 'points', pointsCost: 50, ready: true, missing: 0, slots: [{ slotNo: 1, label: 'Drink', capSen: 300 }] }
const drink: MemberReward = { id: 'r2', name: 'Any drink', kind: 'points', pointsCost: 150, ready: false, missing: 22, slots: [{ slotNo: 1, label: 'Drink', capSen: 1800 }] }
const rewardsList = (over: Partial<MemberRewards> = {}): MemberRewards => ({
  enabled: true, points: 128, rewards: [small, drink],
  birthday: { set: false, day: null, month: null, due: false, used: false },
  next: { name: 'Any drink', missing: 22 }, ...over,
})
const rewardsMe = (over: Partial<MemberMe> = {}): MemberMe => ({
  phoneMasked: '+60 ••• ••6789', points: 128, rate: 1, rewardsEnabled: true, expiryMonths: 12, entries: [
    { at: '2026-12-07T06:00:00Z', branchName: 'Craft Cafe Cheras', points: -150, kind: 'redeem', reason: 'Any drink' },
    { at: '2026-12-06T06:00:00Z', branchName: null, points: 30, kind: 'bonus', reason: 'welcome' },
    { at: '2026-12-05T06:00:00Z', branchName: 'Craft Cafe Cheras', points: 150, kind: 'redeem_return', reason: 'Any drink' },
    { at: '2026-12-04T06:00:00Z', branchName: null, points: -64, kind: 'expire', reason: null },
    { at: '2026-12-03T06:00:00Z', branchName: 'Craft Cafe Cheras', points: 42, kind: 'earn', reason: null },
  ], ...over,
})
const rewardsMember = (over: Partial<Member> = {}) => inMember({ me: rewardsMe(), ...over })
const started: RedeemStart & { ok: true } = { ok: true, code: '482913', expiresAt: '2026-12-09T10:05:00Z', rewardName: 'RM 3 off a drink', pointsCost: 50 }
const rewardsApi = (over: Partial<Api> = {}) => api({
  memberRewards: vi.fn(async () => rewardsList()),
  redeemStart: vi.fn(async (): Promise<RedeemStart | null> => started),
  ...over,
})
async function toList(a: Api, member = rewardsMember()) {
  const r = render(<MemberSheet member={member} api={a} tableToken="TABLETOK" onClose={() => {}} />)
  await screen.findByRole('progressbar')
  fireEvent.click(screen.getByRole('button', { name: 'Use a reward' }))
  await screen.findByRole('dialog', { name: 'Use a reward' })
  return r
}
async function toCode(a: Api, member = rewardsMember()) {
  const r = await toList(a, member)
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: /RM 3 off a drink/ })) })
  await screen.findByRole('dialog', { name: 'Show the cashier' })
  return r
}

describe('MemberSheet — rewards off', () => {
  it("member_me says rewards are off: today's sheet, the rewards are not read", () => {
    const a = rewardsApi()
    render(<MemberSheet member={inMember()} api={a} tableToken="TABLETOK" onClose={() => {}} />)
    expect(screen.getByText('120 points')).toBeTruthy()
    expect(screen.getByText('How points work: 1 point for every RM 1 you pay.')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Use a reward' })).toBeNull()
    expect(screen.queryByRole('progressbar')).toBeNull()
    expect(screen.queryByText(/12 months/)).toBeNull()
    expect(a.memberRewards).not.toHaveBeenCalled()
  })
  it("the rewards list says off (switched off since): today's sheet", async () => {
    const a = rewardsApi({ memberRewards: vi.fn(async () => rewardsList({ enabled: false })) })
    render(<MemberSheet member={rewardsMember()} api={a} tableToken="TABLETOK" onClose={() => {}} />)
    await waitFor(() => expect(screen.getByText('128 points').className).toContain('text-[28px]'))
    expect(screen.queryByRole('button', { name: 'Use a reward' })).toBeNull()
    expect(screen.queryByRole('progressbar')).toBeNull()
  })
})

describe('MemberSheet — rewards on', () => {
  it('YOUR POINTS, the balance in large digits, the bar to the next reward, Use a reward, the entries, the footer', async () => {
    const a = rewardsApi()
    render(<MemberSheet member={rewardsMember()} api={a} tableToken="TABLETOK" onClose={() => {}} />)
    const bar = await screen.findByRole('progressbar')
    const title = screen.getByRole('heading', { name: 'Your points' })
    expect(title.className).toContain('uppercase')
    expect(screen.getByRole('dialog', { name: 'Your points' })).toBeTruthy()
    const balance = screen.getByText('128', { exact: false, selector: 'p' })
    expect(balance.className).toContain('type-condensed')
    expect(balance.className).toContain('tabular-nums')
    expect(a.memberRewards).toHaveBeenCalledWith('tok')
    expect(bar.getAttribute('aria-valuenow')).toBe('85')
    expect(screen.getByText('22 pts to Any drink')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Use a reward' })).toBeTruthy()
    expect(screen.getByText('7 Dec · Any drink · −150')).toBeTruthy()
    expect(screen.getByText('6 Dec · Welcome bonus · +30')).toBeTruthy()
    expect(screen.getByText('5 Dec · Reward returned · +150')).toBeTruthy()
    expect(screen.getByText('4 Dec · Points expired · −64')).toBeTruthy()
    expect(screen.getByText('3 Dec · Craft Cafe Cheras · +42')).toBeTruthy()
    expect(screen.getByText('Points stay as long as you earn once every 12 months.')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Sign out' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Done' })).toBeTruthy()
  })
  it('the footer takes its months from member_me; never (0) or missing hides it', async () => {
    const r = render(<MemberSheet member={rewardsMember({ me: rewardsMe({ expiryMonths: 6 }) })} api={rewardsApi()} tableToken="TABLETOK" onClose={() => {}} />)
    await screen.findByRole('progressbar')
    expect(screen.getByText('Points stay as long as you earn once every 6 months.')).toBeTruthy()
    r.unmount()
    render(<MemberSheet member={rewardsMember({ me: rewardsMe({ expiryMonths: 0 }) })} api={rewardsApi()} tableToken="TABLETOK" onClose={() => {}} />)
    await screen.findByRole('progressbar')
    expect(screen.queryByText(/Points stay/)).toBeNull()
  })
  it('with every reward affordable: You can use any reward. and a full bar', async () => {
    render(<MemberSheet member={rewardsMember()} api={rewardsApi({ memberRewards: vi.fn(async () => rewardsList({ next: null })) })} tableToken="TABLETOK" onClose={() => {}} />)
    expect((await screen.findByRole('progressbar')).getAttribute('aria-valuenow')).toBe('100')
    expect(screen.getByText('You can use any reward.')).toBeTruthy()
  })
  it("until the first list reply says enabled, the balance as before (no flash of the rewards view)", async () => {
    let answer: (v: MemberRewards) => void = () => {}
    const a = rewardsApi({ memberRewards: vi.fn(() => new Promise<MemberRewards | null>((r) => { answer = r })) })
    render(<MemberSheet member={rewardsMember()} api={a} tableToken="TABLETOK" onClose={() => {}} />)
    expect(screen.getByText('128 points').className).toContain('text-[28px]')
    expect(screen.queryByRole('button', { name: 'Use a reward' })).toBeNull()
    await act(async () => { answer(rewardsList()) })
    expect(screen.getByRole('button', { name: 'Use a reward' })).toBeTruthy()
    expect(screen.getByRole('progressbar')).toBeTruthy()
  })
  it('a list that cannot be read: the balance as before', async () => {
    const memberRewards = vi.fn(async (): Promise<MemberRewards | null> => { throw new Error('Load failed') })
    render(<MemberSheet member={rewardsMember()} api={rewardsApi({ memberRewards })} tableToken="TABLETOK" onClose={() => {}} />)
    await waitFor(() => expect(memberRewards).toHaveBeenCalledTimes(1))
    await act(async () => {})
    expect(screen.getByText('128 points')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Use a reward' })).toBeNull()
  })
  it('the list: Back returns to the balance', async () => {
    await toList(rewardsApi())
    expect(screen.getByText('22 more')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Back' }))
    expect(screen.getByRole('dialog', { name: 'Your points' })).toBeTruthy()
  })
  it('a dead token while reading the list signs out quietly', async () => {
    const member = rewardsMember()
    render(<MemberSheet member={member} api={rewardsApi({ memberRewards: vi.fn(async () => null) })} tableToken="TABLETOK" onClose={() => {}} />)
    await waitFor(() => expect(member.forget).toHaveBeenCalledWith('tok'))
  })
})

describe('MemberSheet — a reward code', () => {
  it('picking a ready reward asks for a code and shows it', async () => {
    const a = rewardsApi()
    await toCode(a)
    expect(a.redeemStart).toHaveBeenCalledWith('tok', 'r1')
    expect(screen.getByLabelText('Code 4 8 2 9 1 3')).toBeTruthy()
    expect(screen.getByText('50 pts will be used')).toBeTruthy()
  })
  it('a double tap starts one code', async () => {
    let answer: (v: RedeemStart) => void = () => {}
    const redeemStart = vi.fn(() => new Promise<RedeemStart | null>((r) => { answer = r }))
    await toList(rewardsApi({ redeemStart }))
    const b = screen.getByRole('button', { name: /RM 3 off a drink/ })
    fireEvent.click(b); fireEvent.click(b)
    expect(redeemStart).toHaveBeenCalledTimes(1)
    await act(async () => { answer(started) })
    expect(screen.getByRole('dialog', { name: 'Show the cashier' })).toBeTruthy()
  })
  const reasons: [RedeemReason, string][] = [
    ['not_enough', 'You need more points for this one.'],
    ['not_due', 'Your birthday dessert is not ready yet.'],
    ['off', 'That reward is not available right now.'],
    ['unknown_reward', 'That reward is not available right now.'],
    ['network', 'No connection. Try again.'],
  ]
  it.each(reasons)('refused (%s) shows its copy on the list and reads the list again', async (reason, text) => {
    const a = rewardsApi({ redeemStart: vi.fn(async () => ({ ok: false as const, reason })) })
    await toList(a)
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /RM 3 off a drink/ })) })
    expect(screen.getByRole('alert').textContent).toBe(text)
    expect(screen.getByRole('dialog', { name: 'Use a reward' })).toBeTruthy()
    await waitFor(() => expect(a.memberRewards).toHaveBeenCalledTimes(2))
  })
  it('a reply the page does not understand reads as no connection', async () => {
    await toList(rewardsApi({ redeemStart: vi.fn(async () => { throw new Error('Unexpected reply from the server') }) }))
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /RM 3 off a drink/ })) })
    expect(screen.getByRole('alert').textContent).toBe('No connection. Try again.')
  })
  it('a dead token while starting a code signs out quietly', async () => {
    const member = rewardsMember()
    await toList(rewardsApi({ redeemStart: vi.fn(async () => null) }), member)
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /RM 3 off a drink/ })) })
    expect(member.forget).toHaveBeenCalledWith('tok')
  })
  it('Cancel cancels the code on the server and goes back to the list', async () => {
    const a = rewardsApi()
    await toCode(a)
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(a.redeemCancel).toHaveBeenCalledWith('tok')
    expect(screen.getByRole('dialog', { name: 'Use a reward' })).toBeTruthy()
  })
  it('a Cancel that gets no reply still goes back', async () => {
    const a = rewardsApi({ redeemCancel: vi.fn(async () => { throw new Error('Load failed') }) })
    await toCode(a)
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Cancel' })) })
    expect(screen.getByRole('dialog', { name: 'Use a reward' })).toBeTruthy()
  })
  it('an expired code: Get a new code asks again for the same reward', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    vi.setSystemTime(new Date('2026-12-09T10:00:00Z'))
    const a = rewardsApi()
    await toCode(a)
    await act(async () => { vi.advanceTimersByTime(300_000) })
    expect(screen.getByText('This code has expired.')).toBeTruthy()
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Get a new code' })) })
    expect(a.redeemStart).toHaveBeenCalledTimes(2)
    expect(a.redeemStart).toHaveBeenLastCalledWith('tok', 'r1')
  })
  it('while the code shows, the balance is read every 5 s; when it changes the sheet returns to the balance', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    vi.setSystemTime(new Date('2026-12-09T10:00:00Z'))
    const a = rewardsApi()
    const member = rewardsMember()
    const { rerender } = await toCode(a, member)
    expect(member.refresh).not.toHaveBeenCalled()
    await act(async () => { vi.advanceTimersByTime(5000) })
    expect(member.refresh).toHaveBeenCalledTimes(1)
    await act(async () => { vi.advanceTimersByTime(5000) })
    expect(member.refresh).toHaveBeenCalledTimes(2)
    // the cashier applied it: 50 points went
    rerender(<MemberSheet member={{ ...member, me: rewardsMe({ points: 78 }) }} api={a} tableToken="TABLETOK" onClose={() => {}} />)
    expect(screen.getByRole('dialog', { name: 'Your points' })).toBeTruthy()
    const calls = (member.refresh as ReturnType<typeof vi.fn>).mock.calls.length
    await act(async () => { vi.advanceTimersByTime(15_000) })
    expect((member.refresh as ReturnType<typeof vi.fn>).mock.calls.length).toBe(calls)   // no more polling
  })
  it('the polling stops a minute after the code expired, and when the sheet closes', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    vi.setSystemTime(new Date('2026-12-09T10:00:00Z'))
    const member = rewardsMember()
    const { unmount } = await toCode(rewardsApi(), member)
    await act(async () => { vi.advanceTimersByTime(360_000) })
    const calls = (member.refresh as ReturnType<typeof vi.fn>).mock.calls.length
    await act(async () => { vi.advanceTimersByTime(30_000) })
    expect((member.refresh as ReturnType<typeof vi.fn>).mock.calls.length).toBe(calls)
    unmount()
    expect(vi.getTimerCount()).toBe(0)
  })
})

describe('MemberSheet — birthday', () => {
  it('Add your birthday saves day and month, then reads the list again', async () => {
    const a = rewardsApi()
    await toList(a)
    fireEvent.click(screen.getByRole('button', { name: 'Add your birthday' }))
    fireEvent.change(screen.getByLabelText('Day'), { target: { value: '14' } })
    fireEvent.change(screen.getByLabelText('Month'), { target: { value: '3' } })
    ;(a.memberRewards as ReturnType<typeof vi.fn>).mockImplementation(async () => rewardsList({ birthday: { set: true, day: 14, month: 3, due: false, used: false } }))
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Save' })) })
    expect(a.setBirthday).toHaveBeenCalledWith('tok', 14, 3)
    expect(await screen.findByText('Free dessert in March')).toBeTruthy()
  })
  it('refused and no reply show their copy', async () => {
    const setBirthday = vi.fn(async (): Promise<{ ok: false; reason: 'invalid' } | null> => ({ ok: false, reason: 'invalid' }))
    await toList(rewardsApi({ setBirthday }))
    fireEvent.click(screen.getByRole('button', { name: 'Add your birthday' }))
    fireEvent.change(screen.getByLabelText('Day'), { target: { value: '31' } })
    fireEvent.change(screen.getByLabelText('Month'), { target: { value: '2' } })
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Save' })) })
    expect(screen.getByRole('alert').textContent).toBe('That date does not exist.')
    setBirthday.mockImplementation(async () => { throw new Error('Load failed') })
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Save' })) })
    expect(screen.getByRole('alert').textContent).toBe('No connection. Try again.')
  })
  it('the selects are in the focus order, and Tab stays inside', async () => {
    await toList(rewardsApi())
    fireEvent.click(screen.getByRole('button', { name: 'Add your birthday' }))
    const order = Array.from(screen.getByRole('dialog').querySelectorAll<HTMLElement>(FOCUSABLE))
    const day = screen.getByLabelText('Day'), month = screen.getByLabelText('Month')
    expect(order).toContain(day); expect(order).toContain(month)
    expect(order.indexOf(day)).toBeLessThan(order.indexOf(month))
    const back = screen.getByRole('button', { name: 'Back' })
    expect(order[order.length - 1]).toBe(back)
    back.focus()
    fireEvent.keyDown(back, { key: 'Tab' })
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Close' }))
    fireEvent.keyDown(document.activeElement!, { key: 'Tab', shiftKey: true })
    expect(document.activeElement).toBe(back)
  })
  it('already set: the message stays on the birthday row after the list is read again', async () => {
    const a = rewardsApi({ setBirthday: vi.fn(async () => ({ ok: false as const, reason: 'already_set' as const })) })
    await toList(a)
    fireEvent.click(screen.getByRole('button', { name: 'Add your birthday' }))
    fireEvent.change(screen.getByLabelText('Day'), { target: { value: '14' } })
    fireEvent.change(screen.getByLabelText('Month'), { target: { value: '3' } })
    ;(a.memberRewards as ReturnType<typeof vi.fn>).mockImplementation(async () => rewardsList({ birthday: { set: true, day: 14, month: 3, due: false, used: false } }))
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Save' })) })
    await screen.findByText(/^Free dessert in March/)
    expect(screen.queryByLabelText('Day')).toBeNull()
    expect(screen.getByRole('alert').textContent).toBe('Your birthday is already set. Ask our staff to change it.')
  })
})

describe('MemberSheet — another token', () => {
  it("a new token here drops the code and never shows the other member's list", async () => {
    const a = rewardsApi()
    const member = rewardsMember()
    const { rerender } = await toCode(a, member)
    let answer: (v: MemberRewards) => void = () => {}
    ;(a.memberRewards as ReturnType<typeof vi.fn>).mockImplementation(() => new Promise<MemberRewards>((r) => { answer = r }))
    rerender(<MemberSheet member={{ ...member, token: 'tok2' }} api={a} tableToken="TABLETOK" onClose={() => {}} />)
    expect(screen.getByRole('dialog', { name: 'Your points' })).toBeTruthy()
    expect(screen.queryByRole('progressbar')).toBeNull()              // tok's list is not shown for tok2
    expect(a.memberRewards).toHaveBeenLastCalledWith('tok2')
    await act(async () => { answer(rewardsList({ next: null })) })
    expect(screen.getByText('You can use any reward.')).toBeTruthy()
  })
  it('focus moves to the dialog when the view changes', async () => {
    await toList(rewardsApi())
    expect(document.activeElement).toBe(screen.getByRole('dialog'))
  })
})

describe('MemberSheet — review fixes', () => {
  const dessert: MemberReward = { id: 'r4', name: 'Birthday dessert', kind: 'birthday', pointsCost: 0, ready: true, missing: 0, slots: [{ slotNo: 1, label: 'Dessert', capSen: 1800 }] }
  const dueList = (used = false) => rewardsList({ rewards: used ? [small, drink] : [small, drink, dessert], birthday: { set: true, day: 9, month: 12, due: !used, used } })
  const dessertCode: RedeemStart & { ok: true } = { ...started, rewardName: 'Birthday dessert', pointsCost: 0 }

  it('the birthday dessert: no points move; the sheet is back on the balance when the list says it was used', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    vi.setSystemTime(new Date('2026-12-09T10:00:00Z'))
    const memberRewards = vi.fn(async (): Promise<MemberRewards | null> => dueList())
    const a = rewardsApi({ memberRewards, redeemStart: vi.fn(async () => dessertCode) })
    const member = rewardsMember()
    await toList(a, member)
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Birthday dessert/ })) })
    expect(screen.getByRole('dialog', { name: 'Show the cashier' })).toBeTruthy()
    expect(screen.getByText('Free')).toBeTruthy()
    await act(async () => { vi.advanceTimersByTime(5000) })          // not used yet
    expect(screen.getByRole('dialog', { name: 'Show the cashier' })).toBeTruthy()
    memberRewards.mockImplementation(async () => dueList(true))         // the cashier applied it
    await act(async () => { vi.advanceTimersByTime(5000) })
    expect(screen.getByRole('dialog', { name: 'Your points' })).toBeTruthy()
    expect(screen.getByText('128', { exact: false, selector: 'p' })).toBeTruthy()
  })
  it('when the polling stops (expiry + 60 s) the list is read once more, and a used code leaves the screen', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    vi.setSystemTime(new Date('2026-12-09T10:00:00Z'))
    const memberRewards = vi.fn(async (): Promise<MemberRewards | null> => rewardsList())
    await toCode(rewardsApi({ memberRewards }))
    const before = memberRewards.mock.calls.length
    memberRewards.mockImplementation(async () => rewardsList({ points: 78 }))   // used late, the balance read missed it
    await act(async () => { vi.advanceTimersByTime(365_000) })
    expect(memberRewards.mock.calls.length).toBe(before + 1)
    expect(screen.getByRole('dialog', { name: 'Your points' })).toBeTruthy()
  })
  it('coming back into view while the code shows reads the list once', async () => {
    const memberRewards = vi.fn(async (): Promise<MemberRewards | null> => rewardsList())
    await toCode(rewardsApi({ memberRewards }))
    const before = memberRewards.mock.calls.length
    memberRewards.mockImplementation(async () => rewardsList({ points: 78 }))
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')) })
    expect(memberRewards.mock.calls.length).toBe(before + 1)
    expect(screen.getByRole('dialog', { name: 'Your points' })).toBeTruthy()
  })
  it('the balance the code starts from is the fresher one: a stale member read does not end the code', async () => {
    // the page's member read says 100 (old); the list, read later, says 128
    const member = rewardsMember({ me: rewardsMe({ points: 100 }) })
    const a = rewardsApi()
    const { rerender } = await toCode(a, member)
    // the next member read brings the true 128: nothing was used
    rerender(<MemberSheet member={{ ...member, me: rewardsMe({ points: 128 }) }} api={a} tableToken="TABLETOK" onClose={() => {}} />)
    expect(screen.getByRole('dialog', { name: 'Show the cashier' })).toBeTruthy()
    rerender(<MemberSheet member={{ ...member, me: rewardsMe({ points: 78 }) }} api={a} tableToken="TABLETOK" onClose={() => {}} />)
    expect(screen.getByRole('dialog', { name: 'Your points' })).toBeTruthy()
  })
  it('Back waits while a code is on its way', async () => {
    let answer: (v: RedeemStart) => void = () => {}
    await toList(rewardsApi({ redeemStart: vi.fn(() => new Promise<RedeemStart | null>((r) => { answer = r })) }))
    fireEvent.click(screen.getByRole('button', { name: /RM 3 off a drink/ }))
    expect((screen.getByRole('button', { name: 'Back' }) as HTMLButtonElement).disabled).toBe(true)
    await act(async () => { answer(started) })
  })
  it('tap a reward, then leave (another token here) before the reply: no code screen, and the code is cancelled', async () => {
    let answer: (v: RedeemStart) => void = () => {}
    const a = rewardsApi({ redeemStart: vi.fn(() => new Promise<RedeemStart | null>((r) => { answer = r })) })
    const member = rewardsMember()
    const { rerender } = await toList(a, member)
    fireEvent.click(screen.getByRole('button', { name: /RM 3 off a drink/ }))
    rerender(<MemberSheet member={{ ...member, token: 'tok2' }} api={a} tableToken="TABLETOK" onClose={() => {}} />)
    await act(async () => { answer(started) })
    expect(screen.queryByRole('dialog', { name: 'Show the cashier' })).toBeNull()
    expect(a.redeemCancel).toHaveBeenCalledWith('tok')
  })
  it('tap a reward, then close the sheet before the reply: the code is cancelled', async () => {
    let answer: (v: RedeemStart) => void = () => {}
    const a = rewardsApi({ redeemStart: vi.fn(() => new Promise<RedeemStart | null>((r) => { answer = r })) })
    const { unmount } = await toList(a)
    fireEvent.click(screen.getByRole('button', { name: /RM 3 off a drink/ }))
    unmount()
    await act(async () => { answer(started) })
    expect(a.redeemCancel).toHaveBeenCalledWith('tok')
  })
  it('Get a new code: Cancel waits; closing before the reply shows no code and cancels it', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    vi.setSystemTime(new Date('2026-12-09T10:00:00Z'))
    const a = rewardsApi()
    const { unmount } = await toCode(a)
    await act(async () => { vi.advanceTimersByTime(300_000) })
    let answer: (v: RedeemStart) => void = () => {}
    ;(a.redeemStart as ReturnType<typeof vi.fn>).mockImplementation(() => new Promise<RedeemStart | null>((r) => { answer = r }))
    fireEvent.click(screen.getByRole('button', { name: 'Get a new code' }))
    const cancel = screen.getByRole('button', { name: 'Cancel' }) as HTMLButtonElement
    expect(cancel.disabled).toBe(true)
    fireEvent.click(cancel)
    expect(a.redeemCancel).not.toHaveBeenCalled()
    expect(screen.getByText('This code has expired.')).toBeTruthy()
    unmount()
    await act(async () => { answer({ ...started, code: '111222' }) })
    expect(screen.queryByLabelText('Code 1 1 1 2 2 2')).toBeNull()
    expect(a.redeemCancel).toHaveBeenCalledWith('tok')
  })
})
