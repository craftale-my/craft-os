// src/features/pos/members/ReturningMembers.tsx
import { useEffect, useRef, useState, type ChangeEvent } from 'react'
import { readableError } from '../checkout/rpcResult'
import { fetchReturningStats, importReturning, type ReturningStats } from './membersApi'
import { IMPORT_MAX, firstColumn, importSummary, listSummary, splitPhones } from './membersView'

const btn = 'min-h-10 rounded-lg px-4 text-sm font-medium disabled:opacity-40'

/** Members → Returning members (loyalty spec §5 "Owner"): the owner pastes or uploads phone numbers (a Feedme member
 *  export); a member whose number is listed gets the returning member points instead of the welcome points. The
 *  counts are member_legacy_import's: accepted (distinct valid numbers sent), refused by the phone rule, and the whole
 *  list with how many of it have joined. Owner only, as the settings are. */
export default function ReturningMembers() {
  const [stats, setStats] = useState<ReturningStats | null>(null)
  const [text, setText] = useState('')
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const busyRef = useRef(false)

  useEffect(() => {
    let live = true
    fetchReturningStats().then((s) => { if (live) setStats(s) },
      (e: unknown) => { if (live) setStatus({ ok: false, text: `Could not load the list: ${readableError(e)}` }) })
    return () => { live = false }
  }, [])

  const upload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''                                         // the same file can be chosen again
    if (!file) return
    try { setText(firstColumn(await file.text())); setStatus(null) } catch (err) { setStatus({ ok: false, text: readableError(err) }) }
  }
  const run = async () => {
    if (busyRef.current) return
    const phones = splitPhones(text)
    if (phones.length === 0) return
    if (phones.length > IMPORT_MAX) { setStatus({ ok: false, text: 'Import at most 5,000 numbers at a time.' }); return }
    busyRef.current = true
    setBusy(true); setStatus(null)
    try {
      const r = await importReturning(phones)
      setStats({ total: r.total, joined: r.joined }); setText('')
      setStatus({ ok: true, text: importSummary(r) })
    } catch (err) { setStatus({ ok: false, text: readableError(err) }) } finally { busyRef.current = false; setBusy(false) }
  }

  return (
    <section className="rounded-xl border border-border bg-card p-4" aria-label="Returning members">
      <h2 className="font-semibold">Returning members</h2>
      <p className="mt-1 text-sm text-brown-muted">Paste or upload phone numbers, one per line.</p>
      <p className="text-sm text-brown-muted">For a file with several columns, the phone number must be in the first column.</p>
      {stats && <p className="mt-1 text-sm">{listSummary(stats)}</p>}
      <textarea aria-label="Phone numbers, one per line" value={text} disabled={busy} rows={5}
        onChange={(e) => { setText(e.target.value); setStatus(null) }}
        className="mt-3 w-full max-w-md rounded-lg border border-border-mid bg-card p-3 text-sm" />
      <div className="mt-2 flex flex-wrap items-center gap-3">
        <button type="button" disabled={busy || splitPhones(text).length === 0} onClick={() => void run()}
          className={`${btn} bg-brown-btn text-white hover:bg-brown-btn-hover`}>{busy ? 'Importing…' : 'Import'}</button>
        <label className="text-sm">
          <span className="sr-only">Upload a list</span>
          <input type="file" accept=".txt,.csv,text/plain,text/csv" disabled={busy} onChange={(e) => void upload(e)} className="text-sm" />
        </label>
      </div>
      {status && <p role={status.ok ? 'status' : 'alert'} className={`mt-2 text-sm ${status.ok ? 'text-green-800' : 'text-red-700'}`}>{status.text}</p>}
    </section>
  )
}
