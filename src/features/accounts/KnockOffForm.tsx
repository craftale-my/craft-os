import { useEffect, useMemo, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { useAuth } from '../auth/AuthContext'
import { businessDateMYT } from '../../shared/lib/procurement'
import { Button, ButtonLink, Card, PageHeader } from '../../shared/components/ui'
import { fetchDraft, fetchMaster, fetchOpenItems, saveDraft, submitDraft } from './accountsApi'
import { DraftStatusBadge } from './DraftStatusBadge'
import { ViewLink } from './ViewLink'
import { canEdit } from './draftStatus'
import { DiscardButton } from './DiscardButton'
import { formatCents } from './journal'
import { emptyKo, fromKoPayload, koMatchable, koProblems, koTotals, mergeKoLines, toKoPayload, type KoFormState } from './knockoff'
import type { AcDraft, MasterRow } from './types'

const INPUT = 'w-full rounded-lg border border-border-mid bg-white px-3 h-10 text-sm text-brown-dark disabled:bg-cream disabled:text-brown-muted'
const LABEL = 'block text-xs font-medium text-brown-muted mb-1'

export default function KnockOffFormPage() {
  const { id } = useParams()
  const navigate = useNavigate()
  const { staff } = useAuth()
  const today = useMemo(() => businessDateMYT(new Date()), [])
  const [draftId] = useState(() => id ?? crypto.randomUUID())
  const [draft, setDraft] = useState<AcDraft | null>(null)
  const [form, setForm] = useState<KoFormState>(() => emptyKo(today))
  const [parties, setParties] = useState<MasterRow[]>([])
  const [loading, setLoading] = useState(true)
  const [opening, setOpening] = useState(false)
  const [busy, setBusy] = useState(false)
  const [problems, setProblems] = useState<string[]>([])
  const [error, setError] = useState<string | null>(null)
  const [openError, setOpenError] = useState<string | null>(null)

  useEffect(() => {
    let alive = true
    ;(async () => {
      try {
        const [debtors, creditors, existing] = await Promise.all([
          fetchMaster('debtor'), fetchMaster('creditor'), id ? fetchDraft(id) : Promise.resolve(null),
        ])
        if (!alive) return
        setParties([...debtors, ...creditors])
        if (id && (!existing || existing.doc_type !== 'knock_off')) setError('This document does not exist.')
        else if (existing) { setDraft(existing); setForm(fromKoPayload(existing.payload, today)) }
      } catch (e) {
        if (alive) setError(e instanceof Error ? e.message : String(e))
      } finally {
        if (alive) setLoading(false)
      }
    })()
    return () => { alive = false }
  }, [id, today])

  // A knock-off Craft OS made to settle a receipt or payment is never edited by hand, whoever entered it.
  const editable = draft ? canEdit(draft, staff?.id) && !draft.parent_id : !id
  const accNo = form.accNo.trim()
  const known = parties.some(p => p.code === accNo)

  // The account's open documents, live from AutoCount, whenever an editable form names a known account.
  useEffect(() => {
    if (!editable || loading || !known || !form.docDate) return
    let alive = true
    setOpenError(null); setOpening(true)
    fetchOpenItems(accNo, form.docDate)
      .then(rows => { if (alive) setForm(f => ({ ...f, lines: mergeKoLines(f.lines, rows) })) })
      .catch(e => { if (alive) setOpenError(e instanceof Error ? e.message : String(e)) })
      .finally(() => { if (alive) setOpening(false) })
    return () => { alive = false }
  }, [editable, loading, known, accNo, form.docDate])

  const totals = koTotals(form.lines)
  const setApply = (docNo: string, docType: string, apply: string) =>
    setForm(f => ({ ...f, lines: f.lines.map(l => (l.docNo === docNo && l.docType === docType ? { ...l, apply } : l)) }))

  const save = async (thenSubmit: boolean) => {
    setError(null)
    const found = thenSubmit ? koProblems(form) : []
    setProblems(found)
    if (found.length) return
    if (!accNo) { setProblems(['Pick a customer or supplier']); return }
    setBusy(true)
    try {
      await saveDraft({
        id: draftId, docType: 'knock_off', payload: toKoPayload(form), docDate: form.docDate || today,
        partyCode: accNo, total: totals.debit / 100, description: '',
      })
      if (thenSubmit) await submitDraft(draftId)
      navigate('/accounts/knockoffs')
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  if (loading) return <p className="p-6 text-sm text-brown-muted">Loading…</p>

  const side = (which: 'debit' | 'credit') => form.lines.filter(l => l.side === which)

  return (
    <div className="mx-auto max-w-5xl p-4 sm:p-6">
      <PageHeader
        eyebrow="Accounts"
        title={id ? 'Knock-off' : 'Open items'}
        subtitle={draft?.autocount_doc_no ? <>AutoCount no. <strong>{draft.autocount_doc_no}</strong></>
          : draft?.parent_id ? 'Created by Craft OS to settle a receipt or payment' : 'Match a customer\'s or supplier\'s open documents against each other'}
        actions={<>{draft && <DraftStatusBadge status={draft.status} voided={!!draft.voided_at} />}<ViewLink draft={draft} /><ButtonLink to="/accounts/knockoffs" variant="ghost">Back</ButtonLink></>}
      />

      {draft?.status === 'rejected' && draft.reject_reason && (
        <Card className="mb-4 border border-bad/25"><p className="text-sm text-bad"><strong>Rejected:</strong> <span>{draft.reject_reason}</span></p></Card>
      )}
      {draft && (draft.status === 'failed' || draft.status === 'unknown' || draft.status === 'needs_review') && draft.last_error && (
        <Card className="mb-4 border border-bad/25"><p className="text-sm text-bad"><strong>AutoCount said:</strong> <span>{draft.last_error}</span></p></Card>
      )}
      {error && <Card className="mb-4 border border-bad/25"><p className="text-sm text-bad">{error}</p></Card>}

      <Card className="mb-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className={LABEL} htmlFor="ko-acc">Customer or supplier</label>
            <input id="ko-acc" list="ko-parties" className={INPUT} disabled={!editable || !!draft} value={form.accNo}
              onChange={e => setForm(f => ({ ...f, accNo: e.target.value, lines: [] }))} />
            <datalist id="ko-parties">{parties.map(p => <option key={`${p.kind}-${p.code}`} value={p.code}>{p.name}</option>)}</datalist>
            <p className="text-[11px] text-brown-muted mt-0.5 truncate">{parties.find(p => p.code === accNo)?.name ?? ''}</p>
          </div>
          <div>
            <label className={LABEL} htmlFor="ko-date">Date</label>
            <input id="ko-date" type="date" className={INPUT} disabled={!editable} value={form.docDate} onChange={e => setForm(f => ({ ...f, docDate: e.target.value }))} />
          </div>
        </div>
        {openError && <p className="text-xs text-bad mt-3">{`Could not load open documents: ${openError}`}</p>}
      </Card>

      {known && !opening && !openError && form.lines.length === 0 && <Card className="mb-4"><p className="text-sm text-brown-muted">Nothing is open on this account.</p></Card>}

      {form.lines.length > 0 && (
        <div className="grid gap-4 lg:grid-cols-2 mb-4">
          {(['debit', 'credit'] as const).map(which => (
            <Card key={which} padded={false} className="overflow-x-auto">
              <div className="p-3 border-b border-border-mid flex items-center justify-between">
                <h2 className="text-sm font-medium text-brown-dark">{which === 'debit' ? 'Debits (invoices, payments made)' : 'Credits (bills, receipts, credit notes)'}</h2>
                <span className="text-sm font-medium">{formatCents(which === 'debit' ? totals.debit : totals.credit)}</span>
              </div>
              <table className="w-full text-sm">
                <thead><tr className="text-left text-xs text-brown-muted border-b border-border-mid">
                  <th className="p-3">Document</th><th className="p-3 text-right">Still open</th><th className="p-3 w-32 text-right">Knock off</th>
                </tr></thead>
                <tbody>
                  {side(which).map(l => (
                    <tr key={`${l.docType}-${l.docNo}`} className="border-b border-border-mid/60">
                      <td className="p-3"><span className="font-mono text-xs">{l.docNo}</span><span className="block text-[11px] text-brown-muted">{l.docDate}</span>{l.gone && <span className="block text-[11px] text-bad">No longer open</span>}</td>
                      <td className="p-3 text-right">{formatCents(Math.round(l.outstanding * 100))}</td>
                      <td className="p-2">
                        {koMatchable(l.docType)
                          ? <input aria-label={`Knock off ${l.docNo}`} inputMode="decimal" className={`${INPUT} text-right`} disabled={!editable} value={l.apply} onChange={e => setApply(l.docNo, l.docType, e.target.value)} />
                          : <span className="block text-right text-[11px] text-brown-muted">Match this one in AutoCount</span>}
                      </td>
                    </tr>
                  ))}
                  {side(which).length === 0 && <tr><td className="p-3 text-brown-muted" colSpan={3}>None.</td></tr>}
                </tbody>
              </table>
            </Card>
          ))}
        </div>
      )}

      {problems.length > 0 && (
        <Card className="mb-4 border border-bad/25"><ul className="text-sm text-bad list-disc pl-5">{problems.map(p => <li key={p}>{p}</li>)}</ul></Card>
      )}

      {!(editable && form.lines.length > 0) && (
        <div className="flex justify-end"><DiscardButton draft={draft} backTo="/accounts/knockoffs" disabled={busy} /></div>
      )}
      {editable && form.lines.length > 0 && (
        <div className="flex gap-3 justify-end">
          <DiscardButton draft={draft} backTo="/accounts/knockoffs" disabled={busy} />
          <Button variant="secondary" disabled={busy} onClick={() => save(false)}>Save draft</Button>
          <Button disabled={busy} onClick={() => save(true)}>Submit for approval</Button>
        </div>
      )}
    </div>
  )
}
