import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { useAuth } from '../auth/AuthContext'
import { businessDateMYT } from '../../shared/lib/procurement'
import { Button, ButtonLink, Card, PageHeader } from '../../shared/components/ui'
import { fetchDocument, fetchDraft, fetchMaster, saveDraft, sendNow, submitDraft } from './accountsApi'
import { asRecord, changeProblems, changeSaveInput, type ChangeMode } from './change'
import { Attachments } from './Attachments'
import { TYPE_LABEL, listPath, viewPath } from './docs'
import { DraftStatusBadge } from './DraftStatusBadge'
import { ViewLink } from './ViewLink'
import { canEdit, skipsApproval } from './draftStatus'
import { DiscardButton } from './DiscardButton'
import { formatCents } from './journal'
import {
  TRADE_WORDS, emptyTrade, emptyTradeLine, fromTradePayload, lineCents, liveToTrade, liveToTradeForm, orderToBill, quotationToInvoice, toTradePayload, tradeProblems, tradeTotal,
  type TradeFormState, type TradeKind, type TradeLine,
} from './trade'
import type { AcDraft, MasterRow } from './types'

const INPUT = 'w-full rounded-lg border border-border-mid bg-white px-3 h-10 text-sm text-brown-dark disabled:bg-cream disabled:text-brown-muted'
const LABEL = 'block text-xs font-medium text-brown-muted mb-1'

/** A list's options, plus the stored value when the list no longer has it, so an old draft still shows what it holds. */
function Options({ rows, value }: { rows: MasterRow[]; value: string }) {
  return (
    <>
      <option value="">Select…</option>
      {rows.map(r => <option key={r.code} value={r.code}>{r.name && r.name !== r.code ? `${r.code} · ${r.name}` : r.code}</option>)}
      {value && !rows.some(r => r.code === value) && <option value={value}>{value}</option>}
    </>
  )
}

/** What a new document of this kind can be copied from: an invoice from a quotation, a purchase invoice from a purchase order. */
const COPY_FROM: Partial<Record<TradeKind, 'quotation' | 'purchase_order'>> = { invoice: 'quotation', purchase_invoice: 'purchase_order' }

/** `?fromDoc=quotation:QT-1`: the type and number of a live AutoCount document, when this kind may be copied from that type. */
function liveSource(kind: TradeKind, raw: string | null): { type: 'quotation' | 'purchase_order'; docNo: string } | null {
  if (!raw) return null
  const at = raw.indexOf(':')
  const type = raw.slice(0, at)
  const docNo = raw.slice(at + 1)
  return at > 0 && docNo && type === COPY_FROM[kind] ? { type, docNo } : null
}

// The routes of all the types render this one component, so without a key React would carry one document's state,
// its id included, into the next (a quotation's into the invoice copied from it).
// `change` puts the form in change mode: it edits a posted document and saves an `amend` draft (see change.ts).
export default function TradeFormPage({ kind, change }: { kind: TradeKind; change?: ChangeMode }) {
  const { id } = useParams()
  const [params] = useSearchParams()
  return <TradeForm key={`${kind}/${id ?? 'new'}/${params.get('from') ?? ''}/${params.get('fromDoc') ?? ''}/${params.get('party') ?? ''}`} kind={kind} change={change} />
}

