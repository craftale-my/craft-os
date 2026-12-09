import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { cancelOccurrence, deleteEvent, moveOccurrence } from './api'
import { fmtDay } from './dates'
import { LAYERS, layerColor, timeLabel } from './layers'
import type { CalendarEvent, CalendarItem, Repeat } from './types'

const inputCls =
  'w-full border border-[#D4C5B0] rounded-lg px-3 py-2 text-sm text-brown-dark bg-white focus:outline-none focus:border-[#C4813A]'
const labelCls = 'block text-xs font-semibold text-brown-btn mb-1'
const actionCls = 'px-3 py-2 rounded-xl border border-[#D4C5B0] text-sm text-brown-btn font-medium hover:bg-[#F5EDE0] disabled:opacity-60'
const dangerCls = 'px-3 py-2 rounded-xl border border-[#E3C4B8] text-sm text-[#9E4A30] font-medium hover:bg-[#FBEEE9] disabled:opacity-60'

const REPEAT_TEXT: Record<Exclude<Repeat, 'none'>, string> = {
  weekly: 'Repeats every week',
  biweekly: 'Repeats every 2 weeks',
  monthly: 'Repeats every month',
}

/** Detail of one calendar item. For a meeting or outlet event, someone with
 *  manage_calendar also gets the edit actions. */
