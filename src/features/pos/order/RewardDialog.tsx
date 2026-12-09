// src/features/pos/order/RewardDialog.tsx
import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react'
import { formatPhone } from '../../../shared/lib/memberPhone'
import CodeBoxes, { CODE_LENGTH } from '../../../shared/components/CodeBoxes'
import { formatSen } from './cart'
import { memberLine, pointsWord } from './billMember'
import {
  ADD_MEMBER_FIRST, NO_LINE, isCodeRefusal, isOtherRewardCode, offerable, preselect,
  type AppliedReward, type BillRewardOption, type BillRewards, type RewardResult,
} from './billReward'

export const REWARD_LOADING = 'Loading…'
export const REWARD_READ_FAILED = "Couldn't read the rewards."
export const REWARDS_OFF = 'Rewards are switched off.'
export const NO_REWARDS = 'No rewards are set up.'
export const SEND_AGAIN_SECONDS = 60

type Step =
  | { step: 'pick' }
  | { step: 'lines'; reward: BillRewardOption; chosen: (string | null)[] }
  | { step: 'code'; reward: BillRewardOption; itemIds: string[] }
type Read = { status: 'loading' } | { status: 'error' } | { status: 'ok'; data: BillRewards }

const systemNow = () => Date.now()
const FOCUSABLE = 'button:not([disabled]), input:not([disabled]), [href], [tabindex]:not([tabindex="-1"])'
const msg = (e: unknown) => (e instanceof Error ? e.message : String(e))

/** Why a reward cannot be picked now, or null (spec §5 "Staff (POS)": the rest greyed with the points missing). */
function whyNot(r: BillRewardOption, applied: AppliedReward[]): string | null {
  if (!r.ready) return `${r.missing} more`
  const empty = r.slots.find((s) => s.lines.length === 0)
  if (empty) return NO_LINE(empty.label)
  if (applied.some((a) => a.kind === r.kind)) {
    return r.kind === 'birthday' ? 'This bill already has the birthday dessert.' : 'This bill already has a reward.'   // pos_reward_apply's words
  }
  return offerable(r, applied) ? null : 'Not available'
}

/** The slots' starting lines: the only eligible one, never the same line in two slots. */
function startLines(r: BillRewardOption): (string | null)[] {
  return preselect(r.slots).map((id, i, all) => (id !== null && all.indexOf(id) < i ? null : id))
}

/** "RM 3 off a drink · Iced Latte · −RM 3.00 · 50 points" (the birthday dessert costs no points: no points part). */
function summary(r: BillRewardOption, itemIds: string[]): string {
  const lines = itemIds.map((id, i) => r.slots[i]?.lines.find((l) => l.itemId === id))
  const names = lines.map((l) => l?.name ?? '').join(' + ')
  const off = lines.reduce((s, l) => s + (l?.offSen ?? 0), 0)
  return [r.name, names, `−${formatSen(off)}`, ...(r.pointsCost > 0 ? [pointsWord(r.pointsCost)] : [])].join(' · ')
}

/** Bill action Reward (loyalty spec §5 "Staff (POS)", §6): pick a ready reward, the line for each of its slots
 *  (pre-selected when there is only one), then the member's six-digit code from their member sheet, or one the
 *  cashier sends to WhatsApp. Apply closes the dialog; a refusal keeps it open with the server's words. Until
 *  the bill's rewards are read the dialog says Loading… (or that the read failed, with Retry). A modal dialog:
 *  labelled by its title, Escape and ✕ close it, Tab stays inside. */
