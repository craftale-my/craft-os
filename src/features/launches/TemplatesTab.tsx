import { useCallback, useEffect, useRef, useState } from 'react'
import { deleteTemplate, loadTemplates, saveSettings, saveTemplate } from './api'
import { ErrorNote, Section, StaffSelect, attempt, inputCls, labelCls, linkBtn, smallBtn } from './ui'
import { TEAM_LABELS } from './types'
import type { Settings, StaffLite, TaskTemplate, Team } from './types'

const TEAMS: Team[] = ['operation', 'marketing']

/** Launch managers only: the tasks every launch starts with, and who approves by default. */
export function TemplatesTab({ staff, settings, onSettingsChanged }: {
  staff: StaffLite[]
  settings: Settings
  onSettingsChanged: () => void
}) {
  const [rows, setRows] = useState<TaskTemplate[] | null>(null)
  const [failed, setFailed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  // What the database holds, so that leaving a field unchanged writes nothing.
  const saved = useRef<Record<string, TaskTemplate>>({})
  const keep = (data: TaskTemplate[]) => {
    saved.current = Object.fromEntries(data.map(r => [r.id, r]))
    setRows(data)
  }

  const load = useCallback(async () => {
    const data = await loadTemplates()
    setFailed(!data)
    if (data) keep(data)
  }, [])

  useEffect(() => {
    let live = true
    void loadTemplates().then(data => {
      if (!live) return
      setFailed(!data)
      if (data) keep(data)
    })
    return () => { live = false }
  }, [])

  async function run(what: string, write: () => Promise<{ ok: true } | { ok: false; reason: string }>, after?: () => void) {
    if (busy) return
    setBusy(true)
    setError('')
    const outcome = await attempt(write)
    await load()
    setBusy(false)
    if (!outcome.ok) setError(`Couldn't ${what}: ${outcome.reason}`)
    else after?.()
  }

  const patch = (id: string, change: Partial<TaskTemplate>) =>
    setRows(prev => prev?.map(r => (r.id === id ? { ...r, ...change } : r)) ?? prev)

  function add(team: Team) {
    const last = Math.max(0, ...(rows ?? []).filter(r => r.team === team).map(r => r.position))
    void run('add the task', () => saveTemplate(null, {
      team, title: 'New task', days_before: 7, default_assignee_id: null, position: last + 1, is_active: true,
    }))
  }

  return (
    <div className="space-y-4">
      <ErrorNote>{error}</ErrorNote>
      {failed && <p role="alert" className="text-xs text-red-600 bg-red-50 rounded-lg px-3 py-2">Couldn't load the templates.</p>}

      <Section title="Default approvers">
        <p className="text-sm text-brown-muted mb-3">Filled in when an idea is put into a slot. They can be changed for each launch.</p>
        <div className="grid sm:grid-cols-2 gap-3">
          <div>
            <label htmlFor="lt-ca" className={labelCls}>Concept approver</label>
            <StaffSelect
              id="lt-ca" staff={staff} value={settings.concept_approver_id} disabled={busy} empty="Not set"
              onChange={v => void run('save', () => saveSettings({ concept_approver_id: v }), onSettingsChanged)}
            />
          </div>
          <div>
            <label htmlFor="lt-ta" className={labelCls}>Testing approver</label>
            <StaffSelect
              id="lt-ta" staff={staff} value={settings.testing_approver_id} disabled={busy} empty="Not set"
              onChange={v => void run('save', () => saveSettings({ testing_approver_id: v }), onSettingsChanged)}
            />
          </div>
        </div>
      </Section>

      {TEAMS.map(team => {
        const list = (rows ?? []).filter(r => r.team === team)
        return (
          <Section
            key={team} title={`${TEAM_LABELS[team]} tasks`}
            aside={<button type="button" className={smallBtn} disabled={busy} onClick={() => add(team)}>Add task</button>}
          >
            <p className="text-sm text-brown-muted mb-3">
              Created when testing passes. Each is due the given number of days before the launch date.
            </p>
            {rows && list.length === 0 && <p className="text-sm text-brown-faint">No tasks.</p>}
            <ul className="divide-y divide-[#F0E8DC]">
              {list.map(r => (
                <li key={r.id} className={`py-3 grid gap-2 sm:grid-cols-[1fr_7rem_12rem_auto] sm:items-end ${r.is_active ? '' : 'opacity-60'}`}>
                  <div>
                    <label htmlFor={`tt-title-${r.id}`} className={labelCls}>Task</label>
                    <input
                      id={`tt-title-${r.id}`} type="text" className={inputCls} value={r.title}
                      onChange={e => patch(r.id, { title: e.target.value })}
                      onBlur={e => {
                        const title = e.target.value.trim()
                        if (!title) { void load(); return }
                        if (title === saved.current[r.id]?.title) return
                        void run('save', () => saveTemplate(r.id, { title }))
                      }}
                    />
                  </div>
                  <div>
                    <label htmlFor={`tt-days-${r.id}`} className={labelCls}>Days before</label>
                    <input
                      id={`tt-days-${r.id}`} type="number" min={0} max={120} className={inputCls} value={r.days_before}
                      onChange={e => patch(r.id, { days_before: Number(e.target.value) })}
                      onBlur={e => {
                        const n = Math.round(Number(e.target.value))
                        if (!Number.isFinite(n) || n < 0 || n > 120) { void load(); return }
                        if (n === saved.current[r.id]?.days_before) return
                        void run('save', () => saveTemplate(r.id, { days_before: n }))
                      }}
                    />
                  </div>
                  <div>
                    <label htmlFor={`tt-who-${r.id}`} className={labelCls}>Usually done by</label>
                    <StaffSelect
                      id={`tt-who-${r.id}`} staff={staff} value={r.default_assignee_id} disabled={busy} empty="Decide each time"
                      onChange={v => void run('save', () => saveTemplate(r.id, { default_assignee_id: v }))}
                    />
                  </div>
                  <div className="flex items-center gap-3 sm:pb-2.5">
                    <button type="button" className={linkBtn} disabled={busy} onClick={() => void run('save', () => saveTemplate(r.id, { is_active: !r.is_active }))}>
                      {r.is_active ? 'Turn off' : 'Turn on'}
                    </button>
                    <button
                      type="button" className="text-xs font-semibold text-red-600 hover:underline disabled:opacity-60" disabled={busy}
                      onClick={() => { if (window.confirm(`Delete "${r.title}" from the template? Launches already running keep their tasks.`)) void run('delete', () => deleteTemplate(r.id)) }}
                    >
                      Delete
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          </Section>
        )
      })}
    </div>
  )
}
