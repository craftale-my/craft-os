import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { TriangleAlert } from 'lucide-react'
import { deleteSlot, generateSlots, moveSlot, saveSlotNote, selectIdea } from './api'
import type { PipelineData } from './api'
import { addDays, behindReason, countTasks, daysBetween, fmtDate, fmtDay, nextSlotStart, slotDates, todayMY } from './logic'
import {
  CategoryBadge, ErrorNote, Modal, StaffSelect, StageBadge, attempt, inputCls, labelCls, primaryBtn, secondaryBtn, smallBtn,
} from './ui'
import type { Idea, Launch, Settings, Slot, StaffLite } from './types'

/** How long ago a slot may be and still show without "Show earlier". */
const RECENT_DAYS = 60

export function PipelineTab({ data, ideas, staff, settings, canManage, onChanged }: {
  data: PipelineData
  ideas: Idea[]
  staff: StaffLite[]
  settings: Settings
  canManage: boolean
  onChanged: () => void
}) {
  const today = todayMY()
  const [showEarlier, setShowEarlier] = useState(false)
  const [adding, setAdding] = useState(false)
  const [choosing, setChoosing] = useState<Slot | null>(null)
  const [editing, setEditing] = useState<Slot | null>(null)

  const active = new Map<string, Launch>()
  const rejected = new Map<string, Launch[]>()
  for (const l of data.launches) {
    if (l.stage === 'cancelled') rejected.set(l.slot_id, [...(rejected.get(l.slot_id) ?? []), l])
    else active.set(l.slot_id, l)
  }

  const isOld = (s: Slot) => {
    const l = active.get(s.id)
    const finished = !l || l.stage === 'closed'
    return finished && daysBetween(s.launch_date, today) > RECENT_DAYS
  }
  const earlier = data.slots.filter(isOld)
  const shown = showEarlier ? data.slots : data.slots.filter(s => !isOld(s))
  const openIdeas = ideas.filter(i => i.status === 'open')

  return (
    <div>
      <div className="flex items-center justify-between gap-3 flex-wrap mb-4">
        <p className="text-sm text-brown-muted">
          {data.slots.length === 0 ? 'No launch slots yet.' : `${openIdeas.length} open idea${openIdeas.length === 1 ? '' : 's'} in the pool`}
        </p>
        <div className="flex items-center gap-2">
          {earlier.length > 0 && (
            <button type="button" className={smallBtn} onClick={() => setShowEarlier(v => !v)}>
              {showEarlier ? 'Hide earlier' : `Show earlier (${earlier.length})`}
            </button>
          )}
          {canManage && <button type="button" className={primaryBtn} onClick={() => setAdding(true)}>Add slots</button>}
        </div>
      </div>

      {data.slots.length === 0 && (
        <div className="bg-white rounded-2xl shadow-card p-8 text-center">
          <p className="font-semibold text-brown-dark">Start with the launch calendar</p>
          <p className="text-sm text-brown-muted mt-1">
            {canManage
              ? 'Add slots to set a launch date every six weeks. Then choose an idea for each one.'
              : 'A launch manager has not set up the launch dates yet.'}
          </p>
        </div>
      )}

      <ol className="space-y-3">
        {shown.map(slot => {
          const launch = active.get(slot.id) ?? null
          const counts = launch ? countTasks(data.tasks.filter(t => t.launch_id === launch.id), today) : null
          const behind = behindReason({
            stage: launch?.stage ?? null,
            launchDate: slot.launch_date,
            today,
            overdueTasks: counts?.overdue ?? 0,
            reviewDueOn: launch?.review_due_on,
          })
          // Once a product is on sale, the day it actually launched is the date that matters.
          const shownDate = launch?.launched_on ?? slot.launch_date
          const daysLeft = daysBetween(today, shownDate)
          const sent = rejected.get(slot.id) ?? []
          return (
            <li key={slot.id} className={`bg-white rounded-2xl shadow-card p-4 sm:p-5 border-l-4 ${behind ? 'border-[#B4532A]' : launch ? 'border-[#C4813A]' : 'border-[#E8DDD0]'}`}>
              <div className="flex items-start justify-between gap-4 flex-wrap">
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-brown-muted">
                    {launch?.launched_on ? 'Launched ' : ''}{fmtDay(shownDate)} {shownDate.slice(0, 4)}
                    <span className="font-normal text-brown-faint">
                      {' · '}
                      {daysLeft > 0 ? `in ${daysLeft} day${daysLeft === 1 ? '' : 's'}` : daysLeft === 0 ? 'today' : `${-daysLeft} day${daysLeft === -1 ? '' : 's'} ago`}
                    </span>
                  </p>
                  {launch ? (
                    <Link to={`/launches/${launch.id}`} className="block mt-1 font-bold text-lg text-brown-dark hover:underline break-words">
                      {launch.name}
                    </Link>
                  ) : (
                    <p className="mt-1 font-semibold text-brown-faint">No product yet</p>
                  )}
                  <div className="flex items-center gap-1.5 flex-wrap mt-1.5">
                    {launch && <CategoryBadge category={launch.category} />}
                    {launch && <StageBadge stage={launch.stage} />}
                    {launch?.lead && <span className="text-xs text-brown-muted">Lead: {launch.lead.name}</span>}
                    {counts && counts.total > 0 && (
                      <span className="text-xs text-brown-muted">· {counts.done}/{counts.total} tasks done</span>
                    )}
                  </div>
                  {behind && (
                    <p className="flex items-center gap-1 mt-2 text-xs font-semibold text-[#B4532A]">
                      <TriangleAlert size={13} /> {behind}
                    </p>
                  )}
                  {slot.note && <p className="text-xs text-brown-muted mt-2 whitespace-pre-wrap">{slot.note}</p>}
                  {sent.length > 0 && (
                    <p className="text-xs text-brown-faint mt-2">
                      Not approved for this slot:{' '}
                      {sent.map((l, i) => (
                        <span key={l.id}>
                          {i > 0 && ', '}
                          <Link to={`/launches/${l.id}`} className="underline hover:text-brown-dark">{l.name}</Link>
                        </span>
                      ))}
                    </p>
                  )}
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {canManage && !launch && daysLeft >= 0 && (
                    <button type="button" className={smallBtn} onClick={() => setChoosing(slot)}>Choose an idea</button>
                  )}
                  {launch && <Link to={`/launches/${launch.id}`} className={smallBtn}>Open</Link>}
                  {canManage && (!launch || !['live', 'review', 'closed'].includes(launch.stage)) && (
                    <button type="button" className={smallBtn} onClick={() => setEditing(slot)}>Edit slot</button>
                  )}
                </div>
              </div>
            </li>
          )
        })}
      </ol>

      {adding && (
        <AddSlotsModal
          existing={data.slots.map(s => s.launch_date)} today={today}
          onClose={() => setAdding(false)} onSaved={() => { setAdding(false); onChanged() }}
        />
      )}
      {choosing && (
        <ChooseIdeaModal
          slot={choosing} ideas={openIdeas} staff={staff} settings={settings}
          onClose={() => setChoosing(null)} onChanged={onChanged}
        />
      )}
      {editing && (
        <EditSlotModal
          slot={editing}
          hasLaunch={active.has(editing.id)}
          hasHistory={(rejected.get(editing.id) ?? []).length > 0}
          onClose={() => setEditing(null)} onSaved={() => { setEditing(null); onChanged() }}
        />
      )}
    </div>
  )
}