export default function RewardDialog({ billNo, load, onSend, onApply, onClose, now = systemNow }: {
  billNo: string
  load: () => Promise<BillRewards>
  onSend: (rewardId: string) => Promise<{ ok: true } | { ok: false; error: string }>
  onApply: (rewardId: string, itemIds: string[], code: string) => Promise<RewardResult>
  onClose: () => void
  now?: () => number
}) {
  const [read, setRead] = useState<Read>({ status: 'loading' })
  const [tryKey, setTryKey] = useState(0)
  const [s, setS] = useState<Step>({ step: 'pick' })
  const [code, setCode] = useState('')
  const [kept, setKept] = useState('')             // a right code typed for another reward: the next code step starts with it
  const [error, setError] = useState<string | null>(null)
  const [busyWhat, setBusyWhat] = useState<'send' | 'apply' | null>(null)
  const busy = busyWhat !== null
  const busyRef = useRef(false)                     // synchronous: a double tap never applies or sends twice
  const [sentAt, setSentAt] = useState<number | null>(null)
  const [tick, setTick] = useState(() => now())
  const panelRef = useRef<HTMLDivElement>(null)
  const codeRef = useRef<HTMLInputElement>(null)
  const titleId = useId()
  const loadRef = useRef(load)
  loadRef.current = load

  useEffect(() => {
    let live = true
    setRead({ status: 'loading' })
    loadRef.current().then(
      (data) => { if (live) setRead({ status: 'ok', data }) },
      () => { if (live) setRead({ status: 'error' }) },
    )
    return () => { live = false }
  }, [tryKey])

  // focus in on open; back to what had it on close
  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null
    panelRef.current?.focus()
    return () => { opener?.focus() }
  }, [])
  const close = () => { if (!busyRef.current) onClose() }
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Escape') { e.stopPropagation(); close(); return }
    if (e.key !== 'Tab' || !panelRef.current) return
    const items = Array.from(panelRef.current.querySelectorAll<HTMLElement>(FOCUSABLE))
    if (items.length === 0) { e.preventDefault(); return }
    const first = items[0], last = items[items.length - 1]
    const at = document.activeElement
    if (e.shiftKey && (at === first || at === panelRef.current)) { e.preventDefault(); last.focus() }
    else if (!e.shiftKey && at === last) { e.preventDefault(); first.focus() }
  }

  // the countdown for Send again; it stops at 0
  const wait = sentAt === null ? 0 : Math.max(0, SEND_AGAIN_SECONDS - Math.floor((tick - sentAt) / 1000))
  const counting = wait > 0
  useEffect(() => {
    if (sentAt === null || !counting) return
    const timer = setInterval(() => setTick(now()), 1000)
    return () => clearInterval(timer)
  }, [sentAt, counting, now])

  const toStep = (next: Step) => {
    setS(next); setError(null); setSentAt(null)
    if (next.step === 'code') { setCode(kept); setKept('') } else setCode('')
  }
  const pick = (r: BillRewardOption) => {
    const chosen = startLines(r)
    if (chosen.every((id): id is string => id !== null)) toStep({ step: 'code', reward: r, itemIds: chosen })
    else toStep({ step: 'lines', reward: r, chosen })
  }

  const send = async () => {
    if (s.step !== 'code' || busyRef.current || wait > 0) return
    busyRef.current = true; setBusyWhat('send'); setError(null)
    try {
      const r = await onSend(s.reward.id)
      if (!r.ok) { setError(r.error); setSentAt(null); return }
      const t = now()
      setSentAt(t); setTick(t)
    } catch (e) {
      setError(msg(e)); setSentAt(null)
    } finally { busyRef.current = false; setBusyWhat(null) }
  }
  const apply = async () => {
    if (s.step !== 'code' || busyRef.current || code.length !== CODE_LENGTH) return
    busyRef.current = true; setBusyWhat('apply'); setError(null)
    let r: RewardResult
    try {
      r = await onApply(s.reward.id, s.itemIds, code)
    } catch (e) {
      busyRef.current = false; setBusyWhat(null)
      setError(msg(e)); codeRef.current?.focus()
      return
    }
    if (r.ok) { busyRef.current = false; onClose(); return }      // applied: nothing half-done stays on screen
    busyRef.current = false; setBusyWhat(null)
    if (isCodeRefusal(r.error)) {
      setError(r.error); setCode('')
      codeRef.current?.focus()                                     // ready for the next try or a paste
      return
    }
    // the bill, the member or the reward changed underneath, or the code is for another reward: read them again and
    // pick again, with the sentence (a code for another reward is kept for it)
    const typed = code
    toStep({ step: 'pick' }); setError(r.error); setTryKey((k) => k + 1)
    setKept(isOtherRewardCode(r.error) ? typed : '')
  }

  const btn = 'min-h-12 rounded-xl font-medium disabled:opacity-40'
  const data = read.status === 'ok' ? read.data : null
  const member = data?.member ?? null
  const rewards = data ? [...data.rewards].sort((a, b) => (a.kind === 'birthday' ? 0 : 1) - (b.kind === 'birthday' ? 0 : 1)) : []
  const blocked = data ? (!data.enabled ? REWARDS_OFF : !member ? ADD_MEMBER_FIRST : rewards.length === 0 ? NO_REWARDS : null) : null

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" onClick={close}>
      <div ref={panelRef} role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1} onKeyDown={onKeyDown}
        className="relative max-h-[90vh] w-full max-w-md overflow-y-auto rounded-2xl bg-card p-5 shadow-card outline-none"
        onClick={(e) => e.stopPropagation()}>
        <button type="button" onClick={close} disabled={busy} aria-label="Close"
          className="absolute right-2 top-2 flex h-10 w-10 items-center justify-center rounded-full text-xl text-brown-muted hover:bg-brown-track disabled:opacity-40">✕</button>
        <div className="flex items-baseline justify-between pr-10">
          <h2 id={titleId} className="text-lg font-semibold text-brown-dark">Reward</h2>
          <span className="text-sm text-brown-muted">Bill {billNo}</span>
        </div>
        {member && <p className="mt-1 text-sm text-brown-muted">{memberLine(member.phone)} · {pointsWord(member.points)}</p>}
        {error && s.step === 'pick' && <p role="alert" className="mt-3 rounded bg-red-50 p-2 text-sm text-red-700">{error}</p>}

        {!data ? (
          <>
            {read.status === 'error'
              ? <p role="alert" className="mt-4 rounded bg-red-50 p-2 text-sm text-red-700">{REWARD_READ_FAILED}</p>
              : <p role="status" className="mt-4 text-base text-brown-muted">{REWARD_LOADING}</p>}
            <div className="mt-5 grid grid-cols-2 gap-2">
              <button type="button" onClick={onClose} className={`${btn} border border-border-mid text-brown-dark`}>Cancel</button>
              <button type="button" disabled={read.status !== 'error'} onClick={() => setTryKey((k) => k + 1)}
                className={`${btn} bg-brown-btn text-white hover:bg-brown-btn-hover`}>Retry</button>
            </div>
          </>
        ) : blocked ? (
          <>
            <p className="mt-4 text-base text-brown-dark">{blocked}</p>
            <button type="button" onClick={onClose} className={`${btn} mt-5 w-full border border-border-mid text-brown-dark`}>Close</button>
          </>
        ) : s.step === 'pick' ? (
          <>
            <ul className="mt-4 space-y-2">
              {rewards.map((r) => {
                const why = whyNot(r, data.applied)
                return (
                  <li key={r.id}>
                    <button type="button" disabled={why !== null} onClick={() => pick(r)}
                      className="flex min-h-14 w-full items-center justify-between gap-3 rounded-xl border border-border-mid px-4 py-2 text-left disabled:opacity-40">
                      <span className="font-medium text-brown-dark">{r.name}</span>
                      <span className="text-right text-sm text-brown-muted">
                        {why ?? (r.kind === 'birthday' ? 'With any purchase' : pointsWord(r.pointsCost))}
                      </span>
                    </button>
                  </li>
                )
              })}
            </ul>
            <button type="button" onClick={onClose} className={`${btn} mt-5 w-full border border-border-mid text-brown-dark`}>Cancel</button>
          </>
        ) : s.step === 'lines' ? (
          <>
            <p className="mt-4 font-medium text-brown-dark">{s.reward.name}</p>
            {s.reward.slots.map((slot, i) => (
              <div key={slot.slotNo} role="radiogroup" aria-label={slot.label} className="mt-3">
                <p className="text-sm font-medium text-brown-muted">{slot.label}</p>
                <div className="mt-1 space-y-1">
                  {slot.lines.map((l) => {
                    const elsewhere = s.chosen.some((c, k) => k !== i && c === l.itemId)
                    return (
                      <label key={l.itemId}
                        className={`flex min-h-12 items-center gap-3 rounded-xl border px-4 ${s.chosen[i] === l.itemId ? 'border-brown-btn' : 'border-border-mid'} ${elsewhere ? 'opacity-40' : ''}`}>
                        <input type="radio" name={`reward-slot-${slot.slotNo}`} checked={s.chosen[i] === l.itemId} disabled={elsewhere}
                          onChange={() => setS({ ...s, chosen: s.chosen.map((c, k) => (k === i ? l.itemId : c)) })} />
                        <span className="text-brown-dark">{l.name} · {formatSen(l.unitPriceSen)}</span>
                      </label>
                    )
                  })}
                </div>
              </div>
            ))}
            <div className="mt-5 grid grid-cols-2 gap-2">
              <button type="button" onClick={() => toStep({ step: 'pick' })} className={`${btn} border border-border-mid text-brown-dark`}>Back</button>
              <button type="button" disabled={s.chosen.some((c) => c === null)}
                onClick={() => { const ids = s.chosen; if (ids.every((id): id is string => id !== null)) toStep({ step: 'code', reward: s.reward, itemIds: ids }) }}
                className={`${btn} bg-brown-btn text-white hover:bg-brown-btn-hover`}>Next</button>
            </div>
          </>
        ) : (
          <>
            <p className="mt-4 text-base text-brown-dark">{summary(s.reward, s.itemIds)}</p>
            <p className="mt-4 text-sm font-medium text-brown-dark">Enter the member's code</p>
            <CodeBoxes className="mt-2" inputRef={codeRef} value={code} readOnly={busy}
              onChange={(v) => { setCode(v); setError(null) }} />
            <button type="button" onClick={() => void send()} disabled={busy || wait > 0}
              className={`${btn} mt-3 w-full border border-border-mid text-brown-dark`}>
              {busyWhat === 'send' ? 'Sending…' : sentAt === null ? 'Send code to WhatsApp' : wait > 0 ? `Send again in ${wait}s` : 'Send again'}
            </button>
            {sentAt !== null && member && <p role="status" className="mt-2 text-sm text-brown-muted">Sent to {formatPhone(member.phone)}.</p>}
            {error && <p role="alert" className="mt-3 rounded bg-red-50 p-2 text-sm text-red-700">{error}</p>}
            <div className="mt-5 grid grid-cols-2 gap-2">
              <button type="button" disabled={busy} onClick={() => { setKept(''); toStep({ step: 'pick' }) }}
                className={`${btn} border border-border-mid text-brown-dark`}>Back</button>
              <button type="button" disabled={busy || code.length !== CODE_LENGTH} onClick={() => void apply()}
                className={`${btn} bg-brown-btn text-white hover:bg-brown-btn-hover`}>{busyWhat === 'apply' ? 'Applying…' : 'Apply'}</button>
            </div>
          </>
        )}
      </div>
    </div>
  )
}
