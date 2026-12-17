import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Rocket } from 'lucide-react'
import { PageHeader } from '../../shared/components/ui'
import { useCan } from '../../shared/lib/permissions'
import { loadMyTasks, setTaskDone } from './api'
import { fmtDate, fmtDay, todayMY } from './logic'
import { TaskModal } from './TaskModal'
import { ErrorNote, attempt } from './ui'
import { TEAM_LABELS } from './types'
import type { MyTask } from './types'

function useMyTasks() {
  const [tasks, setTasks] = useState<MyTask[] | null>(null)
  const [failed, setFailed] = useState(false)
  const [reloadKey, setReloadKey] = useState(0)
  const reload = useCallback(() => setReloadKey(k => k + 1), [])
  useEffect(() => {
    let live = true
    void loadMyTasks().then(rows => {
      if (!live) return
      setFailed(!rows)
      if (rows) setTasks(rows)
    })
    return () => { live = false }
  }, [reloadKey])
  return { tasks, failed, reload }
}

/** The launch tasks given to the signed-in person. Open to every staff member:
 *  an assignee is often not management and cannot open the launch itself. */
export default function MyLaunchTasksPage() {
  const { can } = useCan()
  const isMember = can('view_team')
  const { tasks, failed, reload } = useMyTasks()
  const [open, setOpen] = useState<MyTask | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const today = todayMY()

  async function toggle(t: MyTask) {
    if (busy) return
    setBusy(true)
    setError('')
    const outcome = await attempt(() => setTaskDone(t.id, !t.done))
    setBusy(false)
    if (!outcome.ok) { setError(`Couldn't save: ${outcome.reason}`); return }
    reload()
  }

  const todo = (tasks ?? []).filter(t => !t.done)
  const done = (tasks ?? []).filter(t => t.done)

  const row = (t: MyTask) => {
    const overdue = !t.done && !!t.due_date && t.due_date < today
    return (
      <li key={t.id} className="flex items-start gap-3 px-4 py-3">
        <input type="checkbox" checked={t.done} disabled={busy} aria-label={`${t.title} done`} className="mt-1 w-4 h-4" onChange={() => toggle(t)} />
        <button type="button" onClick={() => setOpen(t)} className="flex-1 min-w-0 text-left">
          <span className={`block text-sm break-words ${t.done ? 'line-through text-brown-faint' : 'font-semibold text-brown-dark'}`}>{t.title}</span>
          <span className="block text-xs text-brown-muted">
            {t.launch_name} · {TEAM_LABELS[t.team]}{t.launch_date ? ` · launch ${fmtDate(t.launch_date)}` : ''}
          </span>
          {t.due_date && (
            <span className={`block text-xs ${overdue ? 'text-[#B4532A] font-semibold' : 'text-brown-muted'}`}>
              {overdue ? 'Was due' : 'Due'} {fmtDay(t.due_date)}
            </span>
          )}
        </button>
      </li>
    )
  }

  return (
    <div className="p-4 sm:p-8 max-w-2xl mx-auto">
      <PageHeader
        title="My Launch Tasks" subtitle="What you are doing for the next new product"
        actions={isMember && <Link to="/launches" className="text-sm font-semibold text-[#A86C2C] hover:underline">All launches</Link>}
      />
      <ErrorNote>{error}</ErrorNote>
      {failed && <p role="alert" className="text-xs text-red-600 bg-red-50 rounded-lg px-3 py-2">Couldn't load your tasks. Check your connection and reload.</p>}
      {!failed && !tasks && <p className="text-sm text-brown-faint">Loading…</p>}

      {tasks && tasks.length === 0 && (
        <div className="bg-white rounded-2xl shadow-card p-8 text-center">
          <Rocket className="mx-auto text-brown-faint" size={28} />
          <p className="font-semibold text-brown-dark mt-2">Nothing for you right now</p>
          <p className="text-sm text-brown-muted mt-1">When you are given a task for a new product, it shows here.</p>
        </div>
      )}

      {todo.length > 0 && <ul className="bg-white rounded-2xl shadow-card divide-y divide-[#F0E8DC]">{todo.map(row)}</ul>}
      {tasks && tasks.length > 0 && todo.length === 0 && (
        <p className="text-sm text-brown-muted bg-white rounded-2xl shadow-card px-4 py-3">All done. Thank you.</p>
      )}
      {done.length > 0 && (
        <>
          <h2 className="text-xs font-semibold text-brown-muted mt-6 mb-2">Done in the last two weeks</h2>
          <ul className="bg-white rounded-2xl shadow-card divide-y divide-[#F0E8DC]">{done.map(row)}</ul>
        </>
      )}

      {open && (
        <TaskModal
          key={open.id} task={open} launchId={open.launch_id} launchName={open.launch_name}
          canEdit={false} staff={[]} onClose={() => setOpen(null)} onChanged={reload}
        />
      )}
    </div>
  )
}

/** A nudge on the person's own Profile; renders nothing when they have no open launch task. */
export function MyLaunchTasksCard() {
  const { tasks } = useMyTasks()
  const open = (tasks ?? []).filter(t => !t.done)
  if (open.length === 0) return null
  const today = todayMY()
  const overdue = open.filter(t => t.due_date && t.due_date < today).length
  return (
    <Link to="/launches/my-tasks" className="flex items-center gap-3 bg-[#FEF3E2] border border-[#C4813A]/25 rounded-2xl px-4 py-3 mb-4 hover:bg-[#FBE9D0]">
      <Rocket size={20} className="text-[#A86C2C] shrink-0" />
      <span className="min-w-0">
        <span className="block text-sm font-semibold text-brown-dark">
          {open.length} launch task{open.length === 1 ? '' : 's'} for you
        </span>
        <span className="block text-xs text-brown-muted truncate">
          {overdue > 0 ? `${overdue} overdue · ` : ''}{open[0].launch_name}: {open[0].title}
        </span>
      </span>
    </Link>
  )
}
