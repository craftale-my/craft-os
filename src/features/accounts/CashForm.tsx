import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { useAuth } from '../auth/AuthContext'
import { businessDateMYT } from '../../shared/lib/procurement'
import { Button, ButtonLink, Card, PageHeader } from '../../shared/components/ui'
import { fetchDraft, fetchMaster, fetchOpenItems, fetchPaymentMethods, saveDraft, submitDraft } from './accountsApi'
import { asRecord, changeProblems, changeSaveInput, withoutSettle, type ChangeMode } from './change'
import { TYPE_LABEL, viewPath } from './docs'
import {
  CASH_WORDS, cashProblems, cashTotals, emptyCash, emptyCashLine, emptyCashMethod, fromCashPayload, liveToCash, mergeSettle, prefillSettle, toCashPayload,
  type CashFormState, type CashKind, type CashLine, type CashMethod, type MethodInfo,
} from './cashbook'
import { DraftStatusBadge } from './DraftStatusBadge'
import { ViewLink } from './ViewLink'
import { canEdit } from './draftStatus'
import { DiscardButton } from './DiscardButton'
import { formatCents } from './journal'
import type { AcDraft, MasterRow } from './types'

const INPUT = 'w-full rounded-lg border border-border-mid bg-white px-3 h-10 text-sm text-brown-dark disabled:bg-cream disabled:text-brown-muted'
const LABEL = 'block text-xs font-medium text-brown-muted mb-1'
const METHODS_MISSING = 'Payment methods could not be loaded. Try again.'
const LIST: Record<CashKind, string> = { receipt: '/accounts/receipts', payment: '/accounts/payments' }