function AddSlotsModal({ existing, today, onClose, onSaved }: {
  existing: string[]
  today: string
  onClose: () => void
  onSaved: () => void
}) {
  const [first, setFirst] = useState(() => nextSlotStart(existing, today))
  const [count, setCount] = useState(4)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const dates = first ? slotDates(first, count) : []
  const clash = dates.filter(d => existing.includes(d))

  async function save() {
    if (busy) return
    if (!first) { setError('Choose the first launch date.'); return }
    setBusy(true)
    setError('')
    const outcome = await attempt(() => generateSlots(first, count))
    setBusy(false)
    if (!outcome.ok) { setError(`Couldn't add: ${outcome.reason}`); return }
    onSaved()
  }

  return (
    <Modal title="Add slots" onClose={onClose}>
      <ErrorNote>{error}</ErrorNote>
      <p className="text-sm text-brown-muted">One launch date every six weeks. You can move any of them afterwards.</p>
      <div className="grid grid-cols-2 gap-3">
        <div>
          <label htmlFor="ls-first" className={labelCls}>First launch date</label>
          <input id="ls-first" type="date" className={inputCls} value={first} onChange={e => setFirst(e.target.value)} />
        </div>
        <div>
          <label htmlFor="ls-count" className={labelCls}>How many</label>
          <select id="ls-count" className={inputCls} value={count} onChange={e => setCount(Number(e.target.value))}>
            {[1, 2, 3, 4, 5, 6, 7, 8, 9].map(n => <option key={n} value={n}>{n}</option>)}
          </select>
        </div>
      </div>
      {dates.length > 0 && (
        <ul className="text-sm text-brown-dark bg-white border border-[#E8DDD0] rounded-lg divide-y divide-[#F0E8DC]">
          {dates.map(d => (
            <li key={d} className="px-3 py-1.5 flex justify-between">
              <span>{fmtDay(d)} {d.slice(0, 4)}</span>
              {existing.includes(d) && <span className="text-xs text-brown-faint">already there</span>}
            </li>
          ))}
        </ul>
      )}
      {clash.length > 0 && <p className="text-xs text-brown-muted">Dates that already exist are skipped.</p>}
      <div className="flex gap-3 pt-1">
        <button type="button" onClick={onClose} className={`flex-1 ${secondaryBtn}`}>Cancel</button>
        <button type="button" onClick={save} disabled={busy} className={`flex-1 ${primaryBtn}`}>{busy ? 'Adding...' : 'Add slots'}</button>
      </div>
    </Modal>
  )
}

