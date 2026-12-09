import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { Badge, ButtonLink, Card, PageHeader } from '../../shared/components/ui'
import { useAuth } from '../auth/AuthContext'
import { fetchDrafts, fetchMaster, type PartySide } from './accountsApi'
import { DraftStatusBadge } from './DraftStatusBadge'
import { draftPath } from './docs'
import { PARTY_WORDS } from './party'
import type { AcDraft, MasterRow } from './types'

const SHOWN = 200

function PartyList({ side }: { side: PartySide }) {
  const { staff } = useAuth()
  const meId = staff?.id
  const w = PARTY_WORDS[side]
  const [rows, setRows] = useState<MasterRow[] | null>(null)
  const [waiting, setWaiting] = useState<AcDraft[]>([])
  const [error, setError] = useState<string | null>(null)
  const [query, setQuery] = useState('')

  useEffect(() => {
    let alive = true
    setRows(null); setError(null)
    Promise.all([fetchMaster(w.masterKind, false), fetchDrafts({ docType: w.docType })])
      .then(([list, drafts]) => { if (alive) { setRows(list); setWaiting(drafts.filter(d => d.status !== 'posted' && !(d.status === 'rejected' && meId && d.created_by !== meId))) } })
      .catch(e => { if (alive) setError(e instanceof Error ? e.message : String(e)) })
    return () => { alive = false }
  }, [w.masterKind, w.docType, meId])

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase()
    const hit = (rows ?? []).filter(r => !q || r.code.toLowerCase().includes(q) || r.name.toLowerCase().includes(q))
    return { hit, cut: hit.length > SHOWN }
  }, [rows, query])

  return (
    <div className="mx-auto max-w-5xl p-4 sm:p-6">
      <PageHeader eyebrow="Accounts" title={w.Plural} subtitle={`${w.Plural} as AutoCount holds them`}
        actions={<ButtonLink to={`${w.base}/new`}>{`New ${w.one}`}</ButtonLink>} />
      {error && <Card className="mb-4 border border-bad/25"><p className="text-sm text-bad">{error}</p></Card>}

      {waiting.length > 0 && (
        <>
          <h2 className="text-base font-medium text-brown-dark mb-3">Waiting changes</h2>
          <Card padded={false} className="mb-6 overflow-x-auto">
            <table className="w-full text-sm min-w-[480px]"><tbody>
              {waiting.map(d => {
                const to = draftPath(d)
                const label = [d.party_code, d.description].filter(Boolean).join(' · ') || '(no code)'
                return (
                  <tr key={d.id} className="border-b border-border-mid/60 hover:bg-cream">
                    <td className="p-3">{to ? <Link className="text-brown-dark underline-offset-2 hover:underline" to={to}>{label}</Link> : label}</td>
                    <td className="p-3 text-xs text-brown-muted w-24">{d.payload.mode === 'edit' ? 'Change' : 'New'}</td>
                    <td className="p-3 w-40"><DraftStatusBadge status={d.status} voided={!!d.voided_at} /></td>
                  </tr>
                )
              })}
            </tbody></table>
          </Card>
        </>
      )}

      <div className="mb-3">
        <label className="text-xs text-brown-muted" htmlFor="party-search">Search</label>{' '}
        <input id="party-search" className="ml-1 rounded-lg border border-border-mid bg-white h-9 px-3 text-sm w-64 max-w-full" placeholder="Code or name"
          value={query} onChange={e => setQuery(e.target.value)} />
      </div>
      <Card padded={false} className="overflow-x-auto">
        {rows === null && !error && <p className="p-4 text-sm text-brown-muted">Loading…</p>}
        {rows && (
          <table className="w-full text-sm min-w-[480px]">
            <thead><tr className="text-left text-xs text-brown-muted border-b border-border-mid"><th className="p-3 w-40">Code</th><th className="p-3">Name</th><th className="p-3 w-28" /></tr></thead>
            <tbody>
              {shown.hit.slice(0, SHOWN).map(r => (
                <tr key={r.code} className="border-b border-border-mid/60 hover:bg-cream">
                  <td className="p-3 font-mono text-xs"><Link className="text-brown-dark underline-offset-2 hover:underline" to={`${w.base}/${encodeURIComponent(r.code)}`}>{r.code}</Link></td>
                  <td className="p-3">{r.name}</td>
                  <td className="p-3">{!r.is_active && <Badge>Inactive</Badge>}</td>
                </tr>
              ))}
              {shown.hit.length === 0 && <tr><td className="p-4 text-brown-muted" colSpan={3}>{`No ${w.plural} match.`}</td></tr>}
            </tbody>
          </table>
        )}
      </Card>
      {shown.cut && <p className="text-xs text-brown-muted mt-2">{`Showing the first ${SHOWN}. Search to narrow the list.`}</p>}
    </div>
  )
}

export const CustomerListPage = () => <PartyList side="customer" />
export const SupplierListPage = () => <PartyList side="supplier" />