// `change` puts the form in change mode: it edits a posted receipt or payment and saves an `amend` draft (see change.ts).
export default function CashFormPage({ kind, change }: { kind: CashKind; change?: ChangeMode }) {
  const routeId = useParams().id
  const id = change ? undefined : routeId
  const [params] = useSearchParams()
  const navigate = useNavigate()
  const { staff } = useAuth()
  const w = CASH_WORDS[kind]
  const today = useMemo(() => businessDateMYT(new Date()), [])
  const partyParam = change ? '' : params.get('party')?.trim() ?? ''
  // From a document's page: settle that document. Only a new draft takes it, never a saved draft or a change.
  const settleParam = change || id ? '' : params.get('settle')?.trim() ?? ''
  const settleDone = useRef(false)
  const [draftId] = useState(() => change?.draft?.id ?? id ?? crypto.randomUUID())
  const [loaded, setLoaded] = useState<Record<string, unknown> | null>(null)
  const [draft, setDraft] = useState<AcDraft | null>(null)
  const [form, setForm] = useState<CashFormState>(() => emptyCash(today))
  const [parties, setParties] = useState<MasterRow[]>([])
  const [accounts, setAccounts] = useState<MasterRow[]>([])
  const [methods, setMethods] = useState<MethodInfo[]>([])
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [problems, setProblems] = useState<string[]>([])
  const [error, setError] = useState<string | null>(null)
  const [openError, setOpenError] = useState<string | null>(null)
  const [opening, setOpening] = useState(false)
  const [methodsError, setMethodsError] = useState<string | null>(null)

  useEffect(() => {
    let alive = true
    ;(async () => {
      try {
        const [party, acc, pm, existing] = await Promise.all([
          fetchMaster(kind === 'receipt' ? 'debtor' : 'creditor'), fetchMaster('account'),
          fetchPaymentMethods().catch((e) => { if (alive) setMethodsError(e instanceof Error ? e.message : String(e)); return [] as MethodInfo[] }),
          id ? fetchDraft(id) : Promise.resolve(null),
        ])
        if (!alive) return
        setParties(party); setAccounts(acc); setMethods(pm)
        if (change) {
          const codes = party.map(p => p.code)
          const start = change.draft ? fromCashPayload(asRecord(change.draft.payload.record), today) : liveToCash(change.live, today, codes)
          setDraft(change.draft); setForm(start)
          // The stored `before` is what the form built from the live document when it first opened.
          const liveForm = liveToCash(change.live, today, codes)
          setLoaded(change.before ?? withoutSettle(toCashPayload(liveForm, pm)))
          return
        }
        if (id && (!existing || existing.doc_type !== kind)) setError('This document does not exist.')
        else if (existing) { setDraft(existing); setForm(fromCashPayload(existing.payload, today)) }
        else if (!id && partyParam) {
          // From a customer's or supplier's page: start with that account picked, as picking it by hand would.
          const found = party.find(p => p.code === partyParam)
          if (found) setForm(f => ({ ...f, partyCode: found.code, dealWith: found.name, lines: [{ ...f.lines[0], accNo: found.code }, ...f.lines.slice(1)] }))
        }
      } catch (e) {
        if (alive) setError(e instanceof Error ? e.message : String(e))
      } finally {
        if (alive) setLoading(false)
      }
    })()
    return () => { alive = false }
  }, [id, kind, today, partyParam, change])

  // A new settle link is a new request, so it may prefill again.
  useEffect(() => { settleDone.current = false }, [settleParam])

  const list = change ? '/accounts/changes' : LIST[kind]
  const editable = draft ? canEdit(draft, staff?.id) : !id
  const party = form.partyCode.trim()
  const knownParty = parties.some(p => p.code === party)

  // The party's open invoices or bills, live from AutoCount, whenever an editable form names a known party.
  useEffect(() => {
    if (change || !editable || loading || !knownParty || !form.docDate) return
    let alive = true
    setOpenError(null); setOpening(true)
    fetchOpenItems(party, form.docDate)
      .then(rows => {
        if (!alive) return
        const once = !!settleParam && !settleDone.current
        if (once) settleDone.current = true
        setForm(f => {
          const merged = { ...f, settle: mergeSettle(kind, f.settle, rows) }
          return once ? prefillSettle(merged, settleParam) : merged
        })
      })
      .catch(e => { if (alive) setOpenError(e instanceof Error ? e.message : String(e)) })
      .finally(() => { if (alive) setOpening(false) })
    return () => { alive = false }
  }, [change, editable, loading, knownParty, party, form.docDate, kind, settleParam])

  const totals = cashTotals(form)
  const setLine = (i: number, patch: Partial<CashLine>) => setForm(f => ({ ...f, lines: f.lines.map((l, n) => (n === i ? { ...l, ...patch } : l)) }))
  const setMethod = (i: number, patch: Partial<CashMethod>) => setForm(f => ({ ...f, methods: f.methods.map((m, n) => (n === i ? { ...m, ...patch } : m)) }))
  const setSettle = (docNo: string, amount: string) => setForm(f => ({ ...f, settle: f.settle.map(s => (s.docNo === docNo ? { ...s, amount } : s)) }))

  const pickParty = (code: string) => setForm((f) => {
    const found = parties.find(p => p.code === code.trim())
    const was = parties.find(p => p.code === f.partyCode.trim())
    // What the previous party filled in is replaced; anything the person typed over it is left alone.
    const dealBlank = !f.dealWith.trim() || f.dealWith.trim() === was?.name
    const first = f.lines[0]
    const accBlank = !!first && (!first.accNo.trim() || first.accNo.trim() === was?.code)
    const dealWith = dealBlank ? (found?.name ?? '') : f.dealWith
    const lines = first && accBlank ? [{ ...first, accNo: found?.code ?? '' }, ...f.lines.slice(1)] : f.lines
    return { ...f, partyCode: found ? found.code : code, dealWith, lines, settle: [] }
  })

  const save = async (thenSubmit: boolean) => {
    setError(null)
    // Without the methods the record would carry an empty journal type, and so would the `before` kept for the approver.
    if (change && (methodsError || methods.length === 0)) { setProblems([METHODS_MISSING]); return }
    // Text typed in the party box that is not a customer or supplier account is not stored as one.
    const stored = { ...form, partyCode: knownParty ? party : '' }
    const own = thenSubmit ? cashProblems(kind, form, methods) : []
    const found = thenSubmit && change ? changeProblems(own, withoutSettle(toCashPayload(stored, methods)), loaded ?? {}) : own
    setProblems(found)
    if (found.length) return
    setBusy(true)
    try {
      await saveDraft(change
        ? changeSaveInput(draftId, { mode: change, today, record: withoutSettle(toCashPayload(stored, methods)), before: loaded ?? {}, total: totals.lines / 100, partyCode: stored.partyCode || null })
        : {
          id: draftId, docType: kind, payload: toCashPayload(stored, methods), docDate: form.docDate || today,
          partyCode: stored.partyCode || null, total: totals.lines / 100, description: form.description.trim(),
        })
      if (thenSubmit) await submitDraft(draftId)
      navigate(list)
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
        title={change ? `Change ${TYPE_LABEL[kind]} ${change.target.docNo}` : id ? (kind === 'receipt' ? 'Receipt' : 'Payment') : (kind === 'receipt' ? 'New receipt' : 'New payment')}
        subtitle={change ? 'Nothing changes in AutoCount until someone else approves it'
          : draft?.autocount_doc_no ? <>AutoCount no. <strong>{draft.autocount_doc_no}</strong></> : 'Saved in Craft OS until someone approves it'}
        actions={<>
          {draft && <DraftStatusBadge status={draft.status} voided={!!draft.voided_at} changed={!!draft.amended_at} />}
          {change ? <ButtonLink to={viewPath(kind, change.target.docNo)} variant="secondary">View document</ButtonLink> : <ViewLink draft={draft} />}
          <ButtonLink to={list} variant="ghost">Back</ButtonLink>
        </>}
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
            <label className={LABEL} htmlFor="cf-date">Date</label>
            <input id="cf-date" type="date" className={INPUT} disabled={!editable} value={form.docDate} onChange={e => setForm(f => ({ ...f, docDate: e.target.value }))} />
          </div>
          <div>
            <label className={LABEL} htmlFor="cf-party">{`${w.party} (optional)`}</label>
            <input id="cf-party" list="cf-parties" className={INPUT} disabled={!editable || !!change} value={form.partyCode} onChange={e => pickParty(e.target.value)} />
            <datalist id="cf-parties">{parties.map(p => <option key={p.code} value={p.code}>{p.name}</option>)}</datalist>
          </div>
          <div>
            <label className={LABEL} htmlFor="cf-deal">{w.from}</label>
            <input id="cf-deal" className={INPUT} maxLength={100} disabled={!editable || !!change} value={form.dealWith} onChange={e => setForm(f => ({ ...f, dealWith: e.target.value }))} />
          </div>
        </div>
        <div className="grid gap-4 sm:grid-cols-2 mt-4">
          <div>
            <label className={LABEL} htmlFor="cf-desc">Description</label>
            <input id="cf-desc" className={INPUT} maxLength={80} disabled={!editable} value={form.description} onChange={e => setForm(f => ({ ...f, description: e.target.value }))} />
          </div>
          <div>
            <label className={LABEL} htmlFor="cf-note">Note (optional)</label>
            <input id="cf-note" className={INPUT} disabled={!editable} value={form.note} onChange={e => setForm(f => ({ ...f, note: e.target.value }))} />
          </div>
        </div>
      </Card>

      <Card padded={false} className="mb-4 overflow-x-auto">
        <datalist id="cf-accounts">{accounts.map(a => <option key={a.code} value={a.code}>{a.name}</option>)}</datalist>
        <table className="w-full text-sm min-w-[640px]">
          <thead><tr className="text-left text-xs text-brown-muted border-b border-border-mid">
            <th className="p-3 w-44">Account</th><th className="p-3">Description</th><th className="p-3 w-36 text-right">Amount</th><th className="p-3 w-10" />
          </tr></thead>
          <tbody>
            {form.lines.map((l, i) => (
              <tr key={i} className="border-b border-border-mid/60">
                <td className="p-2">
                  <input aria-label={`Line ${i + 1} account`} list="cf-accounts" className={INPUT} disabled={!editable} value={l.accNo} onChange={e => setLine(i, { accNo: e.target.value })} />
                  <p className="text-[11px] text-brown-muted mt-0.5 truncate">{accounts.find(a => a.code === l.accNo)?.name ?? ''}</p>
                </td>
                <td className="p-2 align-top"><input aria-label={`Line ${i + 1} description`} className={INPUT} maxLength={100} disabled={!editable} value={l.description} onChange={e => setLine(i, { description: e.target.value })} /></td>
                <td className="p-2 align-top"><input aria-label={`Line ${i + 1} amount`} inputMode="decimal" className={`${INPUT} text-right`} disabled={!editable} value={l.amount} onChange={e => setLine(i, { amount: e.target.value })} /></td>
                <td className="p-2 align-top">
                  {editable && form.lines.length > 1 && (
                    <button type="button" aria-label={`Remove line ${i + 1}`} className="h-10 px-2 text-brown-muted hover:text-bad" onClick={() => setForm(f => ({ ...f, lines: f.lines.filter((_, n) => n !== i) }))}>×</button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
          <tfoot><tr>
            <td className="p-3" colSpan={2}>{editable && <Button variant="secondary" size="sm" onClick={() => setForm(f => ({ ...f, lines: [...f.lines, emptyCashLine()] }))}>Add line</Button>}</td>
            <td className="p-3 text-right font-medium">{formatCents(totals.lines)}</td><td />
          </tr></tfoot>
        </table>
      </Card>

      <Card padded={false} className="mb-4 overflow-x-auto">
        <table className="w-full text-sm min-w-[640px]">
          <thead><tr className="text-left text-xs text-brown-muted border-b border-border-mid">
            <th className="p-3 w-56">Payment method</th><th className="p-3">Cheque / reference no.</th><th className="p-3 w-36 text-right">Amount</th><th className="p-3 w-10" />
          </tr></thead>
          <tbody>
            {form.methods.map((m, i) => (
              <tr key={i} className="border-b border-border-mid/60">
                <td className="p-2">
                  <select aria-label={`Payment method ${i + 1}`} className={INPUT} disabled={!editable} value={m.paymentMethod} onChange={e => setMethod(i, { paymentMethod: e.target.value })}>
                    <option value="">Select…</option>
                    {methods.map(x => <option key={x.code} value={x.code}>{x.code}</option>)}
                    {m.paymentMethod && !methods.some(x => x.code === m.paymentMethod) && <option value={m.paymentMethod}>{m.paymentMethod}</option>}
                  </select>
                </td>
                <td className="p-2"><input aria-label={`Payment method ${i + 1} cheque number`} className={INPUT} maxLength={20} disabled={!editable} value={m.chequeNo} onChange={e => setMethod(i, { chequeNo: e.target.value })} /></td>
                <td className="p-2"><input aria-label={`Payment method ${i + 1} amount`} inputMode="decimal" className={`${INPUT} text-right`} disabled={!editable} value={m.amount} onChange={e => setMethod(i, { amount: e.target.value })} /></td>
                <td className="p-2">
                  {editable && form.methods.length > 1 && (
                    <button type="button" aria-label={`Remove payment method ${i + 1}`} className="h-10 px-2 text-brown-muted hover:text-bad" onClick={() => setForm(f => ({ ...f, methods: f.methods.filter((_, n) => n !== i) }))}>×</button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
          <tfoot><tr>
            <td className="p-3" colSpan={2}>{editable && <Button variant="secondary" size="sm" onClick={() => setForm(f => ({ ...f, methods: [...f.methods, emptyCashMethod()] }))}>Add payment method</Button>}</td>
            <td className="p-3 text-right font-medium">{formatCents(totals.methods)}</td><td />
          </tr></tfoot>
        </table>
      </Card>

      {!change && (form.settle.length > 0 || openError || opening || (editable && knownParty)) && (
        <Card padded={false} className="mb-4 overflow-x-auto">
          <div className="p-3 border-b border-border-mid">
            <h2 className="text-sm font-medium text-brown-dark">{w.settles}</h2>
            <p className="text-xs text-brown-muted">Optional. After this {w.one} is posted, Craft OS knocks these off against it in AutoCount.</p>
            {openError && <p className="text-xs text-bad mt-1">{`Could not load open documents: ${openError}`}</p>}
            {opening && <p className="text-xs text-brown-muted mt-1">{`Checking open ${kind === 'receipt' ? 'invoices' : 'bills'}…`}</p>}
            {!opening && !openError && knownParty && form.settle.length === 0 && (
              <p className="text-xs text-brown-muted mt-1">{`Nothing is open for this ${w.party.toLowerCase()}.`}</p>
            )}
          </div>
          {form.settle.length > 0 && <table className="w-full text-sm min-w-[560px]">
            <thead><tr className="text-left text-xs text-brown-muted border-b border-border-mid">
              <th className="p-3 w-36">Document</th><th className="p-3 w-32">Date</th><th className="p-3 text-right">Still open</th><th className="p-3 w-36 text-right">{kind === 'receipt' ? 'Receive now' : 'Pay now'}</th>
            </tr></thead>
            <tbody>
              {form.settle.map(s => (
                <tr key={s.docNo} className="border-b border-border-mid/60">
                  <td className="p-3 font-mono text-xs">{s.docNo}{s.gone && <span className="block text-[11px] text-bad font-sans">No longer open</span>}</td>
                  <td className="p-3">{s.docDate}</td>
                  <td className="p-3 text-right">{formatCents(Math.round(s.outstanding * 100))}</td>
                  <td className="p-2"><input aria-label={`Pay ${s.docNo}`} inputMode="decimal" className={`${INPUT} text-right`} disabled={!editable} value={s.amount} onChange={e => setSettle(s.docNo, e.target.value)} /></td>
                </tr>
              ))}
            </tbody>
            <tfoot><tr><td className="p-3 text-xs text-brown-muted" colSpan={3}>Settled</td><td className="p-3 text-right font-medium">{formatCents(totals.settle)}</td></tr></tfoot>
          </table>}
        </Card>
      )}

      {methodsError && <Card className="mb-4 border border-bad/25"><p className="text-sm text-bad">{`Could not load the payment methods: ${methodsError}. You can save a draft, but not submit it until they load.`}</p></Card>}
      {!methodsError && methods.length === 0 && editable && (
        <Card className="mb-4 border border-bad/25"><p className="text-sm text-bad">AutoCount has no payment methods yet. Sync master data in Accounts Settings before submitting.</p></Card>
      )}

      {problems.length > 0 && (
        <Card className="mb-4 border border-bad/25"><ul className="text-sm text-bad list-disc pl-5">{problems.map(p => <li key={p}>{p}</li>)}</ul></Card>
      )}

      {!editable && (
        <div className="flex justify-end"><DiscardButton draft={draft} backTo={list} disabled={busy} /></div>
      )}
      {editable && (
        <div className="flex gap-3 justify-end">
          <DiscardButton draft={draft} backTo={list} disabled={busy} />
          <Button variant="secondary" disabled={busy} onClick={() => save(false)}>Save draft</Button>
          <Button disabled={busy || methods.length === 0} onClick={() => save(true)}>Submit for approval</Button>
        </div>
      )}
    </div>
  )
}