export function ItemDetailModal({ item, canManage, onClose, onEdit, onChanged }: {
  item: CalendarItem
  canManage: boolean
  onClose: () => void
  onEdit: (event: CalendarEvent) => void
  onChanged: () => void
}) {
  const ev = item.event
  const repeating = !!ev && ev.repeat_rule !== 'none'
  const occurrenceDate = item.occurrenceDate ?? item.date

  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [moving, setMoving] = useState(false)
  const [moveTo, setMoveTo] = useState(item.date)
  // Pre-fill the times only when this occurrence already has its own; otherwise
  // empty means "keep the usual ones" and no override is stored.
  const hasOwnTimes = !!item.ownTimes
  const [moveStart, setMoveStart] = useState(hasOwnTimes ? item.time ?? '' : '')
  const [moveEnd, setMoveEnd] = useState(hasOwnTimes ? item.endTime ?? '' : '')

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [onClose])

  async function run(write: () => Promise<{ ok: true } | { ok: false; reason: string }>) {
    setBusy(true)
    setError('')
    let outcome: { ok: true } | { ok: false; reason: string }
    try {
      outcome = await write()
    } catch {
      outcome = { ok: false, reason: 'please check your connection and try again.' }
    } finally {
      setBusy(false)
    }
    if (!outcome.ok) { setError(`Couldn't save: ${outcome.reason}`); return }
    onChanged()
  }

  function cancelThis() {
    if (!ev) return
    if (!window.confirm(`Cancel ${ev.title} on ${fmtDay(item.date)}? The other dates stay.`)) return
    void run(() => cancelOccurrence(ev.id, occurrenceDate))
  }

  function saveMove() {
    if (!ev) return
    if (!moveTo) { setError('New date is required.'); return }
    if (moveEnd && !moveStart) { setError('Start time is required when there is an end time.'); return }
    if (moveStart && moveEnd && moveEnd <= moveStart) { setError('End time must be after the start time.'); return }
    if (moveTo === occurrenceDate && !moveStart) { setError('Pick a different date or time.'); return }
    void run(() => moveOccurrence(ev.id, occurrenceDate, moveTo, moveStart || null, moveStart ? moveEnd || null : null))
  }

  function remove() {
    if (!ev) return
    const what = repeating ? `Delete every date of ${ev.title}? This cannot be undone.` : `Delete ${ev.title}? This cannot be undone.`
    if (!window.confirm(what)) return
    void run(() => deleteEvent(ev.id))
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
      <div role="dialog" aria-modal="true" aria-labelledby="item-detail-heading" className="bg-canvas rounded-2xl shadow-xl w-full max-w-md max-h-[90vh] overflow-y-auto">
        <div className="flex items-start justify-between gap-3 px-6 pt-5 pb-4 border-b border-[#E8DDD0]">
          <div className="min-w-0">
            <p className="flex items-center gap-1.5 text-xs font-semibold text-brown-muted mb-1">
              <span className="w-2 h-2 rounded-full" style={{ backgroundColor: layerColor(item.layer) }} />
              {LAYERS.find(l => l.key === item.layer)?.label}
            </p>
            <h2 id="item-detail-heading" className="font-bold text-brown-dark text-lg break-words">{item.title}</h2>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="text-brown-faint hover:text-brown-dark text-xl leading-none">✕</button>
        </div>

        <div className="px-6 py-5 space-y-3">
          {error && <p role="alert" className="text-xs text-red-600 bg-red-50 rounded-lg px-3 py-2">{error}</p>}

          <div className="text-sm text-brown-dark space-y-1">
            <p>{fmtDay(item.date)}</p>
            <p className="text-brown-muted">{timeLabel(item)}</p>
            {item.moved && item.occurrenceDate && <p className="text-xs text-brown-faint">Moved from {fmtDay(item.occurrenceDate)}</p>}
            {ev && !repeating && ev.ends_on && <p className="text-xs text-brown-faint">{fmtDay(ev.starts_on)} to {fmtDay(ev.ends_on)}</p>}
            {ev && ev.repeat_rule !== 'none' && (
              <p className="text-xs text-brown-faint">
                {REPEAT_TEXT[ev.repeat_rule]}{ev.repeat_until ? ` until ${fmtDay(ev.repeat_until)}` : ''}
              </p>
            )}
          </div>

          {item.detail && <p className="text-sm text-brown-dark">{item.detail}</p>}
          {ev?.location && (
            <div>
              <p className={labelCls}>Location</p>
              <p className="text-sm text-brown-dark break-words">{ev.location}</p>
            </div>
          )}
          {ev?.notes && (
            <div>
              <p className={labelCls}>Notes</p>
              <p className="text-sm text-brown-dark whitespace-pre-wrap break-words">{ev.notes}</p>
            </div>
          )}

          {item.link && (
            <Link to={item.link} className="inline-block text-sm font-semibold text-[#C4813A] hover:underline">
              {item.layer === 'project_due' ? 'Open project' : 'Open in Tasks'}
            </Link>
          )}

          {ev && canManage && moving && (
            <div className="border border-[#D4C5B0] rounded-lg bg-white p-3 space-y-3">
              <div>
                <label htmlFor="mv-date" className={labelCls}>New date</label>
                <input id="mv-date" type="date" className={inputCls} value={moveTo} onChange={e => setMoveTo(e.target.value)} />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="mv-start" className={labelCls}>Start time</label>
                  <input id="mv-start" type="time" className={inputCls} value={moveStart} onChange={e => setMoveStart(e.target.value)} />
                </div>
                <div>
                  <label htmlFor="mv-end" className={labelCls}>End time (optional)</label>
                  <input id="mv-end" type="time" className={inputCls} value={moveEnd} onChange={e => setMoveEnd(e.target.value)} />
                </div>
              </div>
              <p className="text-xs text-brown-faint">Leave the times empty to keep the usual ones.</p>
              <div className="flex gap-2">
                <button type="button" onClick={() => { setError(''); setMoving(false) }} className={actionCls}>Back</button>
                <button type="button" onClick={saveMove} disabled={busy} className="px-3 py-2 rounded-xl bg-[#C4813A] text-white text-sm font-semibold hover:bg-[#A86C2C] disabled:opacity-60">
                  Save move
                </button>
              </div>
            </div>
          )}

          {ev && canManage && !moving && (
            <div className="flex flex-wrap gap-2 pt-2 border-t border-[#E8DDD0]">
              {repeating ? (
                <>
                  <button type="button" onClick={cancelThis} disabled={busy} className={actionCls}>Cancel this one</button>
                  <button type="button" onClick={() => { setError(''); setMoving(true) }} disabled={busy} className={actionCls}>Move this one</button>
                  <button type="button" onClick={() => onEdit(ev)} disabled={busy} className={actionCls}>Edit series</button>
                  <button type="button" onClick={remove} disabled={busy} className={dangerCls}>Delete series</button>
                </>
              ) : (
                <>
                  <button type="button" onClick={() => onEdit(ev)} disabled={busy} className={actionCls}>Edit</button>
                  <button type="button" onClick={remove} disabled={busy} className={dangerCls}>Delete</button>
                </>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
