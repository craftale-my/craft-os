import { useEffect, useState } from 'react'
import type { WriteOutcome } from '../../shared/lib/db-write'
import type { BranchRow } from '../../shared/lib/branches'
import { restoreOccurrence, saveEvent } from './api'
import { fmtDay } from './dates'
import { blankInput, inputFromEvent, toPayload, validateInput } from './eventForm'
import type { EventInput } from './eventForm'
import type { CalendarEvent, EventException, EventKind, Repeat } from './types'

const inputCls =
  'w-full border border-[#D4C5B0] rounded-lg px-3 py-2 text-sm text-brown-dark bg-white focus:outline-none focus:border-[#C4813A]'
const labelCls = 'block text-xs font-semibold text-brown-btn mb-1'

const REPEATS: { value: Repeat; label: string }[] = [
  { value: 'none', label: 'Does not repeat' },
  { value: 'weekly', label: 'Every week' },
  { value: 'biweekly', label: 'Every 2 weeks' },
  { value: 'monthly', label: 'Every month' },
]

/** Add (event null) or edit a meeting / outlet event. For a repeating event
 *  the edit changes the whole series, and its cancelled or moved dates are
 *  listed so one can be put back. */
export function EventFormModal({ event, defaultDate, branches, exceptions, onClose, onSaved }: {
  event: CalendarEvent | null
  defaultDate: string
  branches: BranchRow[]
  exceptions: EventException[]
  onClose: () => void
  onSaved: () => void
}) {
  const [input, setInput] = useState<EventInput>(() => (event ? inputFromEvent(event) : blankInput(defaultDate)))
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  const set = <K extends keyof EventInput>(key: K, value: EventInput[K]) => setInput(i => ({ ...i, [key]: value }))
  const outlets = branches.filter(b => b.is_active !== false || b.id === input.branchId)
  const changed = event ? exceptions.filter(x => x.event_id === event.id).sort((a, b) => a.occurrence_date.localeCompare(b.occurrence_date)) : []
  const heading = !event ? 'Add event' : event.repeat_rule === 'none' ? 'Edit event' : 'Edit series'

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [onClose])

  async function save() {
    if (saving) return
    const problem = validateInput(input)
    if (problem) { setError(problem); return }
    setSaving(true)
    setError('')
    let outcome: WriteOutcome
    try {
      outcome = await saveEvent(event?.id ?? null, toPayload(input))
    } catch {
      outcome = { ok: false, reason: 'please check your connection and try again.' }
    } finally {
      setSaving(false)
    }
    if (!outcome.ok) { setError(`Couldn't save: ${outcome.reason}`); return }
    onSaved()
  }

  async function restore(x: EventException) {
    if (saving) return
    setSaving(true)
    setError('')
    let outcome: WriteOutcome
    try {
      outcome = await restoreOccurrence(x.event_id, x.occurrence_date)
    } catch {
      outcome = { ok: false, reason: 'please check your connection and try again.' }
    } finally {
      setSaving(false)
    }
    if (!outcome.ok) { setError(`Couldn't restore: ${outcome.reason}`); return }
    onSaved()
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
      <div role="dialog" aria-modal="true" aria-labelledby="ce-heading" className="bg-canvas rounded-2xl shadow-xl w-full max-w-md max-h-[90vh] overflow-y-auto">
        <div className="flex items-center justify-between px-6 pt-5 pb-4 border-b border-[#E8DDD0]">
          <h2 id="ce-heading" className="font-bold text-brown-dark text-lg">{heading}</h2>
          <button type="button" onClick={onClose} aria-label="Close" className="text-brown-faint hover:text-brown-dark text-xl leading-none">✕</button>
        </div>
        <div className="px-6 py-5 space-y-4">
          {error && <p role="alert" className="text-xs text-red-600 bg-red-50 rounded-lg px-3 py-2">{error}</p>}

          <div>
            <label htmlFor="ce-title" className={labelCls}>Title</label>
            <input id="ce-title" type="text" className={inputCls} placeholder="e.g. Operation Hit Meeting" value={input.title}
              onChange={e => set('title', e.target.value)} />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="ce-kind" className={labelCls}>Type</label>
              <select id="ce-kind" className={inputCls} value={input.kind} onChange={e => set('kind', e.target.value as EventKind)}>
                <option value="meeting">Meeting</option>
                <option value="outlet_event">Outlet Event</option>
              </select>
            </div>
            <div>
              <label htmlFor="ce-outlet" className={labelCls}>Outlet</label>
              <select id="ce-outlet" className={inputCls} value={input.branchId} onChange={e => set('branchId', e.target.value)}>
                <option value="">All outlets</option>
                {outlets.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="ce-date" className={labelCls}>Date</label>
              <input id="ce-date" type="date" className={inputCls} value={input.date} onChange={e => set('date', e.target.value)} />
            </div>
            {input.repeat === 'none' && (
              <div>
                <label htmlFor="ce-end-date" className={labelCls}>End date (optional)</label>
                <input id="ce-end-date" type="date" className={inputCls} value={input.endDate} min={input.date}
                  onChange={e => set('endDate', e.target.value)} />
              </div>
            )}
          </div>

          <label className="flex items-center gap-2 text-sm text-brown-dark cursor-pointer">
            <input type="checkbox" checked={input.allDay} onChange={e => set('allDay', e.target.checked)} />
            All day
          </label>

          {!input.allDay && (
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="ce-start" className={labelCls}>Start time</label>
                <input id="ce-start" type="time" className={inputCls} value={input.startTime} onChange={e => set('startTime', e.target.value)} />
              </div>
              <div>
                <label htmlFor="ce-end" className={labelCls}>End time (optional)</label>
                <input id="ce-end" type="time" className={inputCls} value={input.endTime} onChange={e => set('endTime', e.target.value)} />
              </div>
            </div>
          )}

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="ce-repeat" className={labelCls}>Repeat</label>
              <select id="ce-repeat" className={inputCls} value={input.repeat} onChange={e => set('repeat', e.target.value as Repeat)}>
                {REPEATS.map(r => <option key={r.value} value={r.value}>{r.label}</option>)}
              </select>
            </div>
            {input.repeat !== 'none' && (
              <div>
                <label htmlFor="ce-until" className={labelCls}>Repeat until (optional)</label>
                <input id="ce-until" type="date" className={inputCls} value={input.repeatUntil} min={input.date}
                  onChange={e => set('repeatUntil', e.target.value)} />
              </div>
            )}
          </div>

          <div>
            <label htmlFor="ce-location" className={labelCls}>Location (optional)</label>
            <input id="ce-location" type="text" className={inputCls} value={input.location} onChange={e => set('location', e.target.value)} />
          </div>
          <div>
            <label htmlFor="ce-notes" className={labelCls}>Notes (optional)</label>
            <textarea id="ce-notes" rows={3} className={inputCls} value={input.notes} onChange={e => set('notes', e.target.value)} />
          </div>

          {changed.length > 0 && (
            <div>
              <p className={labelCls}>Changed dates</p>
              <div className="border border-[#D4C5B0] rounded-lg divide-y divide-[#F0E8DC] bg-white">
                {changed.map(x => (
                  <div key={x.occurrence_date} className="flex items-center justify-between gap-3 px-3 py-2">
                    <span className="text-sm text-brown-dark">
                      {fmtDay(x.occurrence_date)} · {x.is_cancelled || !x.moved_to ? 'cancelled' : `moved to ${fmtDay(x.moved_to)}`}
                    </span>
                    <button type="button" onClick={() => restore(x)} disabled={saving} aria-label={`Restore ${fmtDay(x.occurrence_date)}`}
                      className="text-xs font-semibold text-[#C4813A] hover:underline shrink-0">
                      Restore
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="flex gap-3 pt-1">
            <button type="button" onClick={onClose} className="flex-1 py-2.5 rounded-xl border border-[#D4C5B0] text-sm text-brown-btn font-medium hover:bg-[#F5EDE0]">
              Cancel
            </button>
            <button type="button" onClick={save} disabled={saving} className="flex-1 py-2.5 rounded-xl bg-[#C4813A] text-white text-sm font-semibold hover:bg-[#A86C2C] disabled:opacity-60">
              {saving ? 'Saving...' : 'Save'}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
