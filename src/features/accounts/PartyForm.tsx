import { useEffect, useMemo, useState } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { useAuth } from '../auth/AuthContext'
import { businessDateMYT } from '../../shared/lib/procurement'
import { Button, ButtonLink, Card, PageHeader } from '../../shared/components/ui'
import { fetchDraft, fetchMaster, fetchParty, saveDraft, submitDraft, type PartySide } from './accountsApi'
import { DraftStatusBadge } from './DraftStatusBadge'
import { canEdit } from './draftStatus'
import { DiscardButton } from './DiscardButton'
import {
  IDENTITY_TYPES, PARTY_WORDS, STATES, emptyParty, emptyTax, fromPartyPayload, partyFromRecord, partyProblems, taxFromRecord, toPartyPayload,
  type PartyFormState, type TaxFormState,
} from './party'
import type { AcDraft, MasterRow } from './types'

const INPUT = 'w-full rounded-lg border border-border-mid bg-white px-3 h-10 text-sm text-brown-dark disabled:bg-cream disabled:text-brown-muted'
const LABEL = 'block text-xs font-medium text-brown-muted mb-1'

// The new and draft routes render this one component; the key stops one record's state carrying into the next.
export default function PartyFormPage({ side }: { side: PartySide }) {
  const { id } = useParams()
  const [params] = useSearchParams()
  return <PartyForm key={`${side}/${id ?? 'new'}/${params.get('code') ?? ''}`} side={side} />
}

