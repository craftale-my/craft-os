import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useAuth } from '../auth/AuthContext'
import { deleteIdea, saveIdea, setIdeaStatus } from './api'
import { fmtDate } from './logic'
import { LaunchFiles } from './LaunchFiles'
import { CategoryBadge, ErrorNote, Modal, Prose, attempt, inputCls, labelCls, primaryBtn, secondaryBtn, smallBtn } from './ui'
import { CATEGORY_LABELS } from './types'
import type { Category, Idea, Launch } from './types'

type Filter = 'all' | Category

const FILTERS: { id: Filter; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'dessert', label: 'Dessert' },
  { id: 'drink', label: 'Drink' },
  { id: 'food', label: 'Food' },
]

/** The pool: ideas wait here until a meeting puts one into a launch slot. */
export function IdeasTab({ ideas, launches, canManage, onChanged }: {
  ideas: Idea[]
  launches: Launch[]
  canManage: boolean
  onChanged: () => void
}) {
  const { staff: me } = useAuth()
  const [filter, setFilter] = useState<Filter>('all')
  const [showClosed, setShowClosed] = useState(false)
  const [open, setOpen] = useState<Idea | 'new' | null>(null)

  const inCategory = ideas.filter(i => filter === 'all' || i.category === filter)
  const pool = inCategory.filter(i => i.status === 'open')
  const closed = inCategory.filter(i => i.status !== 'open')
  const launchOf = (idea: Idea) => launches.find(l => l.idea_id === idea.id && l.stage !== 'cancelled')

  const card = (idea: Idea) => {
    const launch = idea.status === 'selected' ? launchOf(idea) : undefined
    return (
      <li key={idea.id}>
        <button
          type="button" onClick={() => setOpen(idea)}
          className="w-full text-left bg-white rounded-2xl shadow-card p-4 hover:shadow-md transition-shadow"
        >
          <div className="flex items-center gap-1.5 flex-wrap">
            <CategoryBadge category={idea.category} />
            {idea.status === 'selected' && <span className="text-[11px] font-semibold text-[#4F6B43]">Chosen{launch ? ` · ${launch.name}` : ''}</span>}
            {idea.status === 'dropped' && <span className="text-[11px] font-semibold text-brown-faint">Dropped</span>}
          </div>
          <p className="font-semibold text-brown-dark mt-1.5 break-words">{idea.title}</p>
          {idea.notes && <p className="text-sm text-brown-muted mt-1 line-clamp-2 whitespace-pre-wrap">{idea.notes}</p>}
          <p className="text-[11px] text-brown-faint mt-2">
            {idea.proposer?.name ?? 'Former staff'} · {fmtDate(idea.created_at)}
          </p>
        </button>
      </li>
    )
  }

  return (
    <div>
      <div className="flex items-center justify-between gap-3 flex-wrap mb-4">
        <div className="flex flex-wrap gap-1.5">
          {FILTERS.map(f => (
            <button
              key={f.id} type="button" onClick={() => setFilter(f.id)} aria-pressed={filter === f.id}
              className={`px-3 py-1 rounded-full border text-xs font-semibold ${filter === f.id ? 'border-[#C4813A] bg-[#FEF3E2] text-[#A86C2C]' : 'border-[#D4C5B0] bg-white text-brown-muted hover:text-brown-dark'}`}
            >
              {f.label}
            </button>
          ))}
        </div>
        <button type="button" className={primaryBtn} onClick={() => setOpen('new')}>Add idea</button>
      </div>

      {pool.length === 0 && (
        <div className="bg-white rounded-2xl shadow-card p-8 text-center">
          <p className="font-semibold text-brown-dark">No open ideas{filter === 'all' ? '' : ` for ${CATEGORY_LABELS[filter].toLowerCase()}`}</p>
          <p className="text-sm text-brown-muted mt-1">Add what you spot — a competitor's item, a seasonal fruit, a customer request — so the next meeting has something to choose from.</p>
        </div>
      )}
      <ul className="grid gap-3 sm:grid-cols-2">{pool.map(card)}</ul>

      {closed.length > 0 && (
        <div className="mt-6">
          <button type="button" className={smallBtn} onClick={() => setShowClosed(v => !v)}>
            {showClosed ? 'Hide chosen and dropped' : `Show chosen and dropped (${closed.length})`}
          </button>
          {showClosed && <ul className="grid gap-3 sm:grid-cols-2 mt-3 opacity-80">{closed.map(card)}</ul>}
        </div>
      )}

      {open && (
        <IdeaModal
          key={open === 'new' ? 'new' : open.id}
          idea={open === 'new' ? null : open}
          launch={open !== 'new' ? launchOf(open) : undefined}
          canEdit={open === 'new' || canManage || open.proposed_by === me?.id}
          canManage={canManage}
          onClose={() => setOpen(null)}
          onChanged={onChanged}
        />
      )}
    </div>
  )
}

