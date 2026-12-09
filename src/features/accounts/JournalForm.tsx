import { useEffect, useMemo, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { useAuth } from '../auth/AuthContext'
import { businessDateMYT } from '../../shared/lib/procurement'
import { Button, ButtonLink, Card, PageHeader } from '../../shared/components/ui'
import { fetchDraft, fetchMaster, saveDraft, submitDraft } from './accountsApi'
import { DraftStatusBadge } from './DraftStatusBadge'
import { ViewLink } from './ViewLink'
import { canEdit } from './draftStatus'
import { DiscardButton } from './DiscardButton'
import {
  emptyJournal, emptyLine, formatCents, fromPayload, journalProblems, journalTotals, toPayload,
  type JournalFormState, type JournalLine,
} from './journal'
import type { AcDraft, MasterRow } from './types'

const INPUT = 'w-full rounded-lg border border-border-mid bg-white px-3 h-10 text-sm text-brown-dark disabled:bg-cream disabled:text-brown-muted'
const LABEL = 'block text-xs font-medium text-brown-muted mb-1'

export default function JournalFormPage() {
  const { id } = useParams()
  const navigate = useNavigate()
  const { staff } = useAuth()
  const today = useMemo(() => businessDateMYT(new Date()), [])
  const [draftId] = useState(() => id ?? crypto.randomUUID())
  const [draft, setDraft] = useState<AcDraft | null>(null)
  const [form, setForm] = useState<JournalFormState>(() => emptyJournal(today))
  const [accounts, setAccounts] = useState<MasterRow[]>([])
  const [journalTypes, setJournalTypes] = useState<MasterRow[]>([])
  const [departments, setDepartments] = useState<MasterRow[]>([])
  const [taxCodes, setTaxCodes] = useState<MasterRow[]>([])
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [problems, setProblems] = useState<string[]>([])
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let alive = true
    ;(async () => {
      try {
        const [acc, deb, cred, jt, dept, tax, existing] = await Promise.all([
          fetchMaster('account'), fetchMaster('debtor'), fetchMaster('creditor'), fetchMaster('journal_type'),
          fetchMaster('department'), fetchMaster('tax_code'), id ? fetchDraft(id) : Promise.resolve(null),
        ])
        if (!alive) return
        setAccounts([...acc, ...deb, ...cred])
        setJournalTypes(jt)
        setDepartments(dept)
        setTaxCodes(tax)
        if (id && !existing) setError('This document does not exist.')
        if (existing) { setDraft(existing); setForm(fromPayload(existing.payload, today)) }
      } catch (e) {
        if (alive) setError(e instanceof Error ? e.message : String(e))
      } finally {
        if (alive) setLoading(false)
      }
    })()
    return () => { alive = false }
  }, [id, today])

  const editable = draft ? canEdit(draft, staff?.id) : !id
  const totals = journalTotals(form.lines)
  const setLine = (i: number, patch: Partial<JournalLine>) =>
    setForm(f => ({ ...f, lines: f.lines.map((l, n) => (n === i ? { ...l, ...patch } : l)) }))

  const save = async (thenSubmit: boolean) => {
    setError(null)
    if (thenSubmit) {
      const found = journalProblems(form)
      setProblems(found)
      if (found.length) return
    } else {
      setProblems([])
    }
    setBusy(true)
    try {
      await saveDraft({
        id: draftId, docType: 'journal', payload: toPayload(form), docDate: form.docDate || today,
        partyCode: null, total: totals.dr / 100, description: form.description.trim(),
      })
      if (thenSubmit) await submitDraft(draftId)
      navigate('/accounts/journal')
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  if (loading) return <p className="p-6 text-sm text-brown-muted">Loading…</p>

  return (
    <div className="mx-auto max-w-5xl p-4 sm:p-6">
      <PageHeader
        eyebrow="Accounts"
        title={id ? 'Journal entry' : 'New journal entry'}
        subtitle={draft?.autocount_doc_no ? <>AutoCount no. <strong>{draft.autocount_doc_no}</strong></> : 'Saved in Craft OS until someone approves it'}
        actions={<>{draft && <DraftStatusBadge status={draft.status} voided={!!draft.voided_at} />}<ViewLink draft={draft} /><ButtonLink to="/accounts/journal" variant="ghost">Back</ButtonLink></>}
      />

      {draft?.status === 'rejected' && draft.reject_reason && (
        <Card className="mb-4 border border-bad/25"><p className="text-sm text-bad"><strong>Rejected:</strong> <span>{draft.reject_reason}</span></p></Card>
      )}
      {draft && (draft.status === 'failed' || draft.status === 'unknown' || draft.status === 'needs_review') && draft.last_error && (
        <Card className="mb-4 border border-bad/25"><p className="text-sm text-bad"><strong>AutoCount said:</strong> <span>{draft.last_error}</span></p></Card>
      )}
      {error && <Card className="mb-4 border border-bad/25"><p className="text-sm text-bad">{error}</p></Card>}

      <Card className="mb-4">
        <div className="grid gap-4 sm:grid-cols-3">
          <div>
            <label className={LABEL} htmlFor="jf-date">Date</label>
            <input id="jf-date" type="date" className={INPUT} disabled={!editable} value={form.docDate}
              onChange={e => setForm(f => ({ ...f, docDate: e.target.value }))} />
          </div>
          <div>
            <label className={LABEL} htmlFor="jf-type">Journal type</label>
            <select id="jf-type" className={INPUT} disabled={!editable} value={form.journalType}
              onChange={e => setForm(f => ({ ...f, journalType: e.target.value }))}>
              <option value="">Select…</option>
              {journalTypes.map(t => <option key={t.code} value={t.code}>{`${t.code} — ${t.name}`}</option>)}
              {form.journalType && !journalTypes.some(t => t.code === form.journalType) && <option value={form.journalType}>{form.journalType}</option>}
            </select>
          </div>
          <div>
            <label className={LABEL} htmlFor="jf-desc">Description</label>
            <input id="jf-desc" className={INPUT} maxLength={80} disabled={!editable} value={form.description}
              onChange={e => setForm(f => ({ ...f, description: e.target.value }))} />
          </div>
        </div>
        <div className="mt-4">
          <label className={LABEL} htmlFor="jf-note">Note (optional)</label>
          <textarea id="jf-note" className={`${INPUT} h-20 py-2`} disabled={!editable} value={form.note}
            onChange={e => setForm(f => ({ ...f, note: e.target.value }))} />
        </div>
      </Card>

      <Card padded={false} className="mb-4 overflow-x-auto">
        <datalist id="jf-accounts">{accounts.map(a => <option key={`${a.kind}-${a.code}`} value={a.code}>{a.name}</option>)}</datalist>
        <datalist id="jf-depts">{departments.map(d => <option key={d.code} value={d.code}>{d.name}</option>)}</datalist>
        <datalist id="jf-tax">{taxCodes.map(t => <option key={t.code} value={t.code}>{t.name}</option>)}</datalist>
        <table className="w-full text-sm min-w-[720px]">
          <thead>
            <tr className="text-left text-xs text-brown-muted border-b border-border-mid">
              <th className="p-3 w-44">Account</th><th className="p-3">Description</th><th className="p-3 w-28">Dept</th>
              <th className="p-3 w-24">Tax</th><th className="p-3 w-32 text-right">Debit</th><th className="p-3 w-32 text-right">Credit</th><th className="p-3 w-10" />
            </tr>
          </thead>
          <tbody>
            {form.lines.map((l, i) => (
              <tr key={i} className="border-b border-border-mid/60">
                <td className="p-2">
                  <input aria-label={`Line ${i + 1} account`} list="jf-accounts" className={INPUT} disabled={!editable} value={l.accNo}
                    onChange={e => setLine(i, { accNo: e.target.value })} />
                  <p className="text-[11px] text-brown-muted mt-0.5 truncate">{accounts.find(a => a.code === l.accNo)?.name ?? ''}</p>
                </td>
                <td className="p-2 align-top"><input aria-label={`Line ${i + 1} description`} className={INPUT} maxLength={100} disabled={!editable} value={l.description} onChange={e => setLine(i, { description: e.target.value })} /></td>
                <td className="p-2 align-top"><input aria-label={`Line ${i + 1} department`} list="jf-depts" className={INPUT} disabled={!editable} value={l.deptNo} onChange={e => setLine(i, { deptNo: e.target.value })} /></td>
                <td className="p-2 align-top"><input aria-label={`Line ${i + 1} tax code`} list="jf-tax" className={INPUT} disabled={!editable} value={l.taxCode} onChange={e => setLine(i, { taxCode: e.target.value })} /></td>
                <td className="p-2 align-top"><input aria-label={`Line ${i + 1} debit`} inputMode="decimal" className={`${INPUT} text-right`} disabled={!editable} value={l.dr} onChange={e => setLine(i, { dr: e.target.value })} /></td>
                <td className="p-2 align-top"><input aria-label={`Line ${i + 1} credit`} inputMode="decimal" className={`${INPUT} text-right`} disabled={!editable} value={l.cr} onChange={e => setLine(i, { cr: e.target.value })} /></td>
                <td className="p-2 align-top">
                  {editable && form.lines.length > 2 && (
                    <button type="button" aria-label={`Remove line ${i + 1}`} className="h-10 px-2 text-brown-muted hover:text-bad"
                      onClick={() => setForm(f => ({ ...f, lines: f.lines.filter((_, n) => n !== i) }))}>×</button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <td className="p-3" colSpan={4}>
                {editable && <Button variant="secondary" size="sm" onClick={() => setForm(f => ({ ...f, lines: [...f.lines, emptyLine()] }))}>Add line</Button>}
              </td>
              <td className="p-3 text-right font-medium">{formatCents(totals.dr)}</td>
              <td className="p-3 text-right font-medium">{formatCents(totals.cr)}</td>
              <td />
            </tr>
          </tfoot>
        </table>
      </Card>

      {problems.length > 0 && (
        <Card className="mb-4 border border-bad/25">
          <ul className="text-sm text-bad list-disc pl-5">{problems.map(p => <li key={p}>{p}</li>)}</ul>
        </Card>
      )}

      {!editable && (
        <div className="flex justify-end"><DiscardButton draft={draft} backTo="/accounts/journal" disabled={busy} /></div>
      )}
      {editable && (
        <div className="flex gap-3 justify-end">
          <DiscardButton draft={draft} backTo="/accounts/journal" disabled={busy} />
          <Button variant="secondary" disabled={busy} onClick={() => save(false)}>Save draft</Button>
          <Button disabled={busy} onClick={() => save(true)}>Submit for approval</Button>
        </div>
      )}
    </div>
  )
}
