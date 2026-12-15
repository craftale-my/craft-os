import { useEffect, useMemo, useState } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { useAuth } from '../auth/AuthContext'
import { businessDateMYT } from '../../shared/lib/procurement'
import { Button, ButtonLink, Card, PageHeader } from '../../shared/components/ui'
import { fetchDocument, fetchDraft, saveDraft, sendNow, submitDraft } from './accountsApi'
import { TYPE_LABEL, isLedgerType, viewPath } from './docs'
import { DraftStatusBadge } from './DraftStatusBadge'
import { canEdit, skipsApproval } from './draftStatus'
import { DiscardButton } from './DiscardButton'
import { formatCents } from './journal'
import type { AcDraft, LedgerDocType } from './types'
import { toViewModel, type ViewModel } from './view'

const LIST = '/accounts/voids'
const LABEL = 'block text-xs font-medium text-brown-muted mb-1'

export default function VoidFormPage() {
  const { id } = useParams()
  const [params] = useSearchParams()
  // One component serves a new void and a saved one; a key keeps one's state out of the other.
  return <VoidForm key={`${id ?? 'new'}/${params.get('type') ?? ''}/${params.get('no') ?? ''}`} />
}

const message = (e: unknown) => (e instanceof Error ? e.message : String(e))

function VoidForm() {
  const { id } = useParams()
  const [params] = useSearchParams()
  const navigate = useNavigate()
  const { staff } = useAuth()
  const today = useMemo(() => businessDateMYT(new Date()), [])
  const [draftId] = useState(() => (id ?? crypto.randomUUID()).toLowerCase())
  const [draft, setDraft] = useState<AcDraft | null>(null)
  const [target, setTarget] = useState<{ docType: LedgerDocType; docNo: string } | null>(null)
  const [vm, setVm] = useState<ViewModel | null>(null)
  const [reason, setReason] = useState('')
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [problems, setProblems] = useState<string[]>([])
  const [error, setError] = useState<string | null>(null)
  const [missing, setMissing] = useState<string | null>(null)

  const queryType = params.get('type') ?? ''
  const queryNo = params.get('no') ?? ''

  useEffect(() => {
    let alive = true
    ;(async () => {
      try {
        let t: { docType: LedgerDocType; docNo: string } | null = null
        if (id) {
          const existing = await fetchDraft(id)
          if (!alive) return
          if (!existing || existing.doc_type !== 'void') { setMissing('This document does not exist.'); return }
          const p = (existing.payload.target ?? {}) as Record<string, unknown>
          if (typeof p.docType === 'string' && isLedgerType(p.docType) && typeof p.docNo === 'string') t = { docType: p.docType, docNo: p.docNo }
          setDraft(existing)
          setReason(typeof existing.payload.voidReason === 'string' ? existing.payload.voidReason : '')
        } else if (isLedgerType(queryType) && queryNo) {
          t = { docType: queryType, docNo: queryNo }
        } else {
          setMissing('Open a document and press Void to start one.')
          return
        }
        if (!t) { setMissing('This void names no document.'); return }
        setTarget(t)
        // A saved void still opens when AutoCount cannot be reached: the page then shows only what the draft holds.
        try {
          const r = await fetchDocument(t.docType, t.docNo)
          if (!alive) return
          setVm(toViewModel(t.docType, r.document))
        } catch (e) {
          if (!alive) return
          if (!id) { setMissing(message(e)); return }
          setError(message(e))
        }
      } catch (e) {
        if (alive) setError(message(e))
      } finally {
        if (alive) setLoading(false)
      }
    })()
    return () => { alive = false }
  }, [id, queryType, queryNo])

  const editable = draft ? canEdit(draft, staff?.id) : !id && !missing
  const alreadyVoid = !!vm?.cancelled && !draft
  const isKnockOff = target?.docType === 'knock_off'
  const word = isKnockOff ? 'Delete knock-off' : 'Void'
  // The void of a quotation needs no approval: submitting it sends it.
  const direct = skipsApproval(target?.docType)

  const save = async (thenSubmit: boolean) => {
    if (!target) return
    setError(null)
    const found = []
    if (!reason.trim()) found.push('Give the reason for the void')
    if (reason.trim().length > 300) found.push('The reason is over 300 characters')
    setProblems(found)
    if (found.length) return
    setBusy(true)
    try {
      await saveDraft({
        id: draftId, docType: 'void', payload: { target, voidReason: reason.trim(), docDate: today }, docDate: today,
        partyCode: null, total: vm?.total != null ? vm.total / 100 : draft?.total ?? 0, description: `Void ${target.docNo}`,
      })
      if (thenSubmit) {
        await submitDraft(draftId)
        if (direct) await sendNow(draftId)
      }
      navigate(LIST)
    } catch (e) {
      setError(message(e))
    } finally {
      setBusy(false)
    }
  }

  const header = (
    <PageHeader eyebrow="Accounts" title={target ? `${word} ${target.docNo}` : 'Void'}
      subtitle={direct ? 'Nothing is voided in AutoCount until you send it' : 'Nothing is voided in AutoCount until someone else approves it'}
      actions={<>
        {draft && <DraftStatusBadge status={draft.status} voided={!!draft.voided_at} />}
        {target && <ButtonLink to={viewPath(target.docType, target.docNo)} variant="secondary">View document</ButtonLink>}
        <ButtonLink to={LIST} variant="ghost">Back</ButtonLink>
      </>} />
  )

  if (loading) return <p className="p-6 text-sm text-brown-muted">Loading…</p>
  if (missing) {
    return <div className="mx-auto max-w-3xl p-4 sm:p-6">{header}<Card className="border border-bad/25"><p className="text-sm text-bad">{missing}</p></Card></div>
  }

  return (
    <div className="mx-auto max-w-3xl p-4 sm:p-6">
      {header}
      {draft?.status === 'rejected' && draft.reject_reason && (
        <Card className="mb-4 border border-bad/25"><p className="text-sm text-bad"><strong>Rejected:</strong> <span>{draft.reject_reason}</span></p></Card>
      )}
      {draft && (draft.status === 'failed' || draft.status === 'unknown' || draft.status === 'needs_review') && draft.last_error && (
        <Card className="mb-4 border border-bad/25"><p className="text-sm text-bad"><strong>AutoCount said:</strong> <span>{draft.last_error}</span></p></Card>
      )}
      {alreadyVoid && <Card className="mb-4 border border-bad/25"><p className="text-sm text-bad">This document is already void.</p></Card>}

      {target && vm && (
        <Card className="mb-4">
          <p className="text-xs text-brown-muted mb-3">{`${TYPE_LABEL[target.docType]}${isKnockOff ? ' (a knock-off is deleted, not voided)' : ''}`}</p>
          <div className="grid gap-4 sm:grid-cols-4">
            <div><p className={LABEL}>Number</p><p className="text-sm text-brown-dark">{vm.docNo || target.docNo}</p></div>
            <div><p className={LABEL}>Date</p><p className="text-sm text-brown-dark">{vm.docDate}</p></div>
            <div><p className={LABEL}>Party</p><p className="text-sm text-brown-dark">{[vm.partyCode, vm.partyName].filter(Boolean).join(' · ')}</p></div>
            <div><p className={LABEL}>Total</p><p className="text-sm text-brown-dark">{vm.total === null ? '' : formatCents(vm.total)}</p></div>
          </div>
        </Card>
      )}

      {!alreadyVoid && (
        <Card className="mb-4">
          <label className={LABEL} htmlFor="vf-reason">Reason</label>
          <textarea id="vf-reason" className="w-full rounded-lg border border-border-mid bg-white px-3 py-2 text-sm text-brown-dark disabled:bg-cream disabled:text-brown-muted"
            rows={3} maxLength={300} disabled={!editable} value={reason} onChange={e => setReason(e.target.value)} />
        </Card>
      )}

      {problems.length > 0 && (
        <Card className="mb-4 border border-bad/25"><ul role="alert" className="text-sm text-bad list-disc pl-5">{problems.map(p => <li key={p}>{p}</li>)}</ul></Card>
      )}
      {error && <Card className="mb-4 border border-bad/25"><p role="alert" className="text-sm text-bad">{error}</p></Card>}

      {!(editable && !alreadyVoid) && (
        <div className="flex justify-end"><DiscardButton draft={draft} backTo={LIST} disabled={busy} /></div>
      )}
      {editable && !alreadyVoid && (
        <div className="flex gap-3 justify-end">
          <DiscardButton draft={draft} backTo={LIST} disabled={busy} />
          <Button variant="secondary" disabled={busy} onClick={() => save(false)}>Save draft</Button>
          <Button disabled={busy} onClick={() => save(true)}>{direct ? 'Send to AutoCount' : 'Submit for approval'}</Button>
        </div>
      )}
    </div>
  )
}