function EditSlotModal({ slot, hasLaunch, hasHistory, onClose, onSaved }: {
  slot: Slot
  hasLaunch: boolean
  hasHistory: boolean
  onClose: () => void
  onSaved: () => void
}) {
  const [date, setDate] = useState(slot.launch_date)
  const [note, setNote] = useState(slot.note ?? '')
  const [shift, setShift] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const moved = date !== slot.launch_date
  const delta = date ? daysBetween(slot.launch_date, date) : 0

  async function save() {
    if (busy) return
    if (!date) { setError('Choose a date.'); return }
    setBusy(true)
    setError('')
    if (moved) {
      const outcome = await attempt(() => moveSlot(slot.id, date, hasLaunch && shift))
      if (!outcome.ok) { setBusy(false); setError(`Couldn't move: ${outcome.reason}`); return }
    }
    if ((note.trim() || null) !== (slot.note ?? null)) {
      const outcome = await attempt(() => saveSlotNote(slot.id, note.trim() || null))
      if (!outcome.ok) { setBusy(false); setError(`Couldn't save the note: ${outcome.reason}`); return }
    }
    setBusy(false)
    onSaved()
  }

  async function remove() {
    if (busy || !window.confirm(`Remove the ${fmtDate(slot.launch_date)} slot?`)) return
    setBusy(true)
    const outcome = await attempt(() => deleteSlot(slot.id))
    setBusy(false)
    if (!outcome.ok) { setError(`Couldn't remove: ${outcome.reason}`); return }
    onSaved()
  }

  return (
    <Modal title="Edit slot" onClose={onClose}>
      <ErrorNote>{error}</ErrorNote>
      <div>
        <label htmlFor="es-date" className={labelCls}>Launch date</label>
        <input id="es-date" type="date" className={inputCls} value={date} onChange={e => setDate(e.target.value)} />
      </div>
      {moved && hasLaunch && (
        <label className="flex items-start gap-2 text-sm text-brown-dark cursor-pointer">
          <input type="checkbox" checked={shift} onChange={e => setShift(e.target.checked)} className="mt-0.5" />
          <span>
            Move the unfinished tasks too
            <span className="block text-xs text-brown-muted">
              Their due dates move {Math.abs(delta)} day{Math.abs(delta) === 1 ? '' : 's'} {delta > 0 ? 'later' : 'earlier'}. Finished tasks stay as they are.
            </span>
          </span>
        </label>
      )}
      <div>
        <label htmlFor="es-note" className={labelCls}>Note (optional)</label>
        <input id="es-note" type="text" className={inputCls} value={note} placeholder="e.g. Chinese New Year" onChange={e => setNote(e.target.value)} />
      </div>
      <div className="flex gap-3 pt-1">
        {!hasLaunch && !hasHistory && (
          <button type="button" onClick={remove} disabled={busy} className="px-3 py-2.5 rounded-xl text-sm font-medium text-red-600 hover:bg-red-50">Remove</button>
        )}
        <button type="button" onClick={onClose} className={`flex-1 ${secondaryBtn}`}>Cancel</button>
        <button type="button" onClick={save} disabled={busy} className={`flex-1 ${primaryBtn}`}>{busy ? 'Saving...' : 'Save'}</button>
      </div>
    </Modal>
  )
}

