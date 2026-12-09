// src/qr/member/MemberSheet.tsx
/** Join / sign in and the balance (spec 2026-11-22-members-phone-points-design.md §3 "Guest (QR page)"):
 *  1. the number, 2. the six-digit code, 3. "You're in!"; signed in: the balance, the last entries, Sign out.
 *  With Craft Rewards on (spec 2026-12-09-loyalty-rewards-design.md §5 Guest; `member_me.rewardsEnabled` and the
 *  list's `enabled`): YOUR POINTS, the bar to the next reward, `Use a reward` → the rewards list (and the
 *  birthday) → a reward's code for the cashier. While the code shows, the balance is read every 5 s and the
 *  sheet returns to it when it changes (the birthday dessert moves no points: its list is read too). Off, the
 *  signed-in view is the one from before rewards.
 *  A modal dialog: labelled by its title, Escape and ✕ close it, focus moves in on open, Tab stays inside,
 *  and focus goes back to the strip button (`data-member-button`) on close. */
import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react'
import Mascot from '../Mascot'
import type { BirthdayReply, MemberApi, MemberEntry, MemberReward, MemberRewards, RedeemReason, RedeemStart, RequestReason, VerifyReason } from './memberApi'
import type { Member } from './useMember'
import { codeSecondsLeft, entryWords, progress } from './rewards'
import RewardsList from './RewardsList'
import RedeemCode from './RedeemCode'
import { formatPhone, normalisePhone } from '../../shared/lib/memberPhone'
import CodeBoxes, { CODE_LENGTH } from '../../shared/components/CodeBoxes'

export const RESEND_SECONDS = 60

const REASON_TEXT: Record<RequestReason | VerifyReason, string> = {
  invalid_phone: 'Enter a Malaysian mobile number, like 012-345 6789.',
  rate: 'Too many tries. Please ask our staff to add your number.',
  busy: 'Sign-in is busy right now. Please ask our staff to add your number.',
  unavailable: 'Sign-in is not available yet.',
  wrong: 'That code is not right. Try again.',
  expired: 'That code has expired. Send a new one.',
  locked: 'Too many wrong tries. Send a new code — if that does not work, try again in an hour or ask our staff.',
  network: 'No connection. Try again.',
}
export const reasonText = (r: RequestReason | VerifyReason) => REASON_TEXT[r]

const REDEEM_TEXT: Record<RedeemReason, string> = {
  not_enough: 'You need more points for this one.',
  not_due: 'Your birthday dessert is not ready yet.',
  off: 'That reward is not available right now.',
  unknown_reward: 'That reward is not available right now.',
  network: 'No connection. Try again.',
}
/** while a code shows, the balance is read this often, until a minute after the code expired */
export const POLL_MS = 5000
const POLL_AFTER_EXPIRY_MS = 60_000

const pointsText = (n: number) => `${n.toLocaleString('en-MY')} ${n === 1 ? 'point' : 'points'}`
const rateText = (rate: number) => `${rate} ${rate === 1 ? 'point' : 'points'}`
/** `22 Nov · Craft Cafe Cheras · +42`, `6 Dec · Welcome bonus · +30` (Malaysia's calendar day) */
export function entryText(e: MemberEntry): string {
  const d = new Date(e.at)
  const day = Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'Asia/Kuala_Lumpur' })
  const pts = e.points > 0 ? `+${e.points}` : `−${Math.abs(e.points)}`
  return [day, entryWords(e), pts].filter(Boolean).join(' · ')
}

type Step = { kind: 'phone' } | { kind: 'code'; phone: string } | { kind: 'done'; phone: string }
type View = 'balance' | 'list' | 'code'
/** a code on screen: `points` is the balance when it arrived, `gotAt` this phone's time then */
type Redeem = { start: RedeemStart & { ok: true }; reward: MemberReward; points: number; gotAt: number }

const systemNow = () => Date.now()
const FOCUSABLE = 'button:not([disabled]), input:not([disabled]), select:not([disabled]), [href], [tabindex]:not([tabindex="-1"])'

