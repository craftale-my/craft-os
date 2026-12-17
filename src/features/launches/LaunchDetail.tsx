import { useCallback, useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { Check } from 'lucide-react'
import { useAuth } from '../auth/AuthContext'
import { useCan } from '../../shared/lib/permissions'
import {
  addTestRound, decideConcept, decideTest, goLive, loadLaunch, loadMenuProducts, loadStaff, setTaskDone, updateLaunch,
} from './api'
import type { LaunchBundle } from './api'
import { STAGE_PATH, countTasks, fmtDate, fmtDay, stageIndex, todayMY } from './logic'
import { LaunchFiles } from './LaunchFiles'
import { ReviewSection } from './ReviewSection'
import { TaskModal } from './TaskModal'
import {
  CategoryBadge, ErrorNote, Modal, Prose, Section, StaffSelect, StageBadge, attempt, fmtWhen, inputCls, labelCls,
  primaryBtn, secondaryBtn, smallBtn,
} from './ui'
import { STAGE_LABELS, TEAM_LABELS } from './types'
import type { Category, Launch, LaunchTask, StaffLite, Team, TestRound } from './types'

const TEAMS: Team[] = ['operation', 'marketing']

export default function LaunchDetailPage() {
  const { id = '' } = useParams()
  const { staff: me } = useAuth()
  const { can, isOwner } = useCan()
  const canManage = can('manage_launches')

  const [bundle, setBundle] = useState<LaunchBundle | null>(null)
  const [state, setState] = useState<'loading' | 'ready' | 'failed' | 'missing'>('loading')
  const [staff, setStaff] = useState<StaffLite[]>([])
  const [reloadKey, setReloadKey] = useState(0)
  const reload = useCallback(() => setReloadKey(k => k + 1), [])
  const [editing, setEditing] = useState(false)
  const [openTask, setOpenTask] = useState<LaunchTask | { newIn: Team } | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    let live = true
    void (async () => {
      const [b, s] = await Promise.all([loadLaunch(id, canManage), loadStaff()])
      if (!live) return
      if (s) setStaff(s)
      if (b === 'missing') { setState('missing'); return }
      if (!b) { setState('failed'); return }
      setBundle(b)
      setState('ready')
    })()
    return () => { live = false }
  }, [id, canManage, reloadKey])

  if (state === 'loading') return <div className="p-8 text-sm text-brown-faint">Loading…</div>
  if (state === 'missing') {
    return (
      <div className="p-8 max-w-3xl mx-auto">
        <p className="text-sm text-brown-muted">This launch was not found.</p>
        <Link to="/launches" className="text-sm font-semibold text-[#A86C2C] hover:underline">Back to Product Launch</Link>
      </div>
    )
  }
  if (state === 'failed' || !bundle) {
    return <div className="p-8"><p role="alert" className="text-sm text-red-600">Couldn't load this launch. Check your connection and reload.</p></div>
  }

  const { launch, rounds, tasks, review, costSen } = bundle
  const today = todayMY()
  const at = stageIndex(launch.stage)
  const isLead = launch.lead_id === me?.id
  const canEdit = (canManage || isLead) && launch.stage !== 'closed' && launch.stage !== 'cancelled'
  const mayDecideConcept = launch.concept_approver_id === me?.id || isOwner
  const mayDecideTesting = launch.testing_approver_id === me?.id || isOwner
  const launchDate = launch.launched_on ?? launch.slot?.launch_date ?? null
  const counts = countTasks(tasks, today)

  async function act(what: string, run: () => Promise<{ ok: true } | { ok: false; reason: string }>) {
    if (busy) return
    setBusy(true)
    setError('')
    const outcome = await attempt(run)
    setBusy(false)
    if (!outcome.ok) { setError(`Couldn't ${what}: ${outcome.reason}`); return }
    reload()
  }

  return (
    <div className="p-4 sm:p-8 max-w-4xl mx-auto space-y-4">
      <div>
        <Link to="/launches" className="text-xs font-semibold text-[#A86C2C] hover:underline">‹ Product Launch</Link>
        <div className="flex items-start justify-between gap-4 flex-wrap mt-2">
          <div className="min-w-0">
            <h1 className="type-wordmark text-[28px] text-brown-dark break-words">{launch.name}</h1>
            <div className="flex items-center gap-1.5 flex-wrap mt-2">
              <CategoryBadge category={launch.category} />
              <StageBadge stage={launch.stage} />
              <span className="text-sm text-brown-muted">
                {launch.launched_on ? `Launched ${fmtDate(launch.launched_on)}` : `Planned launch ${fmtDate(launchDate)}`}
              </span>
            </div>
          </div>
          {canEdit && <button type="button" className={secondaryBtn} onClick={() => setEditing(true)}>Edit details</button>}
        </div>
      </div>

      {launch.stage !== 'cancelled' && (
        <ol aria-label="Stages" className="flex gap-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {STAGE_PATH.map((s, i) => {
            const done = i < at
            const current = i === at
            return (
              <li
                key={s} aria-current={current ? 'step' : undefined}
                className={`flex-1 min-w-[6.5rem] rounded-lg px-3 py-2 text-xs font-semibold flex items-center gap-1.5 ${
                  current ? 'bg-brown-header text-[#F5F0E8]' : done ? 'bg-[#E3F0DC] text-[#4F6B43]' : 'bg-white text-brown-faint shadow-card'}`}
              >
                {done && <Check size={13} />}{STAGE_LABELS[s]}
              </li>
            )
          })}
        </ol>
      )}

      <ErrorNote>{error}</ErrorNote>

      <Section title="Overview">
        <dl className="grid gap-3 sm:grid-cols-3">
          <div><dt className={labelCls}>Lead</dt><dd className="text-sm text-brown-dark">{launch.lead?.name ?? '—'}</dd></div>
          <div><dt className={labelCls}>Concept approver</dt><dd className="text-sm text-brown-dark">{launch.concept_approver?.name ?? '—'}</dd></div>
          <div><dt className={labelCls}>Testing approver</dt><dd className="text-sm text-brown-dark">{launch.testing_approver?.name ?? '—'}</dd></div>
        </dl>
        <div className="mt-4">
          <p className={labelCls}>What the meeting agreed</p>
          <Prose text={launch.discussion_notes} empty="Nothing noted." />
        </div>
        {launch.idea && (
          <div className="mt-4">
            <p className={labelCls}>Research from the idea</p>
            <Prose text={launch.idea.notes} empty="No research notes." />
            <div className="mt-2"><LaunchFiles kind="idea" ownerId={launch.idea.id} canAdd={false} emptyText="No reference files." /></div>
          </div>
        )}
        <div className="mt-4">
          <p className={labelCls}>POS menu item</p>
          <p className="text-sm text-brown-dark">
            {launch.menu_product?.name ?? <span className="text-brown-faint">Not linked yet. Link it once the product is on the POS, so the review can pull its sales.</span>}
          </p>
        </div>
      </Section>

      <Section title="Approval">
        {launch.stage === 'approval' ? (
          mayDecideConcept
            ? <DecisionBox
                key="concept" prompt="Approve this product for development?" approveLabel="Approve" rejectLabel="Send back"
                notePlaceholder="Why (needed when sending back)" busy={busy}
                onDecide={(ok, note) => act('save the decision', () => decideConcept(launch.id, ok, note))}
              />
            : <p className="text-sm text-brown-muted">Waiting for {launch.concept_approver?.name ?? 'the concept approver'}.</p>
        ) : (
          <div>
            <p className="text-sm text-brown-dark">
              <span className="font-semibold">{launch.stage === 'cancelled' ? 'Not approved' : 'Approved'}</span>
              <span className="text-brown-muted"> · {launch.concept_decider?.name ?? 'Former staff'}, {fmtWhen(launch.concept_decided_at)}</span>
            </p>
            {launch.concept_note && <div className="mt-1"><Prose text={launch.concept_note} /></div>}
            {launch.stage === 'cancelled' && <p className="text-xs text-brown-muted mt-2">The idea went back to the pool and the slot is free again.</p>}
          </div>
        )}
      </Section>

      {at >= stageIndex('development') && (
        <TestingSection
          launch={launch} rounds={rounds} canDecide={mayDecideTesting} canManage={canManage} busy={busy} myId={me?.id}
          onAdd={notes => act('add the round', () => addTestRound(launch.id, notes))}
          onDecide={(round, ok, fb) => act('save the decision', () => decideTest(round.id, ok, fb))}
        />
      )}

      {at >= stageIndex('preparation') && (
        <Section
          title="Preparation tasks"
          aside={<span className="text-xs text-brown-muted">{counts.done}/{counts.total} done{counts.overdue > 0 ? ` · ${counts.overdue} overdue` : ''}</span>}
        >
          <div className="grid gap-5 md:grid-cols-2">
            {TEAMS.map(team => {
              const list = tasks.filter(t => t.team === team)
              return (
                <div key={team}>
                  <div className="flex items-center justify-between mb-1">
                    <h3 className="text-sm font-bold text-brown-dark">{TEAM_LABELS[team]}</h3>
                    {launch.stage !== 'closed' && (
                      <button type="button" className={smallBtn} onClick={() => setOpenTask({ newIn: team })}>Add task</button>
                    )}
                  </div>
                  {list.length === 0 && <p className="text-sm text-brown-faint py-2">No tasks.</p>}
                  <ul className="divide-y divide-[#F0E8DC]">
                    {list.map(t => {
                      const overdue = !t.done && !!t.due_date && t.due_date < today
                      return (
                        <li key={t.id} className="flex items-start gap-2.5 py-2.5">
                          <input
                            type="checkbox" checked={t.done} disabled={busy} aria-label={`${t.title} done`} className="mt-1 w-4 h-4"
                            onChange={() => act('save', () => setTaskDone(t.id, !t.done))}
                          />
                          <button type="button" onClick={() => setOpenTask(t)} className="flex-1 min-w-0 text-left">
                            <span className={`block text-sm break-words ${t.done ? 'line-through text-brown-faint' : 'text-brown-dark font-medium'}`}>{t.title}</span>
                            <span className={`block text-xs ${overdue ? 'text-[#B4532A] font-semibold' : 'text-brown-muted'}`}>
                              {t.assignee?.name ?? 'Nobody yet'}{t.due_date ? ` · ${overdue ? 'was due' : 'due'} ${fmtDay(t.due_date)}` : ''}
                            </span>
                          </button>
                        </li>
                      )
                    })}
                  </ul>
                </div>
              )
            })}
          </div>
          {launch.stage === 'preparation' && (canManage || isLead) && (
            <GoLiveBox today={today} planned={launch.slot?.launch_date ?? today} openTasks={counts.total - counts.done} busy={busy}
              onGo={date => act('go live', () => goLive(launch.id, date))} />
          )}
        </Section>
      )}

      {at >= stageIndex('live') && (
        <ReviewSection
          key={launch.updated_at + (review?.decided_at ?? '')}
          launch={launch} review={review} costSen={costSen}
          canWrite={canManage || isLead} canManage={canManage} onChanged={reload}
        />
      )}

      {editing && (
        <EditLaunchModal launch={launch} staff={staff} canManage={canManage} onClose={() => setEditing(false)} onSaved={() => { setEditing(false); reload() }} />
      )}
      {openTask && (
        <TaskModal
          key={'id' in openTask ? openTask.id : `new-${openTask.newIn}`}
          task={'id' in openTask ? openTask : null}
          launchId={launch.id} launchName={launch.name}
          defaultTeam={'newIn' in openTask ? openTask.newIn : 'operation'}
          nextPosition={Math.max(0, ...tasks.map(t => t.position)) + 1}
          canEdit={launch.stage !== 'closed'} canManage={canManage} staff={staff}
          onClose={() => setOpenTask(null)} onChanged={reload}
        />
      )}
    </div>
  )
}

