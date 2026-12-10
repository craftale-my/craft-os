import { useEffect, useState } from 'react'
import { addComment, addTask, deleteTask, loadComments, setTaskDone, updateTask } from './api'
import { fmtDay } from './logic'
import { LaunchFiles } from './LaunchFiles'
import { ErrorNote, Modal, Prose, StaffSelect, attempt, fmtWhen, inputCls, labelCls, primaryBtn, secondaryBtn } from './ui'
import { TEAM_LABELS } from './types'
import type { StaffLite, TaskComment, Team } from './types'

/** What the modal needs of a task, whether it came from the launch page or from my_launch_tasks(). */
export interface TaskView {
  id: string
  team: Team
  title: string
  notes: string | null
  assigned_to?: string | null
  due_date: string | null
  done: boolean
}

/**
 * One preparation task: its details, a tick, comments and files.
 * `canEdit` (management) may change the details and delete; an assignee
 * outside management only ticks, comments and uploads.
 * `task` null = add a new one to `launchId`.
 */
export function TaskModal({ task, launchId, launchName, defaultTeam = 'operation', nextPosition = 0, canEdit, canManage = false, staff, onClose, onChanged }: {
  task: TaskView | null
  launchId: string
  launchName: string
  defaultTeam?: Team
  nextPosition?: number
  canEdit: boolean
  canManage?: boolean
  staff: StaffLite[]
  onClose: () => void
  onChanged: () => void
}) {
  const [team, setTeam] = useState<Team>(task?.team ?? defaultTeam)
  const [title, setTitle] = useState(task?.title ?? '')
  const [notes, setNotes] = useState(task?.notes ?? '')
  const [assignee, setAssignee] = useState<string | null>(task?.assigned_to ?? null)
  const [due, setDue] = useState(task?.due_date ?? '')
  const [done, setDone] = useState(task?.done ?? false)
  const [comments, setComments] = useState<TaskComment[] | null>(null)
  const [draft, setDraft] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [changed, setChanged] = useState(false)

  const taskId = task?.id ?? null

  useEffect(() => {
    if (!taskId) return
    let live = true
    void loadComments(taskId).then(rows => { if (live) setComments(rows ?? []) })
    return () => { live = false }
  }, [taskId])

  const close = () => { if (changed) onChanged(); onClose() }

  async function save() {
    if (busy) return
    if (!title.trim()) { setError('Give the task a name.'); return }
    setBusy(true)
    setError('')
    const payload = { team, title: title.trim(), notes: notes.trim() || null, assigned_to: assignee, due_date: due || null }
    const outcome = await attempt(() => (taskId ? updateTask(taskId, payload) : addTask(launchId, payload, nextPosition)))
    setBusy(false)
    if (!outcome.ok) { setError(`Couldn't save: ${outcome.reason}`); return }
    onChanged()
    onClose()
  }

  async function toggleDone() {
    if (busy || !taskId) return
    setBusy(true)
    setError('')
    const next = !done
    const outcome = await attempt(() => setTaskDone(taskId, next))
    setBusy(false)
    if (!outcome.ok) { setError(`Couldn't save: ${outcome.reason}`); return }
    setDone(next)
    setChanged(true)
  }

  async function remove() {
    if (busy || !taskId || !window.confirm('Delete this task? Its comments and files go with it.')) return
    setBusy(true)
    const outcome = await attempt(() => deleteTask(taskId))
    setBusy(false)
    if (!outcome.ok) { setError(`Couldn't delete: ${outcome.reason}`); return }
    onChanged()
    onClose()
  }

  async function post() {
    if (busy || !taskId || !draft.trim()) return
    setBusy(true)
    setError('')
    const outcome = await attempt(() => addComment(taskId, draft.trim()))
    if (!outcome.ok) { setBusy(false); setError(`Couldn't post: ${outcome.reason}`); return }
    setDraft('')
    setComments((await loadComments(taskId)) ?? [])
    setBusy(false)
  }

  return (
    <Modal title={taskId ? (canEdit ? 'Task' : title) : 'Add task'} onClose={close} wide={!!taskId}>
      <ErrorNote>{error}</ErrorNote>
      <p className="text-xs text-brown-muted -mt-1">{launchName}</p>

      {canEdit ? (
        <>
          <div>
            <label htmlFor="lt-title" className={labelCls}>Task</label>
            <input id="lt-title" type="text" className={inputCls} value={title} onChange={e => setTitle(e.target.value)} placeholder="e.g. Print the table tents" />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="lt-team" className={labelCls}>Team</label>
              <select id="lt-team" className={inputCls} value={team} onChange={e => setTeam(e.target.value as Team)}>
                <option value="operation">Operation</option>
                <option value="marketing">Marketing</option>
              </select>
            </div>
            <div>
              <label htmlFor="lt-due" className={labelCls}>Due date</label>
              <input id="lt-due" type="date" className={inputCls} value={due} onChange={e => setDue(e.target.value)} />
            </div>
          </div>
          <div>
            <label htmlFor="lt-assignee" className={labelCls}>Assigned to</label>
            <StaffSelect id="lt-assignee" value={assignee} onChange={setAssignee} staff={staff} empty="Nobody yet" />
          </div>
          <div>
            <label htmlFor="lt-notes" className={labelCls}>Notes (optional)</label>
            <textarea id="lt-notes" rows={3} className={inputCls} value={notes} onChange={e => setNotes(e.target.value)} />
          </div>
        </>
      ) : (
        <div className="space-y-2">
          <p className="text-xs text-brown-muted">
            {TEAM_LABELS[team]}{due ? ` · due ${fmtDay(due)}` : ''}
          </p>
          <Prose text={notes} empty="No notes." />
        </div>
      )}

      {taskId && (
        <>
          <label className="flex items-center gap-2 text-sm font-semibold text-brown-dark cursor-pointer">
            <input type="checkbox" checked={done} disabled={busy} onChange={toggleDone} className="w-4 h-4" />
            Done
          </label>

          <div>
            <p className={labelCls}>Files</p>
            <LaunchFiles kind="task" ownerId={taskId} canAdd canDeleteAny={canManage} addLabel="Add photo or file" />
          </div>

          <div>
            <p className={labelCls}>Comments</p>
            {comments === null && <p className="text-xs text-brown-faint">Loading…</p>}
            {comments && comments.length === 0 && <p className="text-sm text-brown-faint mb-2">No comments yet.</p>}
            {comments && comments.length > 0 && (
              <ul className="space-y-2 mb-2">
                {comments.map(c => (
                  <li key={c.id} className="bg-white border border-[#E8DDD0] rounded-lg px-3 py-2">
                    <p className="text-[11px] text-brown-faint">{c.staff?.name ?? 'Former staff'} · {fmtWhen(c.created_at)}</p>
                    <p className="text-sm text-brown-dark whitespace-pre-wrap break-words">{c.comment}</p>
                  </li>
                ))}
              </ul>
            )}
            <div className="flex gap-2">
              <input
                type="text" className={inputCls} value={draft} aria-label="Write a comment" placeholder="Write a comment"
                onChange={e => setDraft(e.target.value)}
                onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); void post() } }}
              />
              <button type="button" className={secondaryBtn} disabled={busy || !draft.trim()} onClick={post}>Post</button>
            </div>
          </div>
        </>
      )}

      <div className="flex gap-3 pt-1">
        {canEdit && taskId && (
          <button type="button" onClick={remove} disabled={busy} className="px-3 py-2.5 rounded-xl text-sm font-medium text-red-600 hover:bg-red-50">
            Delete
          </button>
        )}
        <button type="button" onClick={close} className={`flex-1 ${secondaryBtn}`}>{canEdit ? 'Cancel' : 'Close'}</button>
        {canEdit && (
          <button type="button" onClick={save} disabled={busy} className={`flex-1 ${primaryBtn}`}>
            {busy ? 'Saving...' : 'Save'}
          </button>
        )}
      </div>
    </Modal>
  )
}
