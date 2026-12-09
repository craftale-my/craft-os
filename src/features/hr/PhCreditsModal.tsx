import { useEffect, useState } from 'react'
import { supabase } from '../../shared/lib/supabase'
import type { Staff, PhReplacement } from '../../shared/types'
import { isAutoPhCredit } from '../../shared/types'

const inputCls = 'w-full px-3 py-2 rounded-lg border border-[#D4C5B0] bg-white text-sm text-brown-dark focus:outline-none focus:ring-2 focus:ring-[#C4813A40]'

function fmtDate(ds: string): string {
  return new Date(`${ds.slice(0, 10)}T00:00:00`).toLocaleDateString('en-MY', { day: 'numeric', month: 'short', year: 'numeric' })
}

function creditTitle(c: PhReplacement): string {
  return c.reason?.trim() || 'Granted by a manager'
}

/** One staff member's available PH credits. A manager can remove one that
 *  should not have been granted; the row is kept as 'removed' with the reason,
 *  so the nightly grant does not hand it out again. */
export function PhCreditsModal({ staff, canRemove, onClose, onChanged }: {
  staff: Pick<Staff, 'id' | 'name'>
  canRemove: boolean
  onClose: () => void
  /** Called after a credit was removed, so the caller can refresh its counts. */
  onChanged: () => void
}) {
  const [credits, setCredits] = useState<PhReplacement[] | null>(null)
  const [loadError, setLoadError] = useState('')
  const [targetId, setTargetId] = useState<string | null>(null)
  const [reason, setReason] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  async function load() {
    const { data, error: err } = await supabase
      .from('ph_replacements').select('*')
      .eq('staff_id', staff.id).eq('status', 'available')
      .order('expires_at')
    if (err) { setLoadError(`Couldn't load PH credits: ${err.message}`); setCredits([]); return }
    setLoadError('')
    setCredits((data as PhReplacement[]) ?? [])
  }
  useEffect(() => { load() }, [staff.id])

  function startRemove(id: string) {
    setTargetId(id)
    setReason('')
    setError('')
  }

  async function confirmRemove() {
    if (!targetId) return
    if (!reason.trim()) { setError('Give a reason.'); return }
    setSaving(true)
    setError('')
    const { error: err } = await supabase.rpc('remove_ph_credit', { p_id: targetId, p_reason: reason.trim() })
    setSaving(false)
    if (err) { setError(err.message); return }
    setTargetId(null)
    await load()
    onChanged()
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
      <div className="bg-canvas rounded-2xl shadow-xl w-full max-w-md max-h-[85vh] flex flex-col">
        <div className="flex items-center justify-between px-6 pt-5 pb-4 border-b border-[#E8DDD0]">
          <div>
            <h2 className="font-bold text-brown-dark text-lg">PH credits</h2>
            <p className="text-xs text-brown-faint">{staff.name}</p>
          </div>
          <button onClick={onClose} aria-label="Close" className="text-brown-faint hover:text-brown-dark text-xl leading-none">✕</button>
        </div>
        <div className="px-6 py-5 space-y-2 overflow-y-auto">
          {loadError && <p className="text-xs text-red-600 bg-red-50 rounded-lg px-3 py-2">{loadError}</p>}
          {credits === null && <p className="text-sm text-brown-faint">Loading…</p>}
          {credits !== null && !loadError && credits.length === 0 && (
            <p className="text-sm text-brown-faint">No PH credits available.</p>
          )}
          {credits?.map(c => (
            <div key={c.id} className="bg-white rounded-xl border border-[#E8DDD0] px-3 py-2.5">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-brown-dark">
                    {creditTitle(c)}
                    {isAutoPhCredit(c) && (
                      <span className="ml-1.5 px-1 rounded bg-[#7B5EA815] text-[#7B5EA8] text-[10px] font-semibold align-middle">Auto</span>
                    )}
                  </p>
                  <p className="text-xs text-brown-faint">1 day · expires {fmtDate(c.expires_at)}</p>
                </div>
                {canRemove && targetId !== c.id && (
                  <button
                    onClick={() => startRemove(c.id)}
                    aria-label={`Remove ${creditTitle(c)}`}
                    className="text-xs font-semibold text-[#9E4A30] hover:underline shrink-0"
                  >
                    Remove
                  </button>
                )}
              </div>
              {targetId === c.id && (
                <div className="mt-2.5 space-y-2">
                  {error && <p className="text-xs text-red-600 bg-red-50 rounded-lg px-3 py-2">{error}</p>}
                  <input
                    type="text"
                    aria-label="Reason for removing"
                    className={inputCls}
                    placeholder="Why is this credit being removed?"
                    value={reason}
                    onChange={e => setReason(e.target.value)}
                  />
                  <p className="text-[11px] text-brown-faint">The staff member loses this day. It cannot be undone here.</p>
                  <div className="flex gap-2">
                    <button
                      onClick={() => setTargetId(null)}
                      className="flex-1 py-2 rounded-xl border border-[#D4C5B0] text-xs text-brown-medium font-medium hover:bg-[#F5EDE0]"
                    >
                      Keep it
                    </button>
                    <button
                      onClick={confirmRemove}
                      disabled={saving}
                      className="flex-1 py-2 rounded-xl bg-[#9E4A30] text-white text-xs font-semibold hover:bg-[#853C26] disabled:opacity-60"
                    >
                      {saving ? 'Removing...' : 'Remove credit'}
                    </button>
                  </div>
                </div>
              )}
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}
