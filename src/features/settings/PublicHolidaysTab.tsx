import { useEffect, useState } from 'react'
import { supabase } from '../../shared/lib/supabase'
import { loadPublicHolidays } from '../../shared/lib/public-holidays'
import { writeOutcome } from '../../shared/lib/db-write'
import type { Branch, PublicHoliday } from '../../shared/types'

const HAS_CREDITS = 'This holiday has already granted PH credits.'

const inputCls =
  'w-full border border-[#D4C5B0] rounded-lg px-3 py-2 text-sm text-brown-dark bg-white focus:outline-none focus:border-[#C4813A]'
const labelCls = 'block text-xs font-semibold text-brown-medium mb-1'

type Draft = { id: string | null; date: string; name: string; branchIds: string[] }

function fmtDate(ds: string): string {
  return new Date(`${ds}T00:00:00`).toLocaleDateString('en-MY', { weekday: 'short', day: 'numeric', month: 'short' })
}

/** Public holiday calendar: which dates are holidays, and for which outlets. */
export function PublicHolidaysTab({ branches, canEdit }: { branches: Branch[]; canEdit: boolean }) {
  const outlets = branches.filter(b => b.is_active)
  const [year, setYear] = useState(() => new Date().getFullYear())
  const [holidays, setHolidays] = useState<PublicHoliday[] | null>(null)
  const [draft, setDraft] = useState<Draft | null>(null)
  const [saving, setSaving] = useState(false)
  const [formError, setFormError] = useState('')
  const [listError, setListError] = useState('')

  const [reloadKey, setReloadKey] = useState(0)
  const [loadFailed, setLoadFailed] = useState(false)

  function load() { setReloadKey(k => k + 1) }
  useEffect(() => { setHolidays(null); setLoadFailed(false) }, [year])
  useEffect(() => {
    let live = true
    loadPublicHolidays(`${year}-01-01`, `${year}-12-31`).then(list => {
      if (!live) return
      setLoadFailed(list === null)
      if (list !== null) setHolidays(list)
    })
    return () => { live = false }
  }, [year, reloadKey])

  function outletText(h: PublicHoliday): string {
    if (outlets.length > 0 && outlets.every(b => h.branch_ids.includes(b.id))) return 'All outlets'
    const names = branches.filter(b => h.branch_ids.includes(b.id)).map(b => b.name)
    return names.length ? names.join(', ') : '—'
  }

  function openNew() {
    setFormError('')
    setDraft({ id: null, date: '', name: '', branchIds: outlets.map(b => b.id) })
  }
  function openEdit(h: PublicHoliday) {
    setFormError('')
    setDraft({ id: h.id, date: h.date, name: h.name, branchIds: [...h.branch_ids] })
  }
  function toggleOutlet(id: string) {
    setDraft(d => d && ({
      ...d,
      branchIds: d.branchIds.includes(id) ? d.branchIds.filter(x => x !== id) : [...d.branchIds, id],
    }))
  }

  async function save() {
    if (!draft) return
    if (!draft.date || !draft.name.trim() || draft.branchIds.length === 0) {
      setFormError('Date, name and at least one outlet are required.')
      return
    }
    setSaving(true)
    setFormError('')
    const { error } = await supabase.rpc('save_public_holiday', {
      p_id: draft.id,
      p_date: draft.date,
      p_name: draft.name.trim(),
      p_branch_ids: draft.branchIds,
    })
    setSaving(false)
    if (error) {
      setFormError((error as { code?: string }).code === '23505'
        ? 'There is already a holiday on that date.'
        : error.message)
      return
    }
    setDraft(null)
    load()
  }

  async function remove(h: PublicHoliday) {
    if (!window.confirm(`Delete ${h.name} (${fmtDate(h.date)})?`)) return
    setListError('')
    const res = await supabase.from('public_holidays').delete().eq('id', h.id).select('id')
    if (res.error && (res.error as { code?: string }).code === '23503') {
      setListError(HAS_CREDITS)
      return
    }
    const outcome = writeOutcome(res)
    if (!outcome.ok) {
      setListError(`Couldn't delete: ${outcome.reason}`)
      return
    }
    load()
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h2 className="font-bold text-brown-dark">Public Holidays</h2>
          <p className="text-xs text-brown-faint">
            Staff who work on a holiday, or whose Rest Day falls on it, get 1 PH Replacement credit the next morning.
          </p>
        </div>
        {canEdit && (
          <button onClick={openNew} className="px-3 py-2 rounded-xl bg-[#C4813A] text-white text-sm font-semibold hover:bg-[#A86C2C] whitespace-nowrap">
            Add holiday
          </button>
        )}
      </div>

      <div className="flex items-center gap-2 text-sm">
        <button onClick={() => setYear(y => y - 1)} aria-label="Previous year" className="px-2 py-1 rounded-lg border border-[#D4C5B0] text-brown-medium hover:bg-[#F5EDE0]">‹</button>
        <span className="font-semibold text-brown-dark w-12 text-center">{year}</span>
        <button onClick={() => setYear(y => y + 1)} aria-label="Next year" className="px-2 py-1 rounded-lg border border-[#D4C5B0] text-brown-medium hover:bg-[#F5EDE0]">›</button>
      </div>

      {listError && <p className="text-xs text-red-600 bg-red-50 rounded-lg px-3 py-2">{listError}</p>}

      <div className="bg-white rounded-xl border border-[#E8DDD0] divide-y divide-[#F0E8DC]">
        {loadFailed && <p className="px-4 py-3 text-sm text-red-600">Couldn't load public holidays. Check your connection and try again.</p>}
        {holidays === null && !loadFailed && <p className="px-4 py-3 text-sm text-brown-faint">Loading…</p>}
        {holidays?.length === 0 && <p className="px-4 py-3 text-sm text-brown-faint">No holidays entered for {year}.</p>}
        {holidays?.map(h => (
          <div key={h.id} className="px-4 py-3 flex items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="text-sm font-semibold text-brown-dark">{h.name}</p>
              <p className="text-xs text-brown-faint">{fmtDate(h.date)}</p>
              <p className="text-xs text-brown-muted">{outletText(h)}</p>
            </div>
            {canEdit && (
              <div className="flex gap-2 shrink-0">
                <button onClick={() => openEdit(h)} aria-label={`Edit ${h.name}`} className="text-xs font-semibold text-[#C4813A] hover:underline">Edit</button>
                <button onClick={() => remove(h)} aria-label={`Delete ${h.name}`} className="text-xs font-semibold text-[#9E4A30] hover:underline">Delete</button>
              </div>
            )}
          </div>
        ))}
      </div>

      {draft && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="bg-cream-light rounded-2xl shadow-xl w-full max-w-md">
            <div className="flex items-center justify-between px-6 pt-5 pb-4 border-b border-[#E8DDD0]">
              <h2 className="font-bold text-brown-dark text-lg">{draft.id ? 'Edit holiday' : 'Add holiday'}</h2>
              <button onClick={() => setDraft(null)} aria-label="Close" className="text-brown-faint hover:text-brown-dark text-xl leading-none">✕</button>
            </div>
            <div className="px-6 py-5 space-y-4">
              {formError && <p className="text-xs text-red-600 bg-red-50 rounded-lg px-3 py-2">{formError}</p>}
              <div>
                <label htmlFor="ph-date" className={labelCls}>Date</label>
                <input id="ph-date" type="date" className={inputCls} value={draft.date}
                  onChange={e => setDraft(d => d && ({ ...d, date: e.target.value }))} />
              </div>
              <div>
                <label htmlFor="ph-name" className={labelCls}>Name</label>
                <input id="ph-name" type="text" className={inputCls} placeholder="e.g. Labour Day" value={draft.name}
                  onChange={e => setDraft(d => d && ({ ...d, name: e.target.value }))} />
              </div>
              <div>
                <p className={labelCls}>Outlets</p>
                <div className="border border-[#D4C5B0] rounded-lg divide-y divide-[#F0E8DC] bg-white">
                  {outlets.map(b => (
                    <label key={b.id} className="flex items-center gap-2 px-3 py-2 text-sm text-brown-dark cursor-pointer hover:bg-[#F5EDE0]">
                      <input type="checkbox" checked={draft.branchIds.includes(b.id)} onChange={() => toggleOutlet(b.id)} />
                      {b.name}
                    </label>
                  ))}
                </div>
              </div>
              <div className="flex gap-3 pt-1">
                <button onClick={() => setDraft(null)} className="flex-1 py-2.5 rounded-xl border border-[#D4C5B0] text-sm text-brown-medium font-medium hover:bg-[#F5EDE0]">
                  Cancel
                </button>
                <button onClick={save} disabled={saving} className="flex-1 py-2.5 rounded-xl bg-[#C4813A] text-white text-sm font-semibold hover:bg-[#A86C2C] disabled:opacity-60">
                  {saving ? 'Saving...' : 'Save'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
