// src/features/pos/members/RewardsSection.tsx
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { readableError } from '../checkout/rpcResult'
import { fetchLookups, type LookupCategory } from '../menu/menuEditorApi'
import { fetchRewards, saveReward, type AdminReward } from './membersApi'
import {
  REWARD_NAME_MAX, SLOT_LABEL_MAX, draftToReward, newRewardDraft, rewardProblem, rewardToDraft, rmShort,
  type RewardDraft, type SlotDraft,
} from './membersView'

const input = 'h-10 rounded-lg border border-border-mid bg-card px-3 text-sm'
const btn = 'min-h-10 rounded-lg px-4 text-sm font-medium disabled:opacity-40'

const byOrder = (a: AdminReward, b: AdminReward) => a.sortOrder - b.sortOrder || a.pointsCost - b.pointsCost

/** Members → Rewards (loyalty spec §5 "Owner"): the rewards with their points and items (`Categories`, `Up to RM`),
 *  active or off. The owner adds a points reward with one or two items and edits any reward; the birthday reward is
 *  edited and switched off, never added or deleted, and no reward is deleted (member_rewards_save has no delete).
 *  Others see the list only. The category names come from the menu lookups; without menu access the list counts them. */
export default function RewardsSection({ isOwner }: { isOwner: boolean }) {
  const [rewards, setRewards] = useState<AdminReward[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [categories, setCategories] = useState<LookupCategory[] | null>(null)
  const [catError, setCatError] = useState<string | null>(null)
  const [key, setKey] = useState(0)
  const [draft, setDraft] = useState<RewardDraft | null>(null)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)
  const [busy, setBusy] = useState(false)
  const busyRef = useRef(false)

  useEffect(() => {
    let live = true
    setError(null); setRewards(null)
    fetchRewards().then((r) => { if (live) setRewards([...r].sort(byOrder)) }, (e: unknown) => { if (live) setError(readableError(e)) })
    fetchLookups().then((l) => { if (live) { setCategories(l.categories); setCatError(null) } }, (e: unknown) => { if (live) setCatError(readableError(e)) })
    return () => { live = false }
  }, [key])
  const reload = useCallback(() => setKey((k) => k + 1), [])

  const catName = (id: string) => {
    const c = categories?.find((x) => x.id === id)
    return c ? c.name : 'Unknown category'
  }
  const catWords = (ids: string[]) =>
    categories ? ids.map(catName).join(', ') : `${ids.length} ${ids.length === 1 ? 'category' : 'categories'}`

  const openEditor = (d: RewardDraft) => { setDraft(d); setSaveError(null); setSaved(false) }
  const problem = draft ? rewardProblem(draft) : null
  const save = async (e: FormEvent) => {
    e.preventDefault()
    if (!draft || problem || busyRef.current) return
    busyRef.current = true
    setBusy(true); setSaveError(null)
    try {
      const r = await saveReward(draftToReward(draft))
      setRewards((rs) => [...(rs ?? []).filter((x) => x.id !== r.id), r].sort(byOrder))
      setDraft(null); setSaved(true)
    } catch (err) { setSaveError(readableError(err)) } finally { busyRef.current = false; setBusy(false) }
  }

  return (
    <section className="rounded-xl border border-border bg-card p-4" aria-label="Rewards">
      <h2 className="font-semibold">Rewards</h2>
      {error ? (
        <div role="alert" className="mt-3 rounded bg-red-50 p-3 text-sm text-red-700">
          Could not load the rewards: {error}
          <button type="button" onClick={reload} className="ml-3 underline">Retry</button>
        </div>
      ) : !rewards ? (
        <p className="mt-3 text-sm text-brown-muted">Loading…</p>
      ) : (
        <>
          {rewards.length === 0 ? <p className="mt-3 text-sm text-brown-muted">No rewards yet.</p> : (
            <div className="mt-3 overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-xs text-brown-muted">
                    <th className="px-2 py-1">Name</th><th className="px-2 py-1 text-right">Points</th>
                    <th className="px-2 py-1">Categories</th><th className="px-2 py-1">Up to RM</th><th className="px-2 py-1">Active</th>
                    {isOwner && <th className="px-2 py-1"><span className="sr-only">Action</span></th>}
                  </tr>
                </thead>
                <tbody>
                  {rewards.map((r) => (
                    <tr key={r.id ?? r.name} className="border-t border-border align-top">
                      <td className="px-2 py-1.5 font-medium">{r.name}</td>
                      <td className="px-2 py-1.5 text-right tabular-nums">{r.kind === 'birthday' ? '—' : r.pointsCost}</td>
                      <td className="px-2 py-1.5">
                        {r.slots.map((s) => <div key={s.slotNo}>{s.label}: {catWords(s.categoryIds)}</div>)}
                      </td>
                      <td className="whitespace-nowrap px-2 py-1.5">
                        {r.slots.map((s) => <div key={s.slotNo}>Up to {rmShort(s.capSen)}</div>)}
                      </td>
                      <td className="px-2 py-1.5">{r.isActive ? 'Yes' : 'Off'}</td>
                      {isOwner && (
                        <td className="px-2 py-1.5 text-right">
                          <button type="button" disabled={busy || categories === null || draft !== null} onClick={() => openEditor(rewardToDraft(r))}
                            className={`${btn} border border-border-mid`}>Edit</button>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {isOwner && catError && (
            <p role="alert" className="mt-2 rounded bg-red-50 p-2 text-sm text-red-700">
              Could not load the categories: {catError}
              <button type="button" onClick={reload} className="ml-3 underline">Retry</button>
            </p>
          )}
          {isOwner && !draft && (
            <button type="button" disabled={busy || categories === null} onClick={() => openEditor(newRewardDraft(rewards))}
              className={`${btn} mt-3 border border-border-mid`}>Add reward</button>
          )}
          {saved && !draft && <p role="status" className="mt-2 text-sm text-green-800">Saved</p>}
          {isOwner && draft && categories && (
            <RewardForm draft={draft} categories={categories} problem={problem} busy={busy} error={saveError}
              onChange={(d) => { setDraft(d); setSaveError(null) }} onSave={(e) => void save(e)} onCancel={() => setDraft(null)} />
          )}
        </>
      )}
    </section>
  )
}

function RewardForm({ draft, categories, problem, busy, error, onChange, onSave, onCancel }: {
  draft: RewardDraft
  categories: LookupCategory[]
  problem: string | null
  busy: boolean
  error: string | null
  onChange: (d: RewardDraft) => void
  onSave: (e: FormEvent) => void
  onCancel: () => void
}) {
  const setSlot = (i: number, patch: Partial<SlotDraft>) =>
    onChange({ ...draft, slots: draft.slots.map((s, j) => (j === i ? { ...s, ...patch } : s)) })
  const toggleCat = (i: number, id: string, on: boolean) => {
    const ids = draft.slots[i].categoryIds
    setSlot(i, { categoryIds: on ? [...ids, id] : ids.filter((x) => x !== id) })
  }
  return (
    <form aria-label="Reward" noValidate onSubmit={onSave} className="mt-4 space-y-3 border-t border-border pt-4">
      <h3 className="text-sm font-semibold">{draft.id ? 'Edit reward' : 'Add reward'}</h3>
      <div className="flex flex-wrap items-end gap-4">
        <label className="text-sm">
          <span className="block text-xs text-brown-muted">Name</span>
          <input value={draft.name} maxLength={REWARD_NAME_MAX} disabled={busy}
            onChange={(e) => onChange({ ...draft, name: e.target.value })} className={`${input} w-56`} />
        </label>
        {draft.kind === 'points' && (
          <label className="text-sm">
            <span className="block text-xs text-brown-muted">Points</span>
            <input type="number" min={1} max={100000} step="1" inputMode="numeric" value={draft.points} disabled={busy}
              onChange={(e) => onChange({ ...draft, points: e.target.value })} className={`${input} w-28`} />
          </label>
        )}
        <label className="flex h-10 items-center gap-2 text-sm">
          <input type="checkbox" checked={draft.isActive} disabled={busy} onChange={(e) => onChange({ ...draft, isActive: e.target.checked })} />
          Active
        </label>
      </div>
      {draft.slots.map((s, i) => {
        const unknown = s.categoryIds.filter((id) => !categories.some((c) => c.id === id))
        return (
          <fieldset key={i} className="rounded-lg border border-border p-3">
            <legend className="px-1 text-xs text-brown-muted">Item {i + 1}</legend>
            <div className="flex flex-wrap items-end gap-4">
              <label className="text-sm">
                <span className="block text-xs text-brown-muted">Label</span>
                <input value={s.label} maxLength={SLOT_LABEL_MAX} disabled={busy}
                  onChange={(e) => setSlot(i, { label: e.target.value })} className={`${input} w-40`} />
              </label>
              <label className="text-sm">
                <span className="block text-xs text-brown-muted">Up to RM</span>
                <input inputMode="decimal" value={s.cap} disabled={busy} placeholder="18.00"
                  onChange={(e) => setSlot(i, { cap: e.target.value })} className={`${input} w-28`} />
              </label>
              {i === 1 && (
                <button type="button" disabled={busy} aria-label="Remove item 2"
                  onClick={() => onChange({ ...draft, slots: draft.slots.slice(0, 1) })}
                  className={`${btn} border border-border-mid`}>Remove</button>
              )}
            </div>
            <p className="mt-3 text-xs text-brown-muted">Categories</p>
            <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1">
              {categories.map((c) => (
                <label key={c.id} className="flex items-center gap-1.5 text-sm">
                  <input type="checkbox" checked={s.categoryIds.includes(c.id)} disabled={busy}
                    onChange={(e) => toggleCat(i, c.id, e.target.checked)} />
                  {c.name}{c.isActive ? '' : ' (off)'}
                </label>
              ))}
              {unknown.map((id) => (
                <label key={id} className="flex items-center gap-1.5 text-sm">
                  <input type="checkbox" checked disabled={busy} onChange={() => toggleCat(i, id, false)} />
                  Unknown category
                </label>
              ))}
            </div>
          </fieldset>
        )
      })}
      {draft.kind === 'points' && draft.slots.length === 1 && (
        <button type="button" disabled={busy}
          onClick={() => onChange({ ...draft, slots: [...draft.slots, { slotNo: 2, label: '', cap: '', categoryIds: [] }] })}
          className={`${btn} border border-border-mid`}>Add a second item</button>
      )}
      {problem && <p role="status" className="text-sm text-amber-800">{problem}</p>}
      {error && <p role="alert" className="rounded bg-red-50 p-2 text-sm text-red-700">{error}</p>}
      <div className="flex gap-2">
        <button type="submit" disabled={busy || problem !== null} className={`${btn} bg-brown-btn text-white hover:bg-brown-btn-hover`}>
          {busy ? 'Saving…' : 'Save'}
        </button>
        <button type="button" disabled={busy} onClick={onCancel} className={`${btn} border border-border-mid`}>Cancel</button>
      </div>
    </form>
  )
}
