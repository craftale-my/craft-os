// src/features/pos/members/MembersPage.tsx
import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { X } from 'lucide-react'
import { useCan } from '../../../shared/lib/permissions'
import { formatPhone } from '../../../shared/lib/memberPhone'
import { readableError } from '../checkout/rpcResult'
import ConfirmDialog, { type ConfirmRequest } from '../shell/ConfirmDialog'
import {
  PAGE_SIZE, adjustPoints, deleteMember, fetchEarnFailures, fetchLedger, fetchMemberSettings, resolveEarnFailure, searchMembers,
  setMemberBirthday, type EarnFailure, type MemberLedger, type MemberPage, type MemberRow, type MemberSettings,
} from './membersApi'
import {
  MONTHS, REASON_MAX, billOrReason, birthdayProblem, birthdayText, checkAdjust, dateMy, dateTimeMy, kindLabel, rewardsInstalled, searchDigits,
  signedPoints,
} from './membersView'
import RewardsSection from './RewardsSection'
import SettingsSection from './SettingsSection'
import ReturningMembers from './ReturningMembers'

export const SEARCH_DEBOUNCE_MS = 300
export const DELETE_CONFIRM = 'Delete this member? Their number is removed; past bills keep their totals.'
export const EARN_HINT = 'Use Adjust points to credit these by hand.'
export const MARK_DONE_CONFIRM = 'Mark this as handled?'

const input = 'h-10 rounded-lg border border-border-mid bg-card px-3 text-sm'
const btn = 'min-h-10 rounded-lg px-4 text-sm font-medium disabled:opacity-40'

/** POS → Members (members spec §3 "Owner (back office)"): search by number, the list 50 at a time, a member's
 *  ledger in a side panel. The owner also adjusts points, deletes a member, sees earn problems and the settings;
 *  a manager sees none of those controls (the server refuses them too). The page reads the settings once: on a
 *  database without the Craft Rewards SQL (or until the settings are known) the rewards list, the returning
 *  members and the member's birthday stay hidden, so the page looks as it did before Craft Rewards. */