function DecisionBox({ prompt, approveLabel, rejectLabel, notePlaceholder, busy, onDecide }: {
  prompt: string
  approveLabel: string
  rejectLabel: string
  notePlaceholder: string
  busy: boolean
  onDecide: (approve: boolean, note: string) => void
}) {
  const [note, setNote] = useState('')
  const [warn, setWarn] = useState('')
  return (
    <div className="space-y-3">
      <p className="text-sm font-semibold text-brown-dark">{prompt}</p>
      <textarea rows={2} className={inputCls} value={note} aria-label="Note" placeholder={notePlaceholder} onChange={e => setNote(e.target.value)} />
      {warn && <p className="text-xs text-red-600">{warn}</p>}
      <div className="flex gap-2 flex-wrap">
        <button type="button" className={primaryBtn} disabled={busy} onClick={() => onDecide(true, note)}>{approveLabel}</button>
        <button
          type="button" className={secondaryBtn} disabled={busy}
          onClick={() => { if (!note.trim()) { setWarn('Write a short reason first.'); return } onDecide(false, note) }}
        >
          {rejectLabel}
        </button>
      </div>
    </div>
  )
}

function TestingSection({ launch, rounds, canDecide, canManage, busy, myId, onAdd, onDecide }: {
  launch: Launch
  rounds: TestRound[]
  canDecide: boolean
  canManage: boolean
  busy: boolean
  myId: string | undefined
  onAdd: (notes: string) => void
  onDecide: (round: TestRound, pass: boolean, feedback: string) => void
}) {
  const [notes, setNotes] = useState('')
  const pending = rounds.some(r => r.result === 'pending')
  const inDev = launch.stage === 'development'

  return (
    <Section title="Testing" aside={<span className="text-xs text-brown-muted">{rounds.length} round{rounds.length === 1 ? '' : 's'}</span>}>
      {rounds.length === 0 && <p className="text-sm text-brown-faint mb-3">No testing round yet.</p>}
      <ol className="space-y-3">
        {rounds.map(r => (
          <li key={r.id} className="border border-[#E8DDD0] rounded-xl p-4">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <p className="text-sm font-bold text-brown-dark">Round {r.round_no}</p>
              <span className={`text-[11px] font-semibold rounded-full px-2 py-0.5 ${
                r.result === 'passed' ? 'bg-[#E3F0DC] text-[#4F6B43]' : r.result === 'failed' ? 'bg-[#F8E1D8] text-[#B4532A]' : 'bg-[#FEF3E2] text-[#A86C2C]'}`}>
                {r.result === 'passed' ? 'Passed' : r.result === 'failed' ? 'Not passed' : 'Waiting for a decision'}
              </span>
            </div>
            <p className="text-[11px] text-brown-faint mt-0.5">{r.author?.name ?? 'Former staff'} · {fmtWhen(r.created_at)}</p>
            <div className="mt-2"><Prose text={r.notes} empty="No notes." /></div>
            <div className="mt-2">
              <LaunchFiles
                kind="test_round" ownerId={r.id} canAdd={inDev && r.result === 'pending'} canDeleteAny={canManage}
                addLabel="Add photo" emptyText="No photos."
              />
            </div>
            {r.result !== 'pending' && (
              <div className="mt-3 bg-[#FAF6EF] rounded-lg px-3 py-2">
                <p className="text-[11px] text-brown-faint">{r.decider?.name ?? 'Former staff'} · {fmtWhen(r.decided_at)}</p>
                <Prose text={r.feedback} empty="No feedback written." />
              </div>
            )}
            {r.result === 'pending' && inDev && (
              canDecide
                ? <div className="mt-3 border-t border-[#F0E8DC] pt-3">
                    <DecisionBox
                      prompt="Is this ready to launch?" approveLabel="Pass" rejectLabel="Not yet"
                      notePlaceholder="Feedback (needed when it is not ready): what to change for the next round" busy={busy}
                      onDecide={(ok, fb) => onDecide(r, ok, fb)}
                    />
                  </div>
                : <p className="text-xs text-brown-muted mt-3">Waiting for {launch.testing_approver?.name ?? 'the testing approver'}{r.created_by === myId ? '. Add photos above while you wait.' : '.'}</p>
            )}
          </li>
        ))}
      </ol>
      {inDev && !pending && (
        <div className="mt-4 space-y-2">
          <label htmlFor="tr-notes" className={labelCls}>{rounds.length === 0 ? 'First round' : 'Next round'}: what was made or changed</label>
          <textarea id="tr-notes" rows={2} className={inputCls} value={notes} onChange={e => setNotes(e.target.value)} />
          <button type="button" className={primaryBtn} disabled={busy} onClick={() => { onAdd(notes); setNotes('') }}>
            Submit for tasting
          </button>
          <p className="text-xs text-brown-muted">You can add photos to the round after submitting.</p>
        </div>
      )}
    </Section>
  )
}

