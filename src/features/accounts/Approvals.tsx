import { useCallback, useEffect, useState } from 'react'
import { useAuth } from '../auth/AuthContext'
import { Button, Card, PageHeader } from '../../shared/components/ui'
import { approveDraft, callAutocount, fetchDrafts, fetchStaffNames, rejectDraft, resolveDraft, retryDraft } from './accountsApi'
import { DraftStatusBadge } from './DraftStatusBadge'
import { DraftSummary } from './DraftSummary'
import { TYPE_LABEL } from './docs'
import { canApprove, canResolve, canRetry } from './draftStatus'
import { formatCents } from './journal'
import type { AcDraft } from './types'

const PUSH_NOTE: Record<string, string> = {
  failed_validation: 'Approved, but AutoCount refused it. It went back to the person who entered it.',
  failed_auth: 'Approved, but AutoCount refused the API key. Check Accounts Settings, then press Retry.',
  rate_limited: 'Approved. AutoCount is busy; it will be sent within 5 minutes.',
  unknown: 'Approved. AutoCount has not confirmed it yet; Craft OS checks again within 5 minutes and never sends it twice.',
  needs_review: 'Approved. AutoCount accepted it but did not give its number: find it in AutoCount and enter the number below.',
}
/** After a receipt or payment posted but the knock-off that settles its invoices or bills did not: what happened to it. */
const SETTLE_NOTE: Record<string, string> = {
  failed_validation: 'AutoCount refused the knock-off against the {docs} it settles. Look under Open Items.',
  failed_auth: 'AutoCount refused the API key for the knock-off against the {docs} it settles. Check Accounts Settings, then press Retry under Open Items.',
  rate_limited: 'AutoCount is busy. The knock-off against the {docs} it settles will be sent within 5 minutes; look under Open Items.',
  unknown: 'AutoCount has not confirmed the knock-off against the {docs} it settles yet. Craft OS checks again within 5 minutes and never sends it twice; look under Open Items.',
  needs_review: 'AutoCount accepted the knock-off against the {docs} it settles but did not give its number. Someone needs to check it under Open Items.',
}
const SETTLE_NOTE_OTHER = 'The knock-off against the {docs} it settles is not through yet. Look under Open Items.'

const PUSH_NOTE_OTHER = 'Approved, but AutoCount did not confirm it yet. Craft OS will check again.'

/** The push call's answer when another push (the queue, or a second click) already holds the document. */
const BEING_SENT = /not waiting to be sent/i