export default function MemberSheet({ member, api, tableToken, onClose, now = systemNow }: {
  member: Member
  api: Pick<MemberApi, 'requestCode' | 'verifyCode' | 'memberRewards' | 'redeemStart' | 'redeemCancel' | 'setBirthday'>
  /** the QR table token: a code is asked from a table */
  tableToken: string | null
  onClose: () => void
  /** injectable clock for the countdown */
  now?: () => number
}) {
  const [step, setStep] = useState<Step>({ kind: 'phone' })
  const [number, setNumber] = useState('')
  const [code, setCode] = useState('')
  const [busyWhat, setBusyWhat] = useState<'send' | 'check' | null>(null)
  const busy = busyWhat !== null
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState(false)
  const [sentAt, setSentAt] = useState(0)
  const [tick, setTick] = useState(() => now())
  const busyRef = useRef(false)
  const panelRef = useRef<HTMLDivElement>(null)
  const codeRef = useRef<HTMLInputElement>(null)
  const titleId = useId()
  const progressId = useId()

  // ── Craft Rewards ──
  // signed in (a stored token counts before its balance is back: "Loading your points…")
  const signedIn = member.status === 'in' && step.kind !== 'done'
  const { token, me } = member
  const mePoints = me?.points
  const wantsRewards = signedIn && me?.rewardsEnabled === true && token !== null
  const [loaded, setLoaded] = useState<{ token: string; rewards: MemberRewards } | null>(null)
  const rewards = loaded && loaded.token === token ? loaded.rewards : null   // never another token's list
  const [rewardsFailed, setRewardsFailed] = useState(false)
  const [reload, setReload] = useState(0)
  const [view, setView] = useState<View>('balance')
  const [redeem, setRedeem] = useState<Redeem | null>(null)
  const [rewardError, setRewardError] = useState<string | null>(null)
  const [starting, setStarting] = useState(false)
  const startingRef = useRef(false)
  const memberRef = useRef(member)
  useEffect(() => { memberRef.current = member })
  const rewardsOn = wantsRewards && rewards?.enabled !== false

  // the list, on open and whenever the balance moves; a dead token signs out quietly
  useEffect(() => {
    if (!wantsRewards || !token) return
    let live = true
    setRewardsFailed(false)
    api.memberRewards(token).then((r) => {
      if (!live) return
      if (r === null) { memberRef.current.forget(token); return }
      setLoaded({ token, rewards: r })
    }, () => { if (live) setRewardsFailed(true) })
    return () => { live = false }
  }, [api, wantsRewards, token, mePoints, reload])

  const pick = async (reward: MemberReward) => {
    if (startingRef.current || !token) return                     // a double tap starts one code
    startingRef.current = true; setStarting(true); setRewardError(null)
    let r: RedeemStart | null
    try { r = await api.redeemStart(token, reward.id) } catch { r = { ok: false, reason: 'network' } } finally { startingRef.current = false; setStarting(false) }
    if (r === null) { memberRef.current.forget(token); return }
    if (!r.ok) {
      setRedeem(null); setRewardError(REDEEM_TEXT[r.reason]); setView('list')
      setReload((n) => n + 1)                                      // the balance or the rewards may have changed
      return
    }
    setRedeem({ start: r, reward, points: memberRef.current.me?.points ?? 0, gotAt: now() })
    setView('code')
  }
  const cancelCode = () => {
    setRedeem(null); setView('list')
    if (token) api.redeemCancel(token).catch(() => { /* the code stops working by itself in 5 minutes */ })
  }
  const saveBirthday = async (day: number, month: number): Promise<BirthdayReply | { ok: false; reason: 'network' }> => {
    if (!token) return { ok: false, reason: 'network' }
    let r: BirthdayReply | null
    try { r = await api.setBirthday(token, day, month) } catch { return { ok: false, reason: 'network' } }
    if (r === null) { memberRef.current.forget(token); return { ok: false, reason: 'network' } }
    if (r.ok || r.reason === 'already_set') setReload((n) => n + 1)
    return r
  }

  // while the code shows: read the balance every 5 s, until a minute after the code expired
  useEffect(() => {
    if (view !== 'code' || !redeem || !token) return
    let live = true
    const stopAt = redeem.gotAt + codeSecondsLeft(redeem.start.expiresAt, redeem.gotAt, redeem.gotAt) * 1000 + POLL_AFTER_EXPIRY_MS
    const timer = setInterval(() => {
      if (now() > stopAt) { clearInterval(timer); return }
      void memberRef.current.refresh()
      // the birthday dessert moves no points: its list says when it was used
      if (redeem.reward.kind === 'birthday') {
        api.memberRewards(token).then((r) => {
          if (live && r?.birthday.used) { setLoaded({ token, rewards: r }); setRedeem(null); setView('balance') }
        }, () => { /* the next read */ })
      }
    }, POLL_MS)
    return () => { live = false; clearInterval(timer) }
  }, [api, view, redeem, token, now])
  // the cashier applied it (or the balance moved otherwise): back to the balance
  useEffect(() => {
    if (view === 'code' && redeem && mePoints !== undefined && mePoints !== redeem.points) { setRedeem(null); setView('balance') }
  }, [view, redeem, mePoints])
  // another token here (another tab signed in): no code or list of the one before
  const lastToken = useRef(token)
  useEffect(() => {
    if (lastToken.current === token) return
    lastToken.current = token
    setRedeem(null); setView('balance'); setRewardError(null)
  }, [token])
  // a new view: focus goes to the dialog, which reads its new title
  const lastView = useRef(view)
  useEffect(() => {
    if (lastView.current === view) return
    lastView.current = view
    panelRef.current?.focus()
  }, [view])

  // focus in on open (the step's input, else the panel); back to the strip button on close
  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const panel = panelRef.current
    ;(panel?.querySelector<HTMLElement>('input') ?? panel)?.focus()
    return () => {
      const strip = document.querySelector<HTMLElement>('[data-member-button]')
      ;(strip ?? opener)?.focus()
    }
  }, [])
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Escape') { e.stopPropagation(); onClose(); return }
    if (e.key !== 'Tab' || !panelRef.current) return
    const items = Array.from(panelRef.current.querySelectorAll<HTMLElement>(FOCUSABLE))
    if (items.length === 0) { e.preventDefault(); return }
    const first = items[0], last = items[items.length - 1]
    const at = document.activeElement
    if (e.shiftKey && (at === first || at === panelRef.current)) { e.preventDefault(); last.focus() }
    else if (!e.shiftKey && at === last) { e.preventDefault(); first.focus() }
  }

  // the countdown for Send again
  useEffect(() => {
    if (step.kind !== 'code') return
    const timer = setInterval(() => setTick(now()), 1000)
    return () => clearInterval(timer)
  }, [step.kind, now])
  const wait = Math.max(0, RESEND_SECONDS - Math.floor((tick - sentAt) / 1000))

  const request = async (phone: string) => {
    if (busyRef.current) return
    busyRef.current = true; setBusyWhat('send'); setError(null)
    try {
      const r = tableToken ? await api.requestCode(phone, tableToken) : { ok: false as const, reason: 'unavailable' as const }
      if (!r.ok) { setError(reasonText(r.reason)); return }
      const t = now()
      setSentAt(t); setTick(t); setCode(''); setStep({ kind: 'code', phone })
    } finally { busyRef.current = false; setBusyWhat(null) }
  }
  const sendCode = () => {
    const phone = normalisePhone(number)
    if (!phone) { setError(reasonText('invalid_phone')); return }
    void request(phone)
  }
  const confirm = async (value: string) => {
    if (step.kind !== 'code' || busyRef.current || value.length !== CODE_LENGTH) return
    busyRef.current = true; setBusyWhat('check'); setError(null)
    try {
      const r = await api.verifyCode(step.phone, value)
      if (!r.ok) {
        setError(reasonText(r.reason)); if (r.reason === 'wrong') setCode('')
        codeRef.current?.focus()                                     // ready for the next try or a paste
        return
      }
      setStep({ kind: 'done', phone: step.phone })
      await member.signIn(r.token)
    } finally { busyRef.current = false; setBusyWhat(null) }
  }
  // CodeBoxes takes the first six digits of a paste
  const typeCode = (v: string) => {
    setCode(v)
    if (v.length === CODE_LENGTH) void confirm(v)                 // fills itself from the keyboard's suggestion or a paste: no tap needed
  }

  const busyText = busyWhat === 'check' ? 'Checking…' : busyWhat === 'send' ? 'Sending…' : ''
  return (
    <div className="fixed inset-0 z-20 flex items-end justify-center bg-black/40 sm:items-center" onClick={busy ? undefined : onClose}>
      <div ref={panelRef} role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1} onKeyDown={onKeyDown}
        className="relative max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-t-2xl bg-card p-4 outline-none sm:rounded-2xl" onClick={(e) => e.stopPropagation()}>
        <button type="button" onClick={onClose} aria-label="Close"
          className="absolute right-2 top-2 flex h-10 w-10 items-center justify-center rounded-full text-xl text-brown-muted hover:bg-brown-track">✕</button>
        <p aria-live="polite" className="sr-only">{busyText}</p>
        {signedIn && !member.me ? (
          <>
            <h2 id={titleId} className="pr-10 text-lg font-semibold text-brown-dark">Your points</h2>
            <p aria-live="polite" className="mt-3 text-sm text-brown-muted">Loading your points…</p>
            <button type="button" onClick={onClose} className="mt-4 w-full rounded-xl bg-brown-btn py-3 text-white hover:bg-brown-btn-hover">Done</button>
          </>
        ) : signedIn && member.me && rewardsOn && view === 'code' && redeem ? (
          <RedeemCode titleId={titleId} start={redeem.start} busy={starting} now={now}
            onCancel={cancelCode} onNew={() => void pick(redeem.reward)} />
        ) : signedIn && member.me && rewardsOn && view === 'list' ? (
          <>
            <h2 id={titleId} className="pr-10 text-lg font-semibold text-brown-dark">Use a reward</h2>
            {rewardError && <p role="alert" className="mt-2 text-sm text-red-700">{rewardError}</p>}
            <div className="mt-2">
              {rewards ? (
                <RewardsList rewards={rewards} busy={starting} onPick={(r) => void pick(r)} onBirthday={saveBirthday} />
              ) : rewardsFailed ? (
                <>
                  <p role="alert" className="text-sm text-red-700">No connection. Try again.</p>
                  <button type="button" onClick={() => setReload((n) => n + 1)} className="mt-2 min-h-11 font-medium text-brown-btn underline">Try again</button>
                </>
              ) : <p aria-live="polite" className="text-sm text-brown-muted">Loading rewards…</p>}
            </div>
            <button type="button" onClick={() => { setRewardError(null); setView('balance') }} className="mt-4 w-full rounded-xl border border-border py-3">Back</button>
          </>
        ) : signedIn && member.me && rewardsOn ? (
          <>
            <h2 id={titleId} className="type-eyebrow pr-10 text-xs uppercase text-brown-muted">Your points</h2>
            <p className="mt-1 text-sm text-brown-muted">{member.me.phoneMasked}</p>
            <p className="type-condensed mt-2 text-[56px] font-bold leading-none tabular-nums text-brown-dark">
              {member.me.points.toLocaleString('en-MY')} <span className="text-lg font-semibold text-brown-muted">{member.me.points === 1 ? 'point' : 'points'}</span>
            </p>
            {rewards && (() => {
              const p = progress(rewards.points, rewards.next)
              const pct = Math.round(p.fraction * 100)
              return (
                <>
                  <div role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} aria-labelledby={progressId}
                    className="mt-4 h-2.5 overflow-hidden rounded-full bg-brown-track">
                    <div className="h-full rounded-full bg-brown-btn" style={{ width: `${pct}%` }} />
                  </div>
                  <p id={progressId} className="mt-1.5 text-sm text-brown-dark">{p.text}</p>
                </>
              )
            })()}
            <button type="button" onClick={() => { setRewardError(null); setView('list') }}
              className="mt-4 w-full rounded-xl border-2 border-brown-btn py-3 font-semibold text-brown-btn">Use a reward</button>
            {member.me.entries.length > 0 && (
              <ul aria-label="Last entries" className="mt-3 divide-y divide-border text-sm text-brown-dark">
                {member.me.entries.slice(0, 5).map((e, i) => <li key={i} className="py-2">{entryText(e)}</li>)}
              </ul>
            )}
            <p className="mt-3 text-sm text-brown-muted">How points work: {rateText(member.rate)} for every RM 1 you pay.</p>
            <p className="mt-1 text-sm text-brown-muted">Points stay as long as you earn once every 12 months.</p>
            <div className="mt-4 flex gap-2">
              <button type="button" onClick={() => { void member.signOut(); onClose() }} className="flex-1 rounded-xl border border-border py-3">Sign out</button>
              <button type="button" onClick={onClose} className="flex-[2] rounded-xl bg-brown-btn py-3 text-white hover:bg-brown-btn-hover">Done</button>
            </div>
          </>
        ) : signedIn && member.me ? (
          <>
            <h2 id={titleId} className="pr-10 text-lg font-semibold text-brown-dark">Your points</h2>
            <p className="mt-1 text-sm text-brown-muted">{member.me.phoneMasked}</p>
            <p className="mt-3 text-[28px] font-bold text-brown-dark">{pointsText(member.me.points)}</p>
            {member.me.entries.length > 0 && (
              <ul aria-label="Last entries" className="mt-2 divide-y divide-border text-sm text-brown-dark">
                {member.me.entries.slice(0, 5).map((e, i) => <li key={i} className="py-2">{entryText(e)}</li>)}
              </ul>
            )}
            <p className="mt-3 text-sm text-brown-muted">How points work: {rateText(member.rate)} for every RM 1 you pay.</p>
            <div className="mt-4 flex gap-2">
              <button type="button" onClick={() => { void member.signOut(); onClose() }} className="flex-1 rounded-xl border border-border py-3">Sign out</button>
              <button type="button" onClick={onClose} className="flex-[2] rounded-xl bg-brown-btn py-3 text-white hover:bg-brown-btn-hover">Done</button>
            </div>
          </>
        ) : step.kind === 'done' ? (
          <div className="text-center">
            <Mascot pose="cheer" size={72} className="mx-auto" />
            <h2 id={titleId} className="mt-2 text-[17px] font-semibold text-brown-dark">You're in!</h2>
            <p aria-live="polite" className="mt-2 text-[22px] font-bold text-brown-dark">{member.me ? pointsText(member.me.points) : 'Loading your points…'}</p>
            <p className="mt-2 text-sm text-brown-muted">Order from this table and your points are added when the bill is paid.</p>
            <button type="button" onClick={onClose} className="mt-4 w-full rounded-xl bg-brown-btn py-3 text-white hover:bg-brown-btn-hover">Done</button>
          </div>
        ) : step.kind === 'code' ? (
          <>
            <h2 id={titleId} className="pr-10 text-lg font-semibold text-brown-dark">Enter the code we sent to your WhatsApp</h2>
            <p className="mt-1 whitespace-nowrap text-sm text-brown-muted">{formatPhone(step.phone)}</p>
            <CodeBoxes className="mt-4" inputRef={codeRef} value={code} onChange={typeCode} readOnly={busy} />
            {/* a 200 from Meta only means accepted: whether the number has WhatsApp is not known */}
            <p className="mt-2 text-xs text-brown-muted">Nothing in WhatsApp? Check the number, or ask our staff to add it for you.</p>
            {error && <p role="alert" className="mt-2 text-sm text-red-700">{error}</p>}
            <button type="button" onClick={() => void confirm(code)} disabled={busy || code.length !== CODE_LENGTH}
              className="mt-4 w-full rounded-xl bg-brown-btn py-3 text-white hover:bg-brown-btn-hover disabled:opacity-40">
              {busyWhat === 'check' ? 'Checking…' : 'Confirm'}
            </button>
            <div className="mt-3 flex justify-between text-sm">
              <button type="button" onClick={() => { setError(null); setStep({ kind: 'phone' }) }} disabled={busy}
                className="min-h-10 font-medium text-brown-btn underline disabled:opacity-40">Change number</button>
              <button type="button" onClick={() => void request(step.phone)} disabled={busy || wait > 0}
                className="min-h-10 font-medium text-brown-btn underline disabled:text-brown-muted disabled:no-underline">
                {wait > 0 ? `Send again in ${wait} s` : 'Send again'}
              </button>
            </div>
          </>
        ) : (
          <>
            <h2 id={titleId} className="pr-10 text-lg font-semibold text-brown-dark">Collect points with your phone number</h2>
            <label className="mt-3 block text-sm">
              <span className="sr-only">Phone number</span>
              <span className="flex items-stretch overflow-hidden rounded-lg border border-border">
                <span className="flex items-center bg-brown-track px-3 text-base text-brown-dark">+60</span>
                <input value={number} onChange={(e) => { setNumber(e.target.value); setError(null) }} disabled={busy}
                  inputMode="numeric" autoComplete="tel-national" type="tel" placeholder="12-345 6789" aria-label="Phone number"
                  onKeyDown={(e) => { if (e.key === 'Enter') sendCode() }}
                  className="min-w-0 flex-1 p-2 text-base outline-none" />
              </span>
            </label>
            {error && <p role="alert" className="mt-2 text-sm text-red-700">{error}</p>}
            <button type="button" onClick={sendCode} disabled={busy || number.trim() === ''}
              className="mt-3 w-full rounded-xl bg-brown-btn py-3 text-white hover:bg-brown-btn-hover disabled:opacity-40">
              {busy ? 'Sending…' : 'Send code'}
            </button>
            <p className="mt-2 text-sm text-brown-muted">We send a 6-digit code to your WhatsApp. We only use your number for your points.</p>
            <button type="button" aria-expanded={notice} onClick={() => setNotice((v) => !v)}
              className="mt-2 min-h-10 text-sm font-medium text-brown-btn underline">How we use your number</button>
            {notice && (
              <div role="note" className="mt-1 rounded-xl bg-cream p-3 text-sm text-brown-dark">
                <p>We keep your phone number, your points and the visits they came from, the type of device you sign in on, and — for two days — the network address used to ask for a code. We use them only to run your points. The code is sent through WhatsApp.</p>
                <p className="mt-1">To delete your details, ask our staff.</p>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  )
}
