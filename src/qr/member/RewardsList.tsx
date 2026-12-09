/** The member's rewards on the member sheet (spec 2026-12-09-loyalty-rewards-design.md §5 Rewards list): each reward
 *  with its points and one line of detail, `Ready` on those the balance covers (tappable), `22 more` on the others
 *  (not tappable); under BIRTHDAY the birthday dessert, when it comes, or `Add your birthday`. */
import { useState, type ReactNode } from 'react'
import type { MemberReward, MemberRewards } from './memberApi'
import { MONTHS, rewardDetail } from './rewards'
import BirthdayField, { ALREADY_SET_TEXT, type BirthdaySave } from './BirthdayField'

/** the month in Malaysia, 1–12 */
const malaysiaMonth = (ms: number) => Number(new Intl.DateTimeFormat('en-GB', { month: 'numeric', timeZone: 'Asia/Kuala_Lumpur' }).format(ms))
const systemNow = () => Date.now()

const ROW = 'flex min-h-14 w-full items-center gap-3 py-3 text-left'

function Row({ reward, cost, right }: { reward: { name: string; detail: string }; cost: string; right: ReactNode }) {
  return (
    <>
      <span className="type-condensed w-14 shrink-0 text-sm font-semibold tabular-nums text-brown-dark">{cost}</span>
      <span className="min-w-0 flex-1">
        <span className="block font-semibold text-brown-dark">{reward.name}</span>
        <span className="block text-sm text-brown-muted">{reward.detail}</span>
      </span>
      {right}
    </>
  )
}
const READY = <span className="shrink-0 rounded-full bg-brown-btn px-3 py-1 text-sm font-semibold text-white">Ready</span>

function RewardRow({ reward, busy, onPick }: { reward: MemberReward; busy: boolean; onPick: (r: MemberReward) => void }) {
  const cost = reward.pointsCost > 0 ? `${reward.pointsCost} pts` : 'Free'
  const text = { name: reward.name, detail: rewardDetail(reward) }
  if (!reward.ready) {
    return (
      <li className={`${ROW} opacity-70`}>
        <Row reward={text} cost={cost} right={<span className="shrink-0 text-sm text-brown-muted">{reward.missing} more</span>} />
      </li>
    )
  }
  return (
    <li>
      <button type="button" onClick={() => onPick(reward)} disabled={busy} className={`${ROW} disabled:opacity-40`}>
        <Row reward={text} cost={cost} right={READY} />
      </button>
    </li>
  )
}

export default function RewardsList({ rewards, onPick, onBirthday, busy = false, now = systemNow }: {
  rewards: MemberRewards
  onPick: (r: MemberReward) => void
  onBirthday: BirthdaySave
  /** a code is on its way: the ready rewards wait */
  busy?: boolean
  /** injectable clock: which month it is in Malaysia */
  now?: () => number
}) {
  const [adding, setAdding] = useState(false)
  // `already_set` reloads the list, which closes the field: the message stays on the birthday row
  const [note, setNote] = useState<string | null>(null)
  const points = rewards.rewards.filter((r) => r.kind === 'points')
  const dessert = rewards.rewards.find((r) => r.kind === 'birthday')
  const b = rewards.birthday
  const month = b.month !== null ? MONTHS[b.month - 1] : undefined

  let birthday: ReactNode = null
  if (!b.set) {
    birthday = adding
      ? <BirthdayField onSave={async (day, m) => {
          const r = await onBirthday(day, m)
          if (r.ok) setAdding(false); else if (r.reason === 'already_set') setNote(ALREADY_SET_TEXT)
          return r
        }} onCancel={() => setAdding(false)} />
      : <button type="button" onClick={() => setAdding(true)} className="min-h-11 font-medium text-brown-btn underline">Add your birthday</button>
  } else if (b.used) {
    birthday = <p className="py-2 text-sm text-brown-dark">Enjoyed this year</p>
  } else if (b.due && dessert) {
    birthday = <ul><RewardRow reward={dessert} busy={busy} onPick={onPick} /></ul>
  } else if (!b.due && month) {
    // set, not due, not used, in its own month: set during that month, so it starts next year (member_birthday_due)
    const nextYear = b.month === malaysiaMonth(now())
    birthday = (
      <p className="py-2">
        <span className="block font-semibold text-brown-dark">{nextYear ? `Free dessert in ${month} next year` : `Free dessert in ${month}`}</span>
        <span className="block text-sm text-brown-muted">With any purchase</span>
      </p>
    )
  }

  return (
    <div>
      {points.length > 0 ? (
        <ul aria-label="Rewards" className="divide-y divide-border">
          {points.map((r) => <RewardRow key={r.id} reward={r} busy={busy} onPick={onPick} />)}
        </ul>
      ) : <p className="py-2 text-sm text-brown-muted">No rewards right now.</p>}
      {(birthday || (b.set && note)) && (
        <section className="mt-3 border-t border-border pt-3">
          <h3 className="type-eyebrow text-xs uppercase text-brown-muted">Birthday</h3>
          {birthday && <div className="mt-1">{birthday}</div>}
          {b.set && note && <p role="alert" className="mt-1 text-sm text-red-700">{note}</p>}
        </section>
      )}
    </div>
  )
}
