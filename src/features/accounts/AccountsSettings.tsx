import { useCallback, useEffect, useState } from 'react'
import { Button, Card, PageHeader } from '../../shared/components/ui'
import { callAutocount, deleteManual, fetchMaster, fetchSyncSummary, saveManual } from './accountsApi'
import { MANUAL_KINDS, SYNCED_KINDS, type MasterKind, type MasterRow } from './types'

const KIND_LABEL: Record<MasterKind, string> = {
  account: 'Accounts', debtor: 'Customers', creditor: 'Suppliers', product: 'Products', payment_method: 'Payment methods',
  department: 'Departments', location: 'Locations', tax_code: 'Tax codes', journal_type: 'Journal types', credit_term: 'Credit terms',
}

const INPUT = 'rounded-lg border border-border-mid bg-white px-3 h-9 text-sm'

function ManualList({ kind }: { kind: MasterKind }) {
  const [rows, setRows] = useState<MasterRow[]>([])
  const [code, setCode] = useState('')
  const [name, setName] = useState('')
  const [error, setError] = useState<string | null>(null)
  const load = useCallback(() => fetchMaster(kind, false).then(setRows).catch(e => setError(e instanceof Error ? e.message : String(e))), [kind])
  useEffect(() => { load() }, [load])

  const run = async (step: () => Promise<void>) => {
    setError(null)
    try { await step(); setCode(''); setName(''); await load() } catch (e) { setError(e instanceof Error ? e.message : String(e)) }
  }

  return (
    <Card>
      <h3 className="text-sm font-medium text-brown-dark mb-1">{KIND_LABEL[kind]}</h3>
      <p className="text-xs text-brown-muted mb-3">AutoCount does not share this list. Type each code exactly as it appears in AutoCount.</p>
      {error && <p className="text-sm text-bad mb-2">{error}</p>}
      <ul className="text-sm mb-3">
        {rows.map(r => (
          <li key={r.code} className="flex items-center justify-between border-t border-border-mid/60 py-1.5">
            <span><span className="font-mono text-xs">{r.code}</span> <span className="text-brown-muted">{r.name}</span></span>
            <button type="button" className="text-xs text-brown-muted hover:text-bad" aria-label={`Remove ${r.code}`}
              onClick={() => run(() => deleteManual(kind, r.code))}>Remove</button>
          </li>
        ))}
        {rows.length === 0 && <li className="text-brown-muted border-t border-border-mid/60 py-1.5">None yet.</li>}
      </ul>
      <div className="flex gap-2 flex-wrap">
        <input aria-label={`${KIND_LABEL[kind]} code`} placeholder="Code" className={`${INPUT} w-32`} value={code} onChange={e => setCode(e.target.value)} />
        <input aria-label={`${KIND_LABEL[kind]} name`} placeholder="Name" className={`${INPUT} flex-1 min-w-32`} value={name} onChange={e => setName(e.target.value)} />
        <Button size="sm" variant="secondary" disabled={!code.trim()} onClick={() => run(() => saveManual(kind, code, name))}>Add</Button>
      </div>
    </Card>
  )
}

export default function AccountsSettingsPage() {
  const [summary, setSummary] = useState<{ counts: Record<string, number>; lastSync: string | null } | null>(null)
  const [busy, setBusy] = useState<'test' | 'sync' | null>(null)
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null)

  const load = useCallback(() => fetchSyncSummary(SYNCED_KINDS).then(setSummary).catch(e => setMessage({ ok: false, text: e instanceof Error ? e.message : String(e) })), [])
  useEffect(() => { load() }, [load])

  const test = async () => {
    setBusy('test'); setMessage(null)
    const r = await callAutocount<{ companyName: string }>({ action: 'test_connection' })
    setMessage(r.ok ? { ok: true, text: `Connected to ${r.data.companyName}` } : { ok: false, text: r.error })
    setBusy(null)
  }

  const sync = async () => {
    setBusy('sync'); setMessage(null)
    const r = await callAutocount<{ counts: Record<string, number>; errors: Record<string, string> }>({ action: 'sync_master' })
    if (!r.ok) setMessage({ ok: false, text: r.error })
    else {
      const failed = Object.entries(r.data.errors)
      setMessage(failed.length
        ? { ok: false, text: `Synced, except: ${failed.map(([k, v]) => `${KIND_LABEL[k as MasterKind] ?? k} (${v})`).join('; ')}` }
        : { ok: true, text: 'Master data is up to date' })
    }
    await load()
    setBusy(null)
  }

  return (
    <div className="mx-auto max-w-5xl p-4 sm:p-6">
      <PageHeader eyebrow="Accounts" title="Accounts Settings" subtitle="The link to AutoCount Cloud Accounting" />
      <Card className="mb-4">
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <div>
            <h3 className="text-sm font-medium text-brown-dark">AutoCount connection</h3>
            <p className="text-xs text-brown-muted">The API key is kept on the server. It is never shown here.</p>
          </div>
          <div className="flex gap-2">
            <Button variant="secondary" disabled={busy !== null} onClick={test}>{busy === 'test' ? 'Testing…' : 'Test connection'}</Button>
            <Button disabled={busy !== null} onClick={sync}>{busy === 'sync' ? 'Syncing…' : 'Sync now'}</Button>
          </div>
        </div>
        {message && <p className={`text-sm mt-3 ${message.ok ? 'text-ok' : 'text-bad'}`}>{message.text}</p>}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mt-4">
          {SYNCED_KINDS.map(k => (
            <div key={k}><p className="text-xs text-brown-muted">{KIND_LABEL[k]}</p><p className="text-lg font-semibold text-brown-dark">{summary ? summary.counts[k] ?? 0 : '–'}</p></div>
          ))}
        </div>
        <p className="text-xs text-brown-muted mt-3">
          {summary?.lastSync ? `Last synced ${new Date(summary.lastSync).toLocaleString('en-MY', { timeZone: 'Asia/Kuala_Lumpur' })}. Syncs by itself every night at 3:00 am.` : 'Not synced yet. Press Sync now.'}
        </p>
      </Card>
      <div className="grid gap-4 lg:grid-cols-3">
        {MANUAL_KINDS.map(k => <ManualList key={k} kind={k} />)}
      </div>
    </div>
  )
}