export default function ApprovalsPage() {
  const { staff } = useAuth()
  const [rows, setRows] = useState<AcDraft[]>([])
  const [names, setNames] = useState<Record<string, string>>({})
  const [loading, setLoading] = useState(true)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [rejecting, setRejecting] = useState<string | null>(null)
  const [reason, setReason] = useState('')
  const [docNos, setDocNos] = useState<Record<string, string>>({})
  const [note, setNote] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    try {
      const list = await fetchDrafts({ statuses: ['submitted', 'failed', 'unknown', 'needs_review'] })
      setRows(list)
      setNames(await fetchStaffNames(list.map(d => d.created_by)))
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { load() }, [load])

  const act = async (id: string, step: () => Promise<void>, push: boolean) => {
    const type = rows.find(x => x.id === id)?.doc_type
    setBusyId(id); setError(null); setNote(null)
    try {
      await step()
      if (push) {
        const r = await callAutocount<{ outcome: string; settlement?: string | null }>({ action: 'push', draftId: id })
        if (!r.ok) {
          setNote(BEING_SENT.test(r.error) ? 'Approved. It is being sent.'
            : `Approved. Sending failed for now (${r.error}); it will be retried within 5 minutes.`)
        } else if (r.data.outcome !== 'posted') {
          setNote(PUSH_NOTE[r.data.outcome] ?? PUSH_NOTE_OTHER)
        } else if (r.data.settlement && r.data.settlement !== 'posted') {
          const what = type === 'payment' ? 'payment' : 'receipt'
          const docs = type === 'payment' ? 'bills' : 'invoices'
          setNote(`The ${what} is posted. ${(SETTLE_NOTE[r.data.settlement] ?? SETTLE_NOTE_OTHER).replace('{docs}', docs)}`)
        }
      }
      setRejecting(null); setReason('')
      await load()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusyId(null)
    }
  }

  return (
    <div className="mx-auto max-w-5xl p-4 sm:p-6">
      <PageHeader eyebrow="Accounts" title="Approvals" subtitle="Nothing reaches AutoCount until someone other than its author approves it. Quotations need no approval" />
      {error && <Card className="mb-4 border border-bad/25"><p className="text-sm text-bad">{error}</p></Card>}
      {note && <Card className="mb-4" tone="white"><p className="text-sm text-brown-dark">{note}</p></Card>}
      {loading && <p className="text-sm text-brown-muted">Loading…</p>}
      {!loading && rows.length === 0 && <Card><p className="text-sm text-brown-muted">Nothing is waiting.</p></Card>}

      <div className="space-y-4">
        {rows.map(d => {
          const docNo = docNos[d.id] ?? ''
          const mine = d.created_by === staff?.id
          return (
            <Card key={d.id} data-draft={d.id}>
              <div className="flex items-start justify-between gap-3 flex-wrap">
                <div>
                  <p className="text-xs text-brown-muted">{TYPE_LABEL[d.doc_type]} · {d.doc_date}</p>
                  <p className="text-base font-medium text-brown-dark">{d.description || '(no description)'}</p>
                  <p className="text-xs text-brown-muted">{`Entered by ${names[d.created_by] ?? 'someone'}`}</p>
                </div>
                <div className="text-right">
                  <DraftStatusBadge status={d.status} voided={!!d.voided_at} changed={!!d.amended_at} />
                  <p className="text-lg font-semibold text-brown-dark mt-1">RM {formatCents(Math.round(d.total * 100))}</p>
                </div>
              </div>

              <DraftSummary d={d} />

              {d.last_error && <p className="text-sm text-bad mt-3">{d.last_error}</p>}

              {canResolve(d) && (
                <div className="mt-3 rounded-lg border border-border-mid p-3">
                  <p className="text-sm text-brown-dark">Craft OS cannot tell whether AutoCount has this document. Look for it in AutoCount (reference {d.push_ref}).</p>
                  <div className="flex gap-2 items-end flex-wrap mt-2">
                    <div>
                      <label className="block text-xs font-medium text-brown-muted mb-1" htmlFor={`docno-${d.id}`}>AutoCount document no.</label>
                      <input id={`docno-${d.id}`} className="rounded-lg border border-border-mid h-9 px-3 text-sm" value={docNo}
                        onChange={e => setDocNos(m => ({ ...m, [d.id]: e.target.value }))} />
                    </div>
                    <Button disabled={!docNo.trim() || busyId === d.id}
                      onClick={() => act(d.id, () => resolveDraft(d.id, 'mark_posted', docNo.trim()), false)}>Mark as posted</Button>
                    <Button variant="secondary" disabled={busyId === d.id}
                      onClick={() => act(d.id, () => resolveDraft(d.id, 'send_again', null), true)}>Not in AutoCount, send again</Button>
                  </div>
                </div>
              )}

              {d.status === 'submitted' && mine && (
                <p className="text-sm text-brown-muted mt-3">You entered this, so someone else must approve it.</p>
              )}

              <div className="flex gap-2 justify-end mt-4 flex-wrap">
                {canRetry(d) && <Button disabled={busyId === d.id} onClick={() => act(d.id, () => retryDraft(d.id), true)}>Retry</Button>}
                {canApprove(d, staff?.id) && rejecting !== d.id && (
                  <>
                    <Button variant="secondary" disabled={busyId === d.id} onClick={() => { setRejecting(d.id); setReason('') }}>Reject</Button>
                    <Button disabled={busyId === d.id} onClick={() => act(d.id, () => approveDraft(d.id), true)}>Approve</Button>
                  </>
                )}
              </div>

              {rejecting === d.id && (
                <div className="mt-3">
                  <label className="block text-xs font-medium text-brown-muted mb-1" htmlFor={`rej-${d.id}`}>Reason for rejecting</label>
                  <textarea id={`rej-${d.id}`} className="w-full rounded-lg border border-border-mid px-3 py-2 text-sm" maxLength={500}
                    value={reason} onChange={e => setReason(e.target.value)} />
                  <div className="flex gap-2 justify-end mt-2">
                    <Button variant="ghost" onClick={() => setRejecting(null)}>Cancel</Button>
                    <Button variant="danger" disabled={!reason.trim() || busyId === d.id}
                      onClick={() => act(d.id, () => rejectDraft(d.id, reason.trim()), false)}>Confirm reject</Button>
                  </div>
                </div>
              )}
            </Card>
          )
        })}
      </div>
    </div>
  )
}