/** Put an idea from the pool into a slot. This is the outcome of the Product & Marketing meeting. */
export function ChooseIdeaModal({ slot, ideas, staff, settings, onClose, onChanged }: {
  slot: Slot
  ideas: Idea[]
  staff: StaffLite[]
  settings: Settings
  onClose: () => void
  onChanged: () => void
}) {
  const navigate = useNavigate()
  const [ideaId, setIdeaId] = useState(ideas[0]?.id ?? '')
  const [name, setName] = useState(ideas[0]?.title ?? '')
  const [lead, setLead] = useState<string | null>(null)
  const [conceptApprover, setConceptApprover] = useState<string | null>(settings.concept_approver_id)
  const [testingApprover, setTestingApprover] = useState<string | null>(settings.testing_approver_id)
  const [discussion, setDiscussion] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  function pick(id: string) {
    setIdeaId(id)
    setName(ideas.find(i => i.id === id)?.title ?? '')
  }

  async function save() {
    if (busy) return
    if (!ideaId) { setError('Choose an idea.'); return }
    if (!lead) { setError('Choose who leads this launch.'); return }
    if (!conceptApprover || !testingApprover) { setError('Choose who approves the concept and the testing.'); return }
    setBusy(true)
    setError('')
    const outcome = await attempt(() => selectIdea({
      ideaId, slotId: slot.id, name: name.trim(), leadId: lead,
      conceptApproverId: conceptApprover, testingApproverId: testingApprover, discussion,
    }))
    setBusy(false)
    if (!outcome.ok) { setError(`Couldn't save: ${outcome.reason}`); return }
    onChanged()
    if ('id' in outcome) navigate(`/launches/${outcome.id}`)
    else onClose()
  }

  if (ideas.length === 0) {
    return (
      <Modal title={`Launch on ${fmtDate(slot.launch_date)}`} onClose={onClose}>
        <p className="text-sm text-brown-muted">There are no open ideas in the pool. Add one first.</p>
        <div className="flex gap-3 pt-1">
          <button type="button" onClick={onClose} className={`flex-1 ${secondaryBtn}`}>Close</button>
          <Link to="/launches?tab=ideas" onClick={onClose} className={`flex-1 text-center ${primaryBtn}`}>Go to Ideas</Link>
        </div>
      </Modal>
    )
  }

  return (
    <Modal title={`Launch on ${fmtDate(slot.launch_date)}`} onClose={onClose}>
      <ErrorNote>{error}</ErrorNote>
      <div>
        <label htmlFor="ci-idea" className={labelCls}>Idea</label>
        <select id="ci-idea" className={inputCls} value={ideaId} onChange={e => pick(e.target.value)}>
          {ideas.map(i => <option key={i.id} value={i.id}>{i.title}</option>)}
        </select>
      </div>
      <div>
        <label htmlFor="ci-name" className={labelCls}>Product name</label>
        <input id="ci-name" type="text" className={inputCls} value={name} onChange={e => setName(e.target.value)} />
      </div>
      <div>
        <label htmlFor="ci-lead" className={labelCls}>Lead</label>
        <StaffSelect id="ci-lead" value={lead} onChange={setLead} staff={staff} empty="Choose…" />
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div>
          <label htmlFor="ci-ca" className={labelCls}>Concept approver</label>
          <StaffSelect id="ci-ca" value={conceptApprover} onChange={setConceptApprover} staff={staff} empty="Choose…" />
        </div>
        <div>
          <label htmlFor="ci-ta" className={labelCls}>Testing approver</label>
          <StaffSelect id="ci-ta" value={testingApprover} onChange={setTestingApprover} staff={staff} empty="Choose…" />
        </div>
      </div>
      <div>
        <label htmlFor="ci-notes" className={labelCls}>What the meeting agreed (optional)</label>
        <textarea id="ci-notes" rows={3} className={inputCls} value={discussion} onChange={e => setDiscussion(e.target.value)} />
      </div>
      <p className="text-xs text-brown-muted">
        The concept approver is asked to approve. Testing should pass by {fmtDate(addDays(slot.launch_date, -21))}.
      </p>
      <div className="flex gap-3 pt-1">
        <button type="button" onClick={onClose} className={`flex-1 ${secondaryBtn}`}>Cancel</button>
        <button type="button" onClick={save} disabled={busy} className={`flex-1 ${primaryBtn}`}>{busy ? 'Saving...' : 'Send for approval'}</button>
      </div>
    </Modal>
  )
}