export default function MembersPage() {
  const { isOwner } = useCan()
  const [settings, setSettings] = useState<MemberSettings | null>(null)
  const [settingsError, setSettingsError] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const [debounced, setDebounced] = useState('')
  const [page, setPage] = useState(0)
  const [result, setResult] = useState<MemberPage | null>(null)   // null while loading
  const [error, setError] = useState<string | null>(null)
  const [reloadKey, setReloadKey] = useState(0)
  const [selected, setSelected] = useState<MemberRow | null>(null)

  useEffect(() => {
    const t = setTimeout(() => { setDebounced(searchDigits(query)); setPage(0) }, SEARCH_DEBOUNCE_MS)
    return () => clearTimeout(t)
  }, [query])
  useEffect(() => {
    let live = true
    setResult(null); setError(null)
    searchMembers(debounced, page).then((r) => { if (live) setResult(r) }, (e: unknown) => { if (live) setError(readableError(e)) })
    return () => { live = false }
  }, [debounced, page, reloadKey])
  const reload = useCallback(() => setReloadKey((k) => k + 1), [])
  useEffect(() => {
    let live = true
    fetchMemberSettings().then((s) => { if (live) setSettings(s) }, (e: unknown) => { if (live) setSettingsError(readableError(e)) })
    return () => { live = false }
  }, [])
  const hasRewards = rewardsInstalled(settings)
  // a page that came back empty (the last members on it were deleted): one page back
  useEffect(() => {
    if (result && result.rows.length === 0 && page > 0) setPage((p) => Math.max(0, p - 1))
  }, [result, page])

  const total = result?.total ?? 0
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE))
  return (
    <>
    <div className="mx-auto max-w-6xl space-y-4 p-6">
      <h1 className="text-2xl font-semibold">Members</h1>
      <input type="search" inputMode="numeric" aria-label="Search by phone number" placeholder="Search by phone number"
        value={query} onChange={(e) => setQuery(e.target.value)} className={`${input} w-full max-w-sm`} />

      <section className="rounded-xl border border-border bg-card p-4">
        {error ? (
          <div role="alert" className="rounded bg-red-50 p-3 text-sm text-red-700">
            Could not load the members: {error}
            <button type="button" onClick={reload} className="ml-3 underline">Retry</button>
          </div>
        ) : !result ? (
          <p className="text-sm text-brown-muted">Loading…</p>
        ) : result.rows.length === 0 && total === 0 ? (
          <p className="text-sm text-brown-muted">{debounced ? 'No member has a number like that.' : 'No members yet.'}</p>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-xs text-brown-muted">
                    <th className="px-2 py-1">Phone</th><th className="px-2 py-1">Joined</th>
                    <th className="px-2 py-1 text-right">Points</th><th className="px-2 py-1">Last visit</th>
                  </tr>
                </thead>
                <tbody>
                  {result.rows.map((m) => (
                    <tr key={m.id} onClick={() => setSelected(m)} className="cursor-pointer border-t border-border hover:bg-cream">
                      <td className="px-2 py-1.5">
                        <button type="button" className="text-left font-medium underline-offset-2 hover:underline" onClick={(e) => { e.stopPropagation(); setSelected(m) }}>
                          {formatPhone(m.phone)}
                        </button>
                      </td>
                      <td className="px-2 py-1.5">{dateMy(m.joinedAt)}</td>
                      <td className="px-2 py-1.5 text-right tabular-nums">{m.points}</td>
                      <td className="px-2 py-1.5">{dateMy(m.lastVisitAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="mt-3 flex items-center justify-between text-sm text-brown-muted">
              <span>{result.rows.length === 0 ? `0 of ${total}` : `${page * PAGE_SIZE + 1}–${page * PAGE_SIZE + result.rows.length} of ${total}`}</span>
              <span className="flex gap-2">
                <button type="button" disabled={page === 0} onClick={() => setPage((p) => p - 1)} className={`${btn} border border-border-mid`}>Previous</button>
                <button type="button" disabled={page + 1 >= pages} onClick={() => setPage((p) => p + 1)} className={`${btn} border border-border-mid`}>Next</button>
              </span>
            </div>
          </>
        )}
      </section>

      {isOwner && <SettingsSection initial={settings} loadError={settingsError} />}
      {hasRewards && <RewardsSection isOwner={isOwner} />}
      {isOwner && hasRewards && <ReturningMembers />}
      {isOwner && <EarnProblems />}
    </div>
    {/* outside the space-y list: its margin-top would push the fixed panel 16 px down (seen in the browser) */}
    {selected && (
      <MemberPanel member={selected} isOwner={isOwner} hasRewards={hasRewards} onClose={() => setSelected(null)}
        onChanged={reload} onDeleted={() => { setSelected(null); reload() }} />
    )}
    </>
  )
}

function MemberPanel({ member, isOwner, hasRewards, onClose, onChanged, onDeleted }: {
  member: MemberRow
  isOwner: boolean
  hasRewards: boolean   // the birthday row only with Craft Rewards installed
  onClose: () => void
  onChanged: () => void
  onDeleted: () => void
}) {
  const [ledger, setLedger] = useState<MemberLedger | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [key, setKey] = useState(0)
  const [amount, setAmount] = useState('')
  const [reason, setReason] = useState('')
  const [formError, setFormError] = useState<string | null>(null)
  const [confirm, setConfirm] = useState<ConfirmRequest | null>(null)
  const [busy, setBusy] = useState(false)
  const [bday, setBday] = useState<{ day: string; month: string } | null>(null)   // the owner's Change form while open
  const [bdayError, setBdayError] = useState<string | null>(null)                 // shown by the selects, not under Adjust
  useEffect(() => {
    let live = true
    setError(null)
    fetchLedger(member.id).then((l) => { if (live) setLedger(l) }, (e: unknown) => { if (live) setError(readableError(e)) })
    return () => { live = false }
  }, [member.id, key])

  const phone = formatPhone(member.phone)
  const points = ledger?.member.points ?? member.points
  const runAction = async (fn: () => Promise<void>) => {
    setBusy(true); setFormError(null)
    try { await fn() } catch (e) { setFormError(readableError(e)) } finally { setBusy(false) }
  }
  const adjust = (e: FormEvent) => {
    e.preventDefault()
    const c = checkAdjust(amount, reason)
    if ('error' in c) { setFormError(c.error); return }
    setFormError(null)
    setConfirm({
      title: 'Adjust points', confirmLabel: 'Adjust points',
      message: `${signedPoints(c.points)} points for ${phone}. Reason: ${reason.trim()}`,
      onConfirm: () => void runAction(async () => {
        await adjustPoints(member.id, c.points, reason.trim())
        setAmount(''); setReason(''); setKey((k) => k + 1); onChanged()
      }),
    })
  }
  const saveBirthday = () => {
    if (!bday || busy) return
    const day = Number(bday.day), month = Number(bday.month)
    const problem = birthdayProblem(day, month)
    if (problem) { setBdayError(problem); return }
    setBusy(true); setBdayError(null)
    setMemberBirthday(member.id, day, month).then(
      () => { setBday(null); setKey((k) => k + 1) },
      (e: unknown) => setBdayError(readableError(e)),
    ).finally(() => setBusy(false))
  }
  const remove = () => setConfirm({
    title: DELETE_CONFIRM, confirmLabel: 'Delete member', danger: true,
    onConfirm: () => void runAction(async () => { await deleteMember(member.id); onDeleted() }),
  })

  return (
    <div className="fixed inset-0 z-40 flex justify-end bg-black/30" onClick={busy ? undefined : onClose}>
      <aside role="dialog" aria-modal="true" aria-label={`Member ${phone}`} onClick={(e) => e.stopPropagation()}
        className="flex h-full w-full max-w-xl flex-col overflow-y-auto bg-card p-5 shadow-card">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold text-brown-dark">{phone}</h2>
            <p className="text-sm text-brown-muted">{points} {points === 1 ? 'point' : 'points'} · joined {dateMy(member.joinedAt)}</p>
            {hasRewards && ledger && !bday && (
              <p className="mt-1 flex items-center gap-2 text-sm text-brown-muted">
                {birthdayText(ledger.member.birthdayDay, ledger.member.birthdayMonth)
                  ? `Birthday ${birthdayText(ledger.member.birthdayDay, ledger.member.birthdayMonth)}` : 'Birthday not set'}
                {isOwner && (
                  <button type="button" disabled={busy} className="underline disabled:opacity-40"
                    onClick={() => { setBdayError(null); setBday({ day: String(ledger.member.birthdayDay ?? ''), month: String(ledger.member.birthdayMonth ?? '') }) }}>
                    Change
                  </button>
                )}
              </p>
            )}
            {hasRewards && isOwner && bday && (
              <div role="group" aria-label="Birthday" className="mt-2 flex flex-wrap items-center gap-2">
                <select aria-label="Day" value={bday.day} disabled={busy} className={input}
                  onChange={(e) => { setBday({ ...bday, day: e.target.value }); setBdayError(null) }}>
                  <option value="">Day</option>
                  {Array.from({ length: 31 }, (_, i) => <option key={i} value={String(i + 1)}>{i + 1}</option>)}
                </select>
                <select aria-label="Month" value={bday.month} disabled={busy} className={input}
                  onChange={(e) => { setBday({ ...bday, month: e.target.value }); setBdayError(null) }}>
                  <option value="">Month</option>
                  {MONTHS.map((m, i) => <option key={m} value={String(i + 1)}>{m}</option>)}
                </select>
                <button type="button" aria-label="Save birthday" disabled={busy || !bday.day || !bday.month} onClick={saveBirthday}
                  className={`${btn} bg-brown-btn text-white hover:bg-brown-btn-hover`}>Save</button>
                <button type="button" disabled={busy} onClick={() => { setBday(null); setBdayError(null) }}
                  className={`${btn} border border-border-mid`}>Cancel</button>
                {bdayError && <p role="alert" className="basis-full rounded bg-red-50 p-2 text-sm text-red-700">{bdayError}</p>}
              </div>
            )}
          </div>
          <button type="button" aria-label="Close" onClick={onClose} className="flex h-10 w-10 items-center justify-center rounded-lg border border-border-mid"><X size={18} /></button>
        </div>

        <h3 className="mt-5 text-sm font-semibold">Ledger</h3>
        {error ? <p role="alert" className="mt-2 rounded bg-red-50 p-2 text-sm text-red-700">Could not load the ledger: {error}</p>
          : !ledger ? <p className="mt-2 text-sm text-brown-muted">Loading…</p>
          : ledger.entries.length === 0 ? <p className="mt-2 text-sm text-brown-muted">No points yet.</p>
          : (
            <div className="mt-2 overflow-x-auto">
              <table className="w-full text-sm" aria-label="Ledger">
                <thead>
                  <tr className="text-left text-xs text-brown-muted">
                    <th className="px-2 py-1">Date</th><th className="px-2 py-1">Outlet</th><th className="px-2 py-1">Kind</th>
                    <th className="px-2 py-1 text-right">Points</th><th className="px-2 py-1">Bill no. / reason</th><th className="px-2 py-1">Staff</th>
                  </tr>
                </thead>
                <tbody>
                  {ledger.entries.map((x) => (
                    <tr key={x.id} className="border-t border-border">
                      <td className="whitespace-nowrap px-2 py-1">{dateTimeMy(x.at)}</td>
                      <td className="px-2 py-1">{x.branchName ?? '—'}</td>
                      <td className="px-2 py-1">{kindLabel(x.kind)}</td>
                      <td className="px-2 py-1 text-right tabular-nums">{signedPoints(x.points)}</td>
                      <td className="px-2 py-1">{billOrReason(x)}</td>
                      <td className="px-2 py-1">{x.staffName ?? '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

        {isOwner && (
          <form onSubmit={adjust} className="mt-6 space-y-2 border-t border-border pt-4" aria-label="Adjust points">
            <h3 className="text-sm font-semibold">Adjust points</h3>
            <div className="flex flex-wrap gap-2">
              <input aria-label="Points (+ or −)" placeholder="+20 or -20" inputMode="text" value={amount}
                onChange={(e) => { setAmount(e.target.value); setFormError(null) }} className={`${input} w-32`} />
              <input aria-label="Reason" placeholder="Reason" value={reason} maxLength={REASON_MAX}
                onChange={(e) => { setReason(e.target.value); setFormError(null) }} className={`${input} min-w-0 flex-1`} />
              <button type="submit" disabled={busy} className={`${btn} bg-brown-btn text-white hover:bg-brown-btn-hover`}>Adjust points</button>
            </div>
          </form>
        )}
        {formError && <p role="alert" className="mt-2 rounded bg-red-50 p-2 text-sm text-red-700">{formError}</p>}
        {isOwner && (
          <div className="mt-6 border-t border-border pt-4">
            <button type="button" disabled={busy} onClick={remove} className={`${btn} border border-red-300 text-red-700`}>Delete member</button>
          </div>
        )}
      </aside>
      {confirm && (
        // its own clicks stay inside: a tap on the confirm's backdrop cancels the confirm, not the panel
        <div onClick={(e) => e.stopPropagation()}>
          <ConfirmDialog {...confirm} busy={busy} onCancel={() => setConfirm(null)}
            onConfirm={() => { const c = confirm; setConfirm(null); c.onConfirm() }} />
        </div>
      )}
    </div>
  )
}

function EarnProblems() {
  const [rows, setRows] = useState<EarnFailure[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [key, setKey] = useState(0)
  const [confirm, setConfirm] = useState<ConfirmRequest | null>(null)
  const [busy, setBusy] = useState(false)
  const [rowError, setRowError] = useState<string | null>(null)
  useEffect(() => {
    let live = true
    fetchEarnFailures().then((r) => { if (live) { setRows(r); setError(null) } }, (e: unknown) => { if (live) setError(readableError(e)) })
    return () => { live = false }
  }, [key])
  const markDone = (f: EarnFailure) => setConfirm({
    title: MARK_DONE_CONFIRM, message: `Bill ${f.billNo ?? '—'} leaves this list.`, confirmLabel: 'Mark done',
    onConfirm: () => {
      setBusy(true); setRowError(null)
      resolveEarnFailure(f.id).then(
        () => { setRows((rs) => (rs ?? []).filter((x) => x.id !== f.id)); setKey((k) => k + 1) },
        (e: unknown) => setRowError(readableError(e)),
      ).finally(() => setBusy(false))
    },
  })
  if (error) return <p role="alert" className="rounded bg-red-50 p-3 text-sm text-red-700">Could not load the earn problems: {error}</p>
  if (!rows || rows.length === 0) return null
  return (
    <section className="rounded-xl border border-amber-300 bg-amber-50 p-4" aria-label="Earn problems">
      <h2 className="font-semibold">Earn problems</h2>
      <p className="mt-1 text-sm text-amber-800">{EARN_HINT}</p>
      <div className="mt-3 overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-xs text-brown-muted">
              <th className="px-2 py-1">Bill no.</th><th className="px-2 py-1">Outlet</th><th className="px-2 py-1">Time</th><th className="px-2 py-1">Error</th>
              <th className="px-2 py-1"><span className="sr-only">Action</span></th>
            </tr>
          </thead>
          <tbody>
            {rows.map((f) => (
              <tr key={f.id} className="border-t border-amber-200">
                <td className="px-2 py-1">{f.billNo ?? '—'}</td>
                <td className="px-2 py-1">{f.branchName ?? '—'}</td>
                <td className="whitespace-nowrap px-2 py-1">{dateTimeMy(f.at)}</td>
                <td className="px-2 py-1">{f.error}</td>
                <td className="px-2 py-1 text-right">
                  <button type="button" disabled={busy} onClick={() => markDone(f)}
                    className={`${btn} whitespace-nowrap border border-amber-400 bg-card`}>Mark done</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {rowError && <p role="alert" className="mt-2 rounded bg-red-50 p-2 text-sm text-red-700">{rowError}</p>}
      {confirm && (
        <ConfirmDialog {...confirm} busy={busy} onCancel={() => setConfirm(null)}
          onConfirm={() => { const c = confirm; setConfirm(null); c.onConfirm() }} />
      )}
    </section>
  )
}
