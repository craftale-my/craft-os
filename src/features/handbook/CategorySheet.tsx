import { useState } from 'react'
import { ArrowDown, ArrowUp, Trash2, X } from 'lucide-react'
import { Button } from '../../shared/components/ui'
import { createCategory, deleteCategory, renameCategory, saveCategoryOrder } from './api'
import { sortCategories } from './group'
import { CATEGORY_NAME_MAX } from './types'
import type { HandbookCategory } from './types'

const INPUT = 'h-9 px-3 rounded-lg border border-border-mid bg-white text-sm text-brown-dark focus:outline-none focus:ring-2 focus:ring-accent/40'

export function CategorySheet({ categories, articleCounts, onChanged, onClose }: {
  categories: HandbookCategory[]
  articleCounts: Record<string, number>
  onChanged: () => void
  onClose: () => void
}) {
  const sorted = sortCategories(categories)
  const [newName, setNewName] = useState('')
  const [names, setNames] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function run(work: () => Promise<{ ok: true } | { ok: false; reason: string }>) {
    setBusy(true)
    setError(null)
    const res = await work()
    setBusy(false)
    if (!res.ok) { setError(res.reason); return false }
    onChanged()
    return true
  }

  async function add() {
    const name = newName.trim()
    if (!name) return
    const last = sorted[sorted.length - 1]
    if (await run(() => createCategory(name, (last?.sort_order ?? 0) + 10))) setNewName('')
  }

  async function rename(c: HandbookCategory) {
    const name = (names[c.id] ?? c.name).trim()
    if (!name || name === c.name) { setNames(n => ({ ...n, [c.id]: c.name })); return }
    await run(() => renameCategory(c.id, name))
  }

  function move(index: number, dir: -1 | 1) {
    const ids = sorted.map(c => c.id)
    const j = index + dir
    if (j < 0 || j >= ids.length) return
    ;[ids[index], ids[j]] = [ids[j], ids[index]]
    void run(() => saveCategoryOrder(ids))
  }

  function remove(c: HandbookCategory) {
    if (!window.confirm(`Delete the category "${c.name}"?`)) return
    void run(() => deleteCategory(c.id))
  }

  return (
    <div className="fixed inset-0 z-[70] bg-black/40 flex items-end sm:items-center justify-center" onClick={e => { if (e.target === e.currentTarget) onClose() }}>
      <div role="dialog" aria-modal="true" aria-label="Manage categories" className="bg-white w-full sm:max-w-md rounded-t-2xl sm:rounded-2xl p-5 max-h-[85vh] overflow-y-auto">
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-lg font-bold text-brown-dark">Manage categories</h2>
          <button aria-label="Close" onClick={onClose} className="p-1 text-brown-muted hover:text-brown-dark"><X size={18} /></button>
        </div>

        <ul className="space-y-2 mb-4">
          {sorted.map((c, i) => {
            const count = articleCounts[c.id] ?? 0
            return (
              <li key={c.id} className="flex items-center gap-1.5">
                <input
                  aria-label={`Name of ${c.name}`}
                  className={`${INPUT} flex-1 min-w-0`}
                  maxLength={CATEGORY_NAME_MAX}
                  value={names[c.id] ?? c.name}
                  onChange={e => setNames(n => ({ ...n, [c.id]: e.target.value }))}
                  onBlur={() => void rename(c)}
                  onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur() }}
                  disabled={busy}
                />
                <button aria-label={`Move ${c.name} up`} disabled={busy || i === 0} onClick={() => move(i, -1)} className="p-2 text-brown-muted hover:text-brown-dark disabled:opacity-30"><ArrowUp size={16} /></button>
                <button aria-label={`Move ${c.name} down`} disabled={busy || i === sorted.length - 1} onClick={() => move(i, 1)} className="p-2 text-brown-muted hover:text-brown-dark disabled:opacity-30"><ArrowDown size={16} /></button>
                <button
                  aria-label={`Delete ${c.name}`}
                  title={count > 0 ? 'Move or delete its articles first.' : undefined}
                  disabled={busy || count > 0}
                  onClick={() => remove(c)}
                  className="p-2 text-brown-muted hover:text-bad disabled:opacity-30"
                ><Trash2 size={16} /></button>
              </li>
            )
          })}
          {sorted.length === 0 && <li className="text-sm text-brown-muted">No categories yet.</li>}
        </ul>

        <form className="flex gap-2" onSubmit={e => { e.preventDefault(); void add() }}>
          <input
            aria-label="New category name"
            className={`${INPUT} flex-1 min-w-0`}
            placeholder="New category"
            maxLength={CATEGORY_NAME_MAX}
            value={newName}
            onChange={e => setNewName(e.target.value)}
            disabled={busy}
          />
          <Button type="submit" size="sm" className="h-9" disabled={busy || !newName.trim()}>Add</Button>
        </form>

        <p className="text-xs text-brown-muted mt-3">A category can be deleted once it has no articles.</p>
        {error && <p role="alert" className="text-sm text-bad mt-2">{error}</p>}
      </div>
    </div>
  )
}