function IdeaModal({ idea, launch, canEdit, canManage, onClose, onChanged }: {
  idea: Idea | null
  launch: Launch | undefined
  canEdit: boolean
  canManage: boolean
  onClose: () => void
  onChanged: () => void
}) {
  // After the first save a new idea turns into an existing one, so that files can be added to it.
  const [id, setId] = useState<string | null>(idea?.id ?? null)
  const [title, setTitle] = useState(idea?.title ?? '')
  const [category, setCategory] = useState<Category>(idea?.category ?? 'dessert')
  const [notes, setNotes] = useState(idea?.notes ?? '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [justAdded, setJustAdded] = useState(false)
  const status = idea?.status ?? 'open'
  const editable = canEdit && status !== 'selected'

  async function save() {
    if (busy) return
    if (!title.trim()) { setError('Give the idea a name.'); return }
    setBusy(true)
    setError('')
    const outcome = await attempt(() => saveIdea(id, { title: title.trim(), category, notes: notes.trim() || null }))
    setBusy(false)
    if (!outcome.ok) { setError(`Couldn't save: ${outcome.reason}`); return }
    onChanged()
    if (id) { onClose(); return }
    if ('id' in outcome) setId(outcome.id)
    setJustAdded(true)
  }

  async function changeStatus(next: 'open' | 'dropped') {
    if (busy || !id) return
    setBusy(true)
    setError('')
    const outcome = await attempt(() => setIdeaStatus(id, next))
    setBusy(false)
    if (!outcome.ok) { setError(`Couldn't save: ${outcome.reason}`); return }
    onChanged()
    onClose()
  }

  async function remove() {
    if (busy || !id || !window.confirm('Delete this idea?')) return
    setBusy(true)
    const outcome = await attempt(() => deleteIdea(id))
    setBusy(false)
    if (!outcome.ok) { setError(`Couldn't delete: ${outcome.reason}`); return }
    onChanged()
    onClose()
  }

  return (
    <Modal title={!idea && !justAdded ? 'Add idea' : editable ? 'Idea' : title} onClose={onClose} wide>
      <ErrorNote>{error}</ErrorNote>
      {justAdded && <p className="text-xs text-[#4F6B43] bg-[#E3F0DC] rounded-lg px-3 py-2">Saved. You can add reference photos or files below.</p>}

      {editable ? (
        <>
          <div>
            <label htmlFor="li-title" className={labelCls}>Idea</label>
            <input id="li-title" type="text" className={inputCls} value={title} placeholder="e.g. Pandan burnt cheesecake" onChange={e => setTitle(e.target.value)} />
          </div>
          <div>
            <label htmlFor="li-category" className={labelCls}>Category</label>
            <select id="li-category" className={inputCls} value={category} onChange={e => setCategory(e.target.value as Category)}>
              <option value="dessert">Dessert</option>
              <option value="drink">Drink</option>
              <option value="food">Food</option>
            </select>
          </div>
          <div>
            <label htmlFor="li-notes" className={labelCls}>Research notes (optional)</label>
            <textarea
              id="li-notes" rows={5} className={inputCls} value={notes}
              placeholder="Where you saw it, who sells it and at what price, why it could work for us, links."
              onChange={e => setNotes(e.target.value)}
            />
          </div>
        </>
      ) : (
        <div className="space-y-2">
          <div className="flex items-center gap-1.5">
            <CategoryBadge category={category} />
            {status === 'selected' && launch && (
              <Link to={`/launches/${launch.id}`} className="text-xs font-semibold text-[#A86C2C] hover:underline">Open the launch</Link>
            )}
          </div>
          <Prose text={notes} empty="No research notes." />
        </div>
      )}

      {id && (
        <div>
          <p className={labelCls}>Reference photos and files</p>
          <LaunchFiles kind="idea" ownerId={id} canAdd={canEdit} canDeleteAny={canManage} addLabel="Add photo or file" />
        </div>
      )}

      <div className="flex gap-3 pt-1 flex-wrap">
        {id && editable && (
          <button type="button" onClick={remove} disabled={busy} className="px-3 py-2.5 rounded-xl text-sm font-medium text-red-600 hover:bg-red-50">Delete</button>
        )}
        {id && canManage && status === 'open' && (
          <button type="button" onClick={() => changeStatus('dropped')} disabled={busy} className={secondaryBtn}>Drop</button>
        )}
        {id && canManage && status === 'dropped' && (
          <button type="button" onClick={() => changeStatus('open')} disabled={busy} className={secondaryBtn}>Reopen</button>
        )}
        <button type="button" onClick={onClose} className={`flex-1 ${secondaryBtn}`}>{editable && !justAdded ? 'Cancel' : 'Close'}</button>
        {editable && (
          <button type="button" onClick={save} disabled={busy} className={`flex-1 ${primaryBtn}`}>{busy ? 'Saving...' : 'Save'}</button>
        )}
      </div>
    </Modal>
  )
}