function TradeForm({ kind, change }: { kind: TradeKind; change?: ChangeMode }) {
  const routeId = useParams().id
  // In change mode the route's id is the saved change's, which ChangeFormPage has already loaded.
  const id = change ? undefined : routeId
  const [params] = useSearchParams()
  const navigate = useNavigate()
  const { staff } = useAuth()
  const w = TRADE_WORDS[kind]
  const list = change ? '/accounts/changes' : listPath(kind) ?? '/accounts'
  const copyFrom = COPY_FROM[kind]
  const from = !id && !change && copyFrom ? params.get('from') : null
  const liveRaw = !id && !change ? params.get('fromDoc') : null
  // From a customer's or supplier's page: a new document starts with that account picked.
  const partyParam = !id && !change ? params.get('party')?.trim() ?? '' : ''
  const today = useMemo(() => businessDateMYT(new Date()), [])
  const [draftId] = useState(() => (change?.draft?.id ?? id ?? crypto.randomUUID()).toLowerCase())
  const [draft, setDraft] = useState<AcDraft | null>(null)
  const [form, setForm] = useState<TradeFormState>(() => emptyTrade(today))
  // What the form loaded from the live document: a change is compared with it, and saved with it for the approver.
  const [loaded, setLoaded] = useState<Record<string, unknown> | null>(null)
  const [parties, setParties] = useState<MasterRow[]>([])
  const [accounts, setAccounts] = useState<MasterRow[]>([])
  const [terms, setTerms] = useState<MasterRow[]>([])
  const [locations, setLocations] = useState<MasterRow[]>([])
  const [taxCodes, setTaxCodes] = useState<MasterRow[]>([])
  const [departments, setDepartments] = useState<MasterRow[]>([])
  const [loading, setLoading] = useState(true)
  const [missing, setMissing] = useState(false)
  const [busy, setBusy] = useState(false)
  const [problems, setProblems] = useState<string[]>([])
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [uploading, setUploading] = useState(false)
  // True once the person has typed in the name box since the last pick that filled it.
  const nameTyped = useRef(false)

  useEffect(() => {
    let alive = true
    const live = liveSource(kind, liveRaw)
    ;(async () => {
      try {
        const [party, acc, term, loc, tax, dept, existing, source, liveDoc] = await Promise.all([
          fetchMaster(w.partyKind), w.hasAccount ? fetchMaster('account') : Promise.resolve([] as MasterRow[]),
          fetchMaster('credit_term'), fetchMaster('location'), fetchMaster('tax_code'), fetchMaster('department'),
          id ? fetchDraft(id) : Promise.resolve(null),
          // A quotation that cannot be read is no reason to refuse a blank invoice.
          from ? fetchDraft(from).catch(() => null) : Promise.resolve(null),
          live ? fetchDocument(live.type, live.docNo).then(r => r.document).catch(() => null) : Promise.resolve(null),
        ])
        if (!alive) return
        setParties(party); setAccounts(acc); setTerms(term); setLocations(loc); setTaxCodes(tax); setDepartments(dept)
        if (change) {
          const start = change.draft ? fromTradePayload(kind, asRecord(change.draft.payload.record), today) : liveToTradeForm(kind, change.live, today)
          setDraft(change.draft); setForm(start)
          setLoaded(change.before ?? toTradePayload(kind, liveToTradeForm(kind, change.live, today)))
          return
        }
        if (id) {
          if (!existing || existing.doc_type !== kind) { setMissing(true); setError('This document does not exist.') }
          else {
            const loaded = fromTradePayload(kind, existing.payload, today)
            const known = party.find(p => p.code === loaded.partyCode.trim())
            nameTyped.current = !!known && loaded.partyName.trim() !== '' && loaded.partyName.trim() !== known.name
            setDraft(existing); setForm(loaded)
          }
          return
        }
        const what = copyFrom ? TRADE_WORDS[copyFrom].one : ''
        let start = emptyTrade(today)
        if (live) {
          if (liveDoc) start = liveToTrade(live.type, liveDoc, today)
          else setNotice(`Could not load the ${TRADE_WORDS[live.type].one} to copy from.`)
        } else if (from) {
          if (copyFrom && source?.doc_type === copyFrom) start = (copyFrom === 'quotation' ? quotationToInvoice : orderToBill)(source.payload, today)
          else setNotice(`Could not load the ${what} to copy from.`)
        }
        // A copy brings its own party; ?party= only fills a blank start, and only with an account the list still has.
        const preset = !start.partyCode.trim() && partyParam ? party.find(p => p.code === partyParam) : undefined
        if (preset) start = { ...start, partyCode: preset.code, partyName: preset.name }
        setForm({ ...start, location: start.location || (loc.length === 1 ? loc[0].code : '') })
      } catch (e) {
        if (alive) setError(e instanceof Error ? e.message : String(e))
      } finally {
        if (alive) setLoading(false)
      }
    })()
    return () => { alive = false }
  }, [id, from, liveRaw, partyParam, copyFrom, kind, today, w.partyKind, w.hasAccount, change])

  const editable = draft ? canEdit(draft, staff?.id) : !id && !missing
  // A quotation (new, or a change to a posted one) needs no approval: submitting it sends it.
  const direct = skipsApproval(kind)
  const total = tradeTotal(form)
  const showDept = departments.length > 0 || form.lines.some(l => l.deptNo)
  const set = (patch: Partial<TradeFormState>) => setForm(f => ({ ...f, ...patch }))
  const setLine = (i: number, patch: Partial<TradeLine>) => setForm(f => ({ ...f, lines: f.lines.map((l, n) => (n === i ? { ...l, ...patch } : l)) }))

  const pickParty = (code: string) => {
    const found = parties.find(p => p.code === code.trim())
    const keepName = nameTyped.current
    if (found && !keepName) nameTyped.current = false
    setForm(f => ({
      ...f, partyCode: found ? found.code : code,
      partyName: found && (!keepName || !f.partyName.trim()) ? found.name : f.partyName,
    }))
  }

  // A code that is not in the active list is kept as typed; Submit refuses it (tradeProblems), Save draft does not.
  // A change never touches the e-Invoice flag: it is the live document's, whatever the form holds.
  const liveFlag = !!change && asRecord(loaded?.master).submitEInvoice === true
  const stored = (): TradeFormState => ({ ...form, partyCode: form.partyCode.trim(), submitEInvoice: change ? liveFlag : form.submitEInvoice })

  const persist = async (f: TradeFormState) => (change
    ? saveDraft(changeSaveInput(draftId, { mode: change, today, record: toTradePayload(kind, f), before: loaded ?? {}, total: total / 100, partyCode: f.partyCode || null }))
    : saveDraft({
      id: draftId, docType: kind, payload: toTradePayload(kind, f), docDate: f.docDate || today,
      partyCode: f.partyCode || null, total: total / 100, description: f.description.trim(),
    }))

  const save = async (thenSubmit: boolean) => {
    setError(null)
    const f = stored()
    const own = thenSubmit ? tradeProblems(kind, f, change ? undefined : parties.map(p => p.code)) : []
    const found = thenSubmit && change ? changeProblems(own, toTradePayload(kind, f), loaded ?? {}) : own
    setProblems(found)
    if (found.length) return
    setBusy(true)
    try {
      await persist(f)
      if (thenSubmit) {
        await submitDraft(draftId)
        if (direct) await sendNow(draftId)
      }
      navigate(list)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  // A file's row points at the draft's row, so the draft is saved (unchecked, as Save draft does) before the first upload.
  const saveForUpload = async () => {
    setError(null)
    try {
      await persist(stored())
      return true
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
      return false
    }
  }

  if (loading) return <p className="p-6 text-sm text-brown-muted">Loading…</p>

  const header = (
    <PageHeader
      eyebrow="Accounts"
      title={change ? `Change ${TYPE_LABEL[kind]} ${change.target.docNo}` : id ? TYPE_LABEL[kind] : `New ${w.one}`}
      subtitle={change ? (direct ? 'Nothing changes in AutoCount until you send it' : 'Nothing changes in AutoCount until someone else approves it')
        : draft?.autocount_doc_no ? <>AutoCount no. <strong>{draft.autocount_doc_no}</strong></>
          : direct ? 'Saved in Craft OS until you send it. A quotation needs no approval' : 'Saved in Craft OS until someone approves it'}
      actions={<>
        {draft && <DraftStatusBadge status={draft.status} voided={!!draft.voided_at} changed={!!draft.amended_at} />}
        {change ? <ButtonLink to={viewPath(kind, change.target.docNo)} variant="secondary">View document</ButtonLink> : <ViewLink draft={draft} />}
        {!change && draft && kind === 'quotation' && <ButtonLink to={`/accounts/invoices/new?from=${draft.id}`} variant="secondary">Copy to invoice</ButtonLink>}
        {!change && draft && kind === 'purchase_order' && <ButtonLink to={`/accounts/bills/new?from=${draft.id}`} variant="secondary">Copy to purchase invoice</ButtonLink>}
        <ButtonLink to={list} variant="ghost">Back</ButtonLink>
      </>}
    />
  )

  if (missing) {
    return (
      <div className="mx-auto max-w-5xl p-4 sm:p-6">
        {header}
        <Card className="mb-4 border border-bad/25"><p className="text-sm text-bad">{error}</p></Card>
      </div>
    )
  }

  return (
    <div className="mx-auto max-w-5xl p-4 sm:p-6">
      {header}

      {draft?.status === 'rejected' && draft.reject_reason && (
        <Card className="mb-4 border border-bad/25"><p className="text-sm text-bad"><strong>Rejected:</strong> <span>{draft.reject_reason}</span></p></Card>
      )}
      {draft && (draft.status === 'failed' || draft.status === 'unknown' || draft.status === 'needs_review') && draft.last_error && (
        <Card className="mb-4 border border-bad/25"><p className="text-sm text-bad"><strong>AutoCount said:</strong> <span>{draft.last_error}</span></p></Card>
      )}
      {notice && <Card className="mb-4"><p role="status" className="text-sm text-brown-dark">{notice}</p></Card>}
      {error && !editable && <Card className="mb-4 border border-bad/25"><p className="text-sm text-bad">{error}</p></Card>}
      {editable && terms.length === 0 && (
        <Card className="mb-4 border border-bad/25"><p className="text-sm text-bad">No credit terms yet. Add them in Accounts Settings.</p></Card>
      )}

      <Card className="mb-4">
        <div className="grid gap-4 sm:grid-cols-3">
          <div>
            <label className={LABEL} htmlFor="tf-date">Date</label>
            <input id="tf-date" type="date" className={INPUT} disabled={!editable} value={form.docDate} onChange={e => set({ docDate: e.target.value })} />
          </div>
          <div>
            <label className={LABEL} htmlFor="tf-party">{w.party}</label>
            <input id="tf-party" list="tf-parties" className={INPUT} disabled={!editable || !!change} value={form.partyCode} onChange={e => pickParty(e.target.value)} />
            <datalist id="tf-parties">{parties.map(p => <option key={p.code} value={p.code}>{p.name}</option>)}</datalist>
            {kind === 'quotation' && editable && !change && <p className="text-[11px] text-brown-muted mt-0.5">Leave empty for someone who is not a customer yet.</p>}
          </div>
          <div>
            <label className={LABEL} htmlFor="tf-name">{`${w.party} name`}</label>
            <input id="tf-name" className={INPUT} maxLength={100} disabled={!editable} value={form.partyName} onChange={e => { nameTyped.current = true; set({ partyName: e.target.value }) }} />
          </div>
        </div>
        <div className="grid gap-4 sm:grid-cols-3 mt-4">
          <div>
            <label className={LABEL} htmlFor="tf-term">Credit term</label>
            <select id="tf-term" className={INPUT} disabled={!editable} value={form.creditTerm} onChange={e => set({ creditTerm: e.target.value })}>
              <Options rows={terms} value={form.creditTerm} />
            </select>
          </div>
          <div>
            <label className={LABEL} htmlFor="tf-location">Location</label>
            <select id="tf-location" className={INPUT} disabled={!editable} value={form.location} onChange={e => set({ location: e.target.value })}>
              <Options rows={locations} value={form.location} />
            </select>
          </div>
          {(kind === 'purchase_invoice' || kind === 'purchase_return') && (
            <div>
              <label className={LABEL} htmlFor="tf-bill">Supplier bill number</label>
              <input id="tf-bill" className={INPUT} maxLength={50} disabled={!editable} value={form.supplierInvoiceNo} onChange={e => set({ supplierInvoiceNo: e.target.value })} />
            </div>
          )}
          {kind === 'credit_note' && (
            <div>
              <label className={LABEL} htmlFor="tf-our">Invoice being credited (optional)</label>
              <input id="tf-our" className={INPUT} maxLength={50} disabled={!editable} value={form.ourInvoiceNo} onChange={e => set({ ourInvoiceNo: e.target.value })} />
            </div>
          )}
        </div>
        {(kind === 'credit_note' || kind === 'purchase_return') && (
          <div className={`mt-4 grid gap-4 ${kind === 'purchase_return' ? 'sm:grid-cols-2' : ''}`}>
            <div>
              <label className={LABEL} htmlFor="tf-reason">Reason</label>
              <input id="tf-reason" className={INPUT} maxLength={80} disabled={!editable} value={form.reason} onChange={e => set({ reason: e.target.value })} />
            </div>
            {kind === 'purchase_return' && (
              <div>
                <label className={LABEL} htmlFor="tf-supplier-cn">Supplier credit note number</label>
                <input id="tf-supplier-cn" className={INPUT} maxLength={50} disabled={!editable} value={form.supplierCNNo} onChange={e => set({ supplierCNNo: e.target.value })} />
              </div>
            )}
          </div>
        )}
        <div className="grid gap-4 sm:grid-cols-2 mt-4">
          <div>
            <label className={LABEL} htmlFor="tf-desc">Description</label>
            <input id="tf-desc" className={INPUT} maxLength={80} disabled={!editable} value={form.description} onChange={e => set({ description: e.target.value })} />
          </div>
          <div>
            <label className={LABEL} htmlFor="tf-note">Note</label>
            <input id="tf-note" className={INPUT} disabled={!editable} value={form.note} onChange={e => set({ note: e.target.value })} />
          </div>
        </div>
        {w.eInvoice && (
          <label className="mt-4 flex items-center gap-2 text-sm text-brown-dark">
            <input type="checkbox" className="h-4 w-4" disabled={!editable || !!change} checked={change ? liveFlag : form.submitEInvoice} onChange={e => set({ submitEInvoice: e.target.checked })} />
            Submit e-Invoice to LHDN through AutoCount
          </label>
        )}
      </Card>

      <Card padded={false} className="mb-4 overflow-x-auto">
        <datalist id="tf-accounts">{accounts.map(a => <option key={a.code} value={a.code}>{a.name}</option>)}</datalist>
        <table className="w-full text-sm min-w-[860px]">
          <thead><tr className="text-left text-xs text-brown-muted border-b border-border-mid">
            {w.hasAccount && <th className="p-3 w-40">Account</th>}
            <th className="p-3">Description</th><th className="p-3 w-24 text-right">Qty</th><th className="p-3 w-28 text-right">Price</th>
            <th className="p-3 w-32">Tax code</th>{showDept && <th className="p-3 w-32">Department</th>}
            <th className="p-3 w-28 text-right">Amount</th><th className="p-3 w-10" />
          </tr></thead>
          <tbody>
            {form.lines.map((l, i) => {
              const cents = lineCents(l)
              return (
                <tr key={i} className="border-b border-border-mid/60">
                  {w.hasAccount && (
                    <td className="p-2">
                      <input aria-label={`Line ${i + 1} account`} list="tf-accounts" className={INPUT} disabled={!editable} value={l.accNo} onChange={e => setLine(i, { accNo: e.target.value })} />
                      <p className="text-[11px] text-brown-muted mt-0.5 truncate">{accounts.find(a => a.code === l.accNo)?.name ?? ''}</p>
                    </td>
                  )}
                  <td className="p-2 align-top"><input aria-label={`Line ${i + 1} description`} className={INPUT} maxLength={100} disabled={!editable} value={l.description} onChange={e => setLine(i, { description: e.target.value })} /></td>
                  <td className="p-2 align-top"><input aria-label={`Line ${i + 1} quantity`} inputMode="decimal" className={`${INPUT} text-right`} disabled={!editable} value={l.qty} onChange={e => setLine(i, { qty: e.target.value })} /></td>
                  <td className="p-2 align-top"><input aria-label={`Line ${i + 1} price`} inputMode="decimal" className={`${INPUT} text-right`} disabled={!editable} value={l.unitPrice} onChange={e => setLine(i, { unitPrice: e.target.value })} /></td>
                  <td className="p-2 align-top">
                    <select aria-label={`Line ${i + 1} tax code`} className={INPUT} disabled={!editable} value={l.taxCode} onChange={e => setLine(i, { taxCode: e.target.value })}>
                      <option value="">None</option>
                      {taxCodes.map(t => <option key={t.code} value={t.code}>{t.code}</option>)}
                      {l.taxCode && !taxCodes.some(t => t.code === l.taxCode) && <option value={l.taxCode}>{l.taxCode}</option>}
                    </select>
                  </td>
                  {showDept && (
                    <td className="p-2 align-top">
                      <select aria-label={`Line ${i + 1} department`} className={INPUT} disabled={!editable} value={l.deptNo} onChange={e => setLine(i, { deptNo: e.target.value })}>
                        <option value="">None</option>
                        {departments.map(d => <option key={d.code} value={d.code}>{d.code}</option>)}
                        {l.deptNo && !departments.some(d => d.code === l.deptNo) && <option value={l.deptNo}>{l.deptNo}</option>}
                      </select>
                    </td>
                  )}
                  <td className="p-3 align-top text-right">{cents ? formatCents(cents) : ''}</td>
                  <td className="p-2 align-top">
                    {editable && form.lines.length > 1 && (
                      <button type="button" aria-label={`Remove line ${i + 1}`} className="h-10 px-2 text-brown-muted hover:text-bad" onClick={() => setForm(f => ({ ...f, lines: f.lines.filter((_, n) => n !== i) }))}>×</button>
                    )}
                  </td>
                </tr>
              )
            })}
          </tbody>
          <tfoot><tr>
            <td className="p-3">{editable && <Button variant="secondary" size="sm" onClick={() => setForm(f => ({ ...f, lines: [...f.lines, emptyTradeLine()] }))}>Add line</Button>}</td>
            <td className="p-3 text-right text-xs text-brown-muted" colSpan={(w.hasAccount ? 4 : 3) + (showDept ? 1 : 0)}>Total before tax</td>
            <td className="p-3 text-right font-medium">{formatCents(total)}</td><td />
          </tr></tfoot>
        </table>
      </Card>

      {!change && <Attachments draftId={draftId} editable={editable} beforeUpload={saveForUpload} onBusy={setUploading} />}

      <div>
        {problems.length > 0 && (
          <Card className="mb-4 border border-bad/25"><ul role="alert" className="text-sm text-bad list-disc pl-5">{problems.map(p => <li key={p}>{p}</li>)}</ul></Card>
        )}
        {error && editable && <Card className="mb-4 border border-bad/25"><p role="alert" className="text-sm text-bad">{error}</p></Card>}

        {!editable && (
          <div className="flex justify-end"><DiscardButton draft={draft} backTo={list} disabled={busy} /></div>
        )}
        {editable && (
          <div className="flex gap-3 justify-end">
            <DiscardButton draft={draft} backTo={list} disabled={busy || uploading} />
            <Button variant="secondary" disabled={busy || uploading} onClick={() => save(false)}>Save draft</Button>
            <Button disabled={busy || uploading} onClick={() => save(true)}>{direct ? 'Send to AutoCount' : 'Submit for approval'}</Button>
          </div>
        )}
      </div>
    </div>
  )
}