function GoLiveBox({ today, planned, openTasks, busy, onGo }: {
  today: string
  planned: string
  openTasks: number
  busy: boolean
  onGo: (date: string) => void
}) {
  const [date, setDate] = useState(planned <= today ? planned : today)
  return (
    <div className="mt-5 border-t border-[#F0E8DC] pt-4">
      <p className="text-sm font-semibold text-brown-dark">Go live</p>
      <p className="text-xs text-brown-muted mb-2">
        Press this on the day the product goes on sale. The six-week campaign is counted from that date.
        {planned > today ? ` Planned for ${fmtDate(planned)}.` : ''}
      </p>
      <div className="flex gap-2 flex-wrap items-center">
        <input type="date" aria-label="Launch date" className={`${inputCls} !w-auto`} value={date} max={today} onChange={e => setDate(e.target.value)} />
        <button
          type="button" className={primaryBtn} disabled={busy || !date}
          onClick={() => {
            if (openTasks > 0 && !window.confirm(`${openTasks} task${openTasks === 1 ? ' is' : 's are'} not done yet. Go live anyway?`)) return
            onGo(date)
          }}
        >
          Go live
        </button>
      </div>
    </div>
  )
}

function EditLaunchModal({ launch, staff, canManage, onClose, onSaved }: {
  launch: Launch
  staff: StaffLite[]
  canManage: boolean
  onClose: () => void
  onSaved: () => void
}) {
  const [name, setName] = useState(launch.name)
  const [category, setCategory] = useState<Category>(launch.category)
  const [lead, setLead] = useState(launch.lead_id)
  const [ca, setCa] = useState(launch.concept_approver_id)
  const [ta, setTa] = useState(launch.testing_approver_id)
  const [notes, setNotes] = useState(launch.discussion_notes ?? '')
  const [productId, setProductId] = useState(launch.menu_product_id)
  const [products, setProducts] = useState<{ id: string; name: string }[] | null>(null)
  const [search, setSearch] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    let live = true
    void loadMenuProducts().then(rows => { if (live) setProducts(rows ?? []) })
    return () => { live = false }
  }, [])

  const chosen = products?.find(p => p.id === productId) ?? (productId === launch.menu_product_id ? launch.menu_product : null)
  const matches = search.trim().length < 2 ? [] : (products ?? []).filter(p => p.name.toLowerCase().includes(search.trim().toLowerCase())).slice(0, 8)

  async function save() {
    if (busy) return
    if (!name.trim()) { setError('Give the product a name.'); return }
    if (canManage && (!ca || !ta)) { setError('Both approvers are needed.'); return }
    setBusy(true)
    setError('')
    const outcome = await attempt(() => updateLaunch(launch.id, {
      name: name.trim(), category, discussion_notes: notes.trim() || null, menu_product_id: productId,
      ...(canManage ? { lead_id: lead, concept_approver_id: ca, testing_approver_id: ta } : {}),
    }))
    setBusy(false)
    if (!outcome.ok) { setError(`Couldn't save: ${outcome.reason}`); return }
    onSaved()
  }

  return (
    <Modal title="Edit details" onClose={onClose}>
      <ErrorNote>{error}</ErrorNote>
      <div>
        <label htmlFor="el-name" className={labelCls}>Product name</label>
        <input id="el-name" type="text" className={inputCls} value={name} onChange={e => setName(e.target.value)} />
      </div>
      <div>
        <label htmlFor="el-category" className={labelCls}>Category</label>
        <select id="el-category" className={inputCls} value={category} onChange={e => setCategory(e.target.value as Category)}>
          <option value="dessert">Dessert</option>
          <option value="drink">Drink</option>
          <option value="food">Food</option>
        </select>
      </div>
      {canManage && (
        <>
          <div>
            <label htmlFor="el-lead" className={labelCls}>Lead</label>
            <StaffSelect id="el-lead" value={lead} onChange={setLead} staff={staff} />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="el-ca" className={labelCls}>Concept approver</label>
              <StaffSelect id="el-ca" value={ca} onChange={setCa} staff={staff} empty="Choose…" />
            </div>
            <div>
              <label htmlFor="el-ta" className={labelCls}>Testing approver</label>
              <StaffSelect id="el-ta" value={ta} onChange={setTa} staff={staff} empty="Choose…" />
            </div>
          </div>
        </>
      )}
      <div>
        <label htmlFor="el-notes" className={labelCls}>What the meeting agreed</label>
        <textarea id="el-notes" rows={3} className={inputCls} value={notes} onChange={e => setNotes(e.target.value)} />
      </div>
      <div>
        <label htmlFor="el-product" className={labelCls}>POS menu item</label>
        {chosen ? (
          <div className="flex items-center justify-between gap-2 border border-[#D4C5B0] rounded-lg px-3 py-2 bg-white">
            <span className="text-sm text-brown-dark truncate">{chosen.name}</span>
            <button type="button" className="text-xs font-semibold text-[#A86C2C] hover:underline shrink-0" onClick={() => setProductId(null)}>Unlink</button>
          </div>
        ) : (
          <>
            <input id="el-product" type="text" className={inputCls} value={search} placeholder={products ? 'Type to search the menu' : 'Loading the menu…'} onChange={e => setSearch(e.target.value)} />
            {matches.length > 0 && (
              <ul className="mt-1 border border-[#E8DDD0] rounded-lg bg-white divide-y divide-[#F0E8DC]">
                {matches.map(p => (
                  <li key={p.id}>
                    <button type="button" className="w-full text-left px-3 py-2 text-sm text-brown-dark hover:bg-[#FAF6EF]" onClick={() => { setProductId(p.id); setSearch('') }}>{p.name}</button>
                  </li>
                ))}
              </ul>
            )}
            {search.trim().length >= 2 && products && matches.length === 0 && <p className="text-xs text-brown-faint mt-1">No menu item with that name.</p>}
          </>
        )}
        <p className="text-xs text-brown-muted mt-1">Used by the review to pull sales from the POS.</p>
      </div>
      <div className="flex gap-3 pt-1">
        <button type="button" onClick={onClose} className={`flex-1 ${secondaryBtn}`}>Cancel</button>
        <button type="button" onClick={save} disabled={busy} className={`flex-1 ${primaryBtn}`}>{busy ? 'Saving...' : 'Save'}</button>
      </div>
    </Modal>
  )
}
