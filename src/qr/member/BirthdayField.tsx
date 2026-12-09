/** The member's birthday, day and month, set once from the member sheet (spec 2026-12-09-loyalty-rewards-design.md
 *  §4 Birthday, §5 Rewards list); only the owner can change it afterwards. */
import { useRef, useState } from 'react'
import { MONTHS } from './rewards'

export type BirthdaySave = (day: number, month: number) => Promise<{ ok: true } | { ok: false; reason: string }>

export const ALREADY_SET_TEXT = 'Your birthday is already set. Ask our staff to change it.'
const REASON_TEXT: Record<string, string> = {
  invalid: 'That date does not exist.',
  already_set: ALREADY_SET_TEXT,
}
const NO_CONNECTION = 'No connection. Try again.'
const SELECT = 'mt-1 block h-11 w-full rounded-lg border border-border bg-card px-2 text-base text-brown-dark'

export default function BirthdayField({ onSave, onCancel }: { onSave: BirthdaySave; onCancel: () => void }) {
  const [day, setDay] = useState('')
  const [month, setMonth] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const busyRef = useRef(false)

  const save = async () => {
    if (busyRef.current || !day || !month) return
    busyRef.current = true; setBusy(true); setError(null)
    try {
      const r = await onSave(Number(day), Number(month))
      if (!r.ok) setError(REASON_TEXT[r.reason] ?? NO_CONNECTION)
    } catch { setError(NO_CONNECTION) } finally { busyRef.current = false; setBusy(false) }
  }

  return (
    <div className="rounded-xl bg-cream p-3">
      <div className="grid grid-cols-[1fr_2fr] gap-2">
        <label className="block text-sm text-brown-dark">Day
          <select value={day} onChange={(e) => { setDay(e.target.value); setError(null) }} disabled={busy} className={SELECT}>
            <option value="">—</option>
            {Array.from({ length: 31 }, (_, i) => <option key={i} value={String(i + 1)}>{i + 1}</option>)}
          </select>
        </label>
        <label className="block text-sm text-brown-dark">Month
          <select value={month} onChange={(e) => { setMonth(e.target.value); setError(null) }} disabled={busy} className={SELECT}>
            <option value="">—</option>
            {MONTHS.map((m, i) => <option key={m} value={String(i + 1)}>{m}</option>)}
          </select>
        </label>
      </div>
      <p className="mt-2 text-xs text-brown-muted">You can set this once.</p>
      {error && <p role="alert" className="mt-2 text-sm text-red-700">{error}</p>}
      <div className="mt-3 flex gap-2">
        <button type="button" onClick={onCancel} disabled={busy} className="flex-1 rounded-xl border border-border py-3 disabled:opacity-40">Cancel</button>
        <button type="button" onClick={() => void save()} disabled={busy || !day || !month}
          className="flex-[2] rounded-xl bg-brown-btn py-3 text-white hover:bg-brown-btn-hover disabled:opacity-40">Save</button>
      </div>
    </div>
  )
}
