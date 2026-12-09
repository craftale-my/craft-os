/** The member's redeem code on the member sheet (spec 2026-12-09-loyalty-rewards-design.md §5 Code screen, §6): six
 *  digits in large type for the member to read or show to the cashier, a countdown from 5:00, Cancel. At 0:00 the
 *  code goes and `Get a new code` asks for another. No points move here: the cashier's apply moves them. */
import { useEffect, useState } from 'react'
import type { RedeemStart } from './memberApi'
import { clock, codeSecondsLeft } from './rewards'

const systemNow = () => Date.now()

export default function RedeemCode({ start, onCancel, onNew, now = systemNow, busy = false, titleId }: {
  start: RedeemStart & { ok: true }
  onCancel: () => void
  onNew: () => void
  /** injectable clock for the countdown */
  now?: () => number
  /** a new code is on its way */
  busy?: boolean
  /** the sheet's dialog is labelled by this heading */
  titleId?: string
}) {
  // when this code arrived on the phone (a new code resets it)
  const [got, setGot] = useState(() => ({ start, at: now() }))
  let at = got.at
  if (got.start !== start) { at = now(); setGot({ start, at }) }
  const [tick, setTick] = useState(() => now())
  const left = codeSecondsLeft(start.expiresAt, at, Math.max(tick, at))
  const expired = left === 0

  useEffect(() => {
    if (expired) return
    const timer = setInterval(() => setTick(now()), 1000)
    return () => clearInterval(timer)
  }, [expired, now])

  const shown = `${start.code.slice(0, 3)} ${start.code.slice(3)}`
  return (
    <div className="text-center">
      <h2 id={titleId} className="px-10 text-lg font-semibold text-brown-dark">Show the cashier</h2>
      <p className="mt-3 text-[17px] font-semibold text-brown-dark">{start.rewardName}</p>
      <p className="mt-0.5 text-sm text-brown-muted">{start.pointsCost > 0 ? `${start.pointsCost} pts will be used` : 'Free'}</p>
      {expired ? (
        <>
          <p role="alert" className="mt-6 text-base font-semibold text-brown-dark">This code has expired.</p>
          <button type="button" onClick={onNew} disabled={busy}
            className="mt-4 w-full rounded-xl bg-brown-btn py-3 text-white hover:bg-brown-btn-hover disabled:opacity-40">Get a new code</button>
        </>
      ) : (
        <>
          <p role="img" aria-label={`Code ${start.code.split('').join(' ')}`}
            className="type-condensed mt-4 whitespace-nowrap text-[56px] font-bold leading-none tabular-nums tracking-[0.08em] text-brown-dark">{shown}</p>
          <p role="timer" className="mt-3 text-lg font-semibold tabular-nums text-brown-dark">{clock(left)}</p>
          <p className="mt-1 text-sm text-brown-muted">One use only.</p>
        </>
      )}
      <button type="button" onClick={onCancel} disabled={busy} className="mt-4 w-full rounded-xl border border-border py-3 disabled:opacity-40">Cancel</button>
      <p className="mt-3 text-sm text-brown-muted">Points are only taken when the cashier confirms.</p>
    </div>
  )
}