function PartyForm({ side }: { side: PartySide }) {
  const { id } = useParams()
  const [params] = useSearchParams()
  const navigate = useNavigate()
  const { staff } = useAuth()
  const w = PARTY_WORDS[side]
  const changeCode = !id ? params.get('code')?.trim() || null : null
  const today = useMemo(() => businessDateMYT(new Date()), [])
  const [draftId] = useState(() => (id ?? crypto.randomUUID()).toLowerCase())
  const [draft, setDraft] = useState<AcDraft | null>(null)
  const [mode, setMode] = useState<'create' | 'edit'>(changeCode ? 'edit' : 'create')
  const [form, setForm] = useState<PartyFormState>(emptyParty)
  const [original, setOriginal] = useState<PartyFormState | null>(null)
  const [tax, setTax] = useState<TaxFormState | null>(null)
  const [taxOriginal, setTaxOriginal] = useState<TaxFormState | null>(null)
  const [taxOpen, setTaxOpen] = useState(false)
  // What was typed before the switch went off, so turning it back on does not lose it.
  const [taxKept, setTaxKept] = useState<TaxFormState | null>(null)
  const [terms, setTerms] = useState<MasterRow[]>([])
  const [loading, setLoading] = useState(true)
  const [failed, setFailed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [problems, setProblems] = useState<string[]>([])
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let alive = true
    ;(async () => {
      try {
        const [term, existing, live] = await Promise.all([
          fetchMaster('credit_term'),
          id ? fetchDraft(id) : Promise.resolve(null),
          // Changing starts from the live record: the form owns only some fields and a stale copy would overwrite the rest.
          changeCode ? fetchParty(side, changeCode) : Promise.resolve(null),
        ])
        if (!alive) return
        setTerms(term)
        if (id) {
          if (!existing || existing.doc_type !== w.docType) { setFailed(true); setError('This draft does not exist.') }
          else {
            const loaded = fromPartyPayload(existing.payload)
            setDraft(existing); setMode(loaded.mode); setForm(loaded.form); setOriginal(loaded.original)
            setTax(loaded.tax ?? loaded.taxOriginal); setTaxOriginal(loaded.taxOriginal); setTaxOpen(!!loaded.tax)
          }
        } else if (live) {
          setForm(partyFromRecord(live.record)); setOriginal(partyFromRecord(live.record))
          if (live.tax) { const t = taxFromRecord(live.tax); setTax(t); setTaxOriginal(t); setTaxOpen(true) }
        }
      } catch (e) {
        if (alive) { setFailed(true); setError(e instanceof Error ? e.message : String(e)) }
      } finally {
        if (alive) setLoading(false)
      }
    })()
    return () => { alive = false }
  }, [id, changeCode, side, w.docType])

  const editable = draft ? canEdit(draft, staff?.id) : !id && !failed
  const set = (patch: Partial<PartyFormState>) => setForm(f => ({ ...f, ...patch }))
  const setTaxField = (patch: Partial<TaxFormState>) => setTax(t => (t ? { ...t, ...patch } : t))
  const list = w.base

  const save = async (thenSubmit: boolean) => {
    setError(null)
    const found = thenSubmit ? partyProblems(form, tax, taxOriginal) : []
    setProblems(found)
    if (found.length) return
    setBusy(true)
    try {
      const payload = toPartyPayload(mode, form, original, { tax, taxOriginal })
      await saveDraft({
        id: draftId, docType: w.docType, payload, docDate: today, partyCode: (payload.record as { accNo: string }).accNo || null,
        total: 0, description: form.companyName.trim(),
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

  const text = (key: keyof PartyFormState, label: string, extra: { maxLength?: number } = {}) => (
    <div>
      <label className={LABEL} htmlFor={`pf-${key}`}>{label}</label>
      <input id={`pf-${key}`} className={INPUT} disabled={!editable} value={String(form[key])} onChange={e => set({ [key]: e.target.value } as Partial<PartyFormState>)} {...extra} />
    </div>
  )

  const taxText = (key: keyof TaxFormState, label: string) => (
    <div>
      <label className={LABEL} htmlFor={`pt-${key}`}>{label}</label>
      <input id={`pt-${key}`} className={INPUT} disabled={!editable} readOnly={key === 'tin' && !!taxOriginal?.tin.trim()} value={tax ? tax[key] : ''} onChange={e => setTaxField({ [key]: e.target.value } as Partial<TaxFormState>)} />
    </div>
  )

  return (
    <div className="mx-auto max-w-3xl p-4 sm:p-6">
      <PageHeader eyebrow="Accounts" title={mode === 'edit' ? `Change ${w.one}` : `New ${w.one}`}
        subtitle="Saved in Craft OS until someone approves it"
        actions={<>{draft && <DraftStatusBadge status={draft.status} voided={!!draft.voided_at} />}<ButtonLink to={list} variant="ghost">Back</ButtonLink></>} />

      {draft?.status === 'rejected' && draft.reject_reason && (
        <Card className="mb-4 border border-bad/25"><p className="text-sm text-bad"><strong>Rejected:</strong> <span>{draft.reject_reason}</span></p></Card>
      )}
      {draft && (draft.status === 'failed' || draft.status === 'unknown' || draft.status === 'needs_review') && draft.last_error && (
        <Card className="mb-4 border border-bad/25"><p className="text-sm text-bad"><strong>AutoCount said:</strong> <span>{draft.last_error}</span></p></Card>
      )}
      {error && (failed || !editable) && <Card className="mb-4 border border-bad/25"><p className="text-sm text-bad">{error}</p></Card>}

      {!failed && (
        <>
          <Card className="mb-4">
            <div className="grid gap-4 sm:grid-cols-3">
              <div>
                <label className={LABEL} htmlFor="pf-accNo">Code</label>
                <input id="pf-accNo" className={`${INPUT} uppercase`} disabled={!editable || mode === 'edit'} value={form.accNo} onChange={e => set({ accNo: e.target.value.toUpperCase() })} />
              </div>
              <div className="sm:col-span-2">{text('companyName', 'Name')}</div>
            </div>
            <div className="grid gap-4 sm:grid-cols-2 mt-4">
              {text('registerNo', 'Registration no.')}
              <div>
                <label className={LABEL} htmlFor="pf-creditTerm">Credit term</label>
                <select id="pf-creditTerm" className={INPUT} disabled={!editable} value={form.creditTerm} onChange={e => set({ creditTerm: e.target.value })}>
                  <option value="">Select…</option>
                  {terms.map(t => <option key={t.code} value={t.code}>{t.code}</option>)}
                  {form.creditTerm && !terms.some(t => t.code === form.creditTerm) && <option value={form.creditTerm}>{form.creditTerm}</option>}
                </select>
              </div>
            </div>
            <div className="grid gap-4 sm:grid-cols-3 mt-4">
              <div className="sm:col-span-2">{text('address', 'Address')}</div>
              {text('postCode', 'Postcode')}
            </div>
            <div className="grid gap-4 sm:grid-cols-3 mt-4">
              {text('phone1', 'Phone')}
              {text('emailAddress', 'Email')}
              {text('attention', 'Attention')}
            </div>
            <label className="mt-4 flex items-center gap-2 text-sm text-brown-dark">
              <input type="checkbox" className="h-4 w-4" disabled={!editable} checked={form.isActive} onChange={e => set({ isActive: e.target.checked })} />
              Active
            </label>
          </Card>

          <Card className="mb-4">
            {taxOriginal ? (
              <p className="text-sm font-medium text-brown-dark">Tax details (for e-Invoice)</p>
            ) : (
              <button type="button" aria-expanded={taxOpen} className="flex w-full items-center justify-between text-left text-sm font-medium text-brown-dark" onClick={() => setTaxOpen(o => !o)}>
                <span>Tax details (for e-Invoice)</span>
                <span aria-hidden className="text-xs text-brown-muted">{taxOpen ? 'Hide' : tax ? 'Show' : 'Add'}</span>
              </button>
            )}
            {(taxOpen || !!taxOriginal) && (
              <div className="mt-4">
                {!taxOriginal && (
                  <label className="flex items-center gap-2 text-sm text-brown-dark">
                    <input type="checkbox" className="h-4 w-4" disabled={!editable} checked={!!tax}
                      onChange={e => {
                        if (e.target.checked) setTax(taxKept ?? emptyTax(form.companyName.trim()))
                        else { setTaxKept(tax); setTax(null) }
                      }} />
                    {`This ${w.one} has tax details`}
                  </label>
                )}
                {tax && (
                  <>
                    <div className="grid gap-4 sm:grid-cols-3 mt-4">
                      <div className="sm:col-span-2">{taxText('name', 'Tax name')}</div>
                      {taxText('tin', 'TIN')}
                    </div>
                    <div className="grid gap-4 sm:grid-cols-3 mt-4">
                      {taxText('businessRegistrationNumber', 'Business registration no.')}
                      {taxText('sstRegistrationNumber', 'SST no.')}
                      <div />
                    </div>
                    <div className="grid gap-4 sm:grid-cols-3 mt-4">
                      <div>
                        <label className={LABEL} htmlFor="pt-identityType">Identity type</label>
                        <select id="pt-identityType" className={INPUT} disabled={!editable} value={tax.identityType} onChange={e => setTaxField({ identityType: e.target.value })}>
                          <option value="" />
                          {IDENTITY_TYPES.map(t => <option key={t} value={t}>{t}</option>)}
                          {tax.identityType && !(IDENTITY_TYPES as readonly string[]).includes(tax.identityType) && <option value={tax.identityType}>{tax.identityType}</option>}
                        </select>
                      </div>
                      <div className="sm:col-span-2">{taxText('identityNo', 'Identity no.')}</div>
                    </div>
                    <div className="grid gap-4 sm:grid-cols-3 mt-4">
                      <div className="sm:col-span-2">{taxText('address', 'Tax address')}</div>
                      {taxText('postCode', 'Post code')}
                    </div>
                    <div className="grid gap-4 sm:grid-cols-3 mt-4">
                      {taxText('city', 'City')}
                      <div>
                        <label className={LABEL} htmlFor="pt-stateCode">State</label>
                        <select id="pt-stateCode" className={INPUT} disabled={!editable} value={tax.stateCode} onChange={e => setTaxField({ stateCode: e.target.value })}>
                          {!tax.stateCode && <option value="" />}
                          {STATES.map(st => <option key={st.code} value={st.code}>{`${st.code} ${st.name}`}</option>)}
                          {tax.stateCode && !STATES.some(st => st.code === tax.stateCode) && <option value={tax.stateCode}>{tax.stateCode}</option>}
                        </select>
                      </div>
                      {taxText('countryCode', 'Country')}
                    </div>
                    <div className="grid gap-4 sm:grid-cols-2 mt-4">
                      {taxText('phone', 'Tax phone')}
                      {taxText('emailAddress', 'Tax email')}
                    </div>
                  </>
                )}
              </div>
            )}
          </Card>

          {problems.length > 0 && (
            <Card className="mb-4 border border-bad/25"><ul role="alert" className="text-sm text-bad list-disc pl-5">{problems.map(p => <li key={p}>{p}</li>)}</ul></Card>
          )}
          {error && editable && <Card className="mb-4 border border-bad/25"><p role="alert" className="text-sm text-bad">{error}</p></Card>}
          {!editable && (
            <div className="flex justify-end"><DiscardButton draft={draft} backTo={list} disabled={busy} /></div>
          )}
          {editable && (
            <div className="flex gap-3 justify-end">
              <DiscardButton draft={draft} backTo={list} disabled={busy} />
              <Button variant="secondary" disabled={busy} onClick={() => save(false)}>Save draft</Button>
              <Button disabled={busy} onClick={() => save(true)}>Submit for approval</Button>
            </div>
          )}
        </>
      )}
    </div>
  )
}
