import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { Link, useParams } from 'react-router-dom'
import { Badge, Button, ButtonLink, Card, PageHeader } from '../../shared/components/ui'
import { buttonClasses } from '../../shared/components/ui/Button'
import { fetchDocument, fetchDraftByDocNo, fetchStaffNames, setDocStatus, type DocStatus } from './accountsApi'
import { Attachments } from './Attachments'
import { TYPE_LABEL, changePath, draftPath, isLedgerType, listPath, printPath, viewPath } from './docs'
import { formatCents } from './journal'
import { PARTY_WORDS } from './party'
import type { AcDraft, DocumentResult, LedgerDocType } from './types'
import { isPrintable } from './print'
import { toViewModel, viewActions, type ViewModel } from './view'

const money = (c: number | null) => (c === null ? '' : formatCents(c))
const TH = 'p-3 text-xs text-brown-muted font-normal'

const PARTY_LABEL: Partial<Record<LedgerDocType, string>> = {
  quotation: 'Customer', invoice: 'Customer', credit_note: 'Customer', purchase_invoice: 'Supplier', purchase_order: 'Supplier',
  purchase_return: 'Supplier', receipt: 'Received from', payment: 'Paid to', knock_off: 'Account',
}

// A knock-off's account could be either side, so it is shown without a link.
const PARTY_SIDE: Partial<Record<LedgerDocType, 'customer' | 'supplier'>> = {
  quotation: 'customer', invoice: 'customer', credit_note: 'customer', receipt: 'customer',
  purchase_invoice: 'supplier', purchase_order: 'supplier', purchase_return: 'supplier', payment: 'supplier',
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <p className="text-xs font-medium text-brown-muted mb-0.5">{label}</p>
      <div className="text-sm text-brown-dark whitespace-pre-line break-words">{children}</div>
    </div>
  )
}

function Total({ label, value, strong = false }: { label: string; value: number | null; strong?: boolean }) {
  if (value === null) return null
  return (
    <div className={`flex justify-between gap-6 py-1 ${strong ? 'font-semibold text-brown-dark' : 'text-brown-muted'}`}>
      <span>{label}</span><span className="text-brown-dark">{formatCents(value)}</span>
    </div>
  )
}

function Lines({ vm }: { vm: ViewModel }) {
  if (!vm.lines.length) return null
  const right = 'p-3 text-right'
  return (
    <Card padded={false} className="mb-4 overflow-x-auto">
      <table className="w-full text-sm min-w-[560px]">
        <thead><tr className="text-left border-b border-border-mid">
          {vm.layout === 'knockoff'
            ? <><th className={TH}>Document</th><th className={TH}>Type</th><th className={`${TH} text-right`}>Amount</th></>
            : vm.layout === 'journal'
              ? <><th className={TH}>Account</th><th className={TH}>Description</th><th className={`${TH} text-right`}>Debit</th><th className={`${TH} text-right`}>Credit</th></>
              : vm.layout === 'cash'
                ? <><th className={TH}>Account</th><th className={TH}>Description</th><th className={`${TH} text-right`}>Amount</th></>
                : <><th className={TH}>Account</th><th className={TH}>Description</th><th className={`${TH} text-right`}>Qty</th><th className={`${TH} text-right`}>Price</th><th className={TH}>Tax code</th><th className={`${TH} text-right`}>Amount</th></>}
        </tr></thead>
        <tbody>
          {vm.lines.map((l, i) => (
            <tr key={i} className="border-b border-border-mid/60">
              {vm.layout === 'knockoff' && <><td className="p-3 font-mono text-xs">{l.accNo}</td><td className="p-3">{l.description}</td><td className={right}>{money(l.amount)}</td></>}
              {vm.layout === 'journal' && <><td className="p-3 font-mono text-xs">{l.accNo}</td><td className="p-3">{l.description}</td><td className={right}>{l.dr ? money(l.dr) : ''}</td><td className={right}>{l.cr ? money(l.cr) : ''}</td></>}
              {vm.layout === 'cash' && <><td className="p-3 font-mono text-xs">{l.accNo}</td><td className="p-3">{l.description}</td><td className={right}>{money(l.amount)}</td></>}
              {vm.layout === 'trade' && (
                <>
                  <td className="p-3 font-mono text-xs">{l.accNo}</td><td className="p-3">{l.description}</td><td className={right}>{l.qty}</td>
                  <td className={right}>{l.unitPrice === null ? '' : formatCents(Math.round(l.unitPrice * 100))}</td><td className="p-3">{l.taxCode}</td><td className={right}>{money(l.amount)}</td>
                </>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </Card>
  )
}

export default function DocumentViewPage() {
  const { docType = '', docNo = '' } = useParams()
  if (!isLedgerType(docType)) {
    return <div className="mx-auto max-w-5xl p-4 sm:p-6"><Card className="border border-bad/25"><p className="text-sm text-bad">This type of document has no view.</p></Card></div>
  }
  // Keyed so that moving from one document to another starts from a clean page.
  return <DocumentView key={`${docType}/${docNo}`} docType={docType} docNo={docNo} />
}

function DocumentView({ docType, docNo }: { docType: LedgerDocType; docNo: string }) {
  const [result, setResult] = useState<DocumentResult | null>(null)
  const [draft, setDraft] = useState<AcDraft | null>(null)
  const [author, setAuthor] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [losing, setLosing] = useState(false)
  const [lostReason, setLostReason] = useState('')

  const load = useCallback(async () => {
    try {
      setResult(await fetchDocument(docType, docNo))
      setError(null)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }, [docType, docNo])

  useEffect(() => { load() }, [load])

  // Who entered it is a nicety: when it cannot be found the document still shows.
  useEffect(() => {
    let alive = true
    fetchDraftByDocNo(docType, docNo)
      .then(async d => {
        if (!alive || !d) return
        setDraft(d)
        const names = await fetchStaffNames([d.created_by]).catch(() => ({} as Record<string, string>))
        if (alive) setAuthor(names[d.created_by] ?? 'someone')
      })
      .catch(() => {})
    return () => { alive = false }
  }, [docType, docNo])

  const mark = async (status: DocStatus, reason?: string) => {
    if (docType !== 'quotation' && docType !== 'purchase_order') return
    setBusy(true); setError(null)
    try {
      await (reason ? setDocStatus(docType, docNo, status, reason) : setDocStatus(docType, docNo, status))
      setLosing(false); setLostReason('')
      await load()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  const back = listPath(docType) ?? '/accounts'
  const vm = result ? toViewModel(docType, result.document) : null
  const act = vm ? viewActions(vm) : null
  const voidWord = docType === 'knock_off' ? 'Delete knock-off' : 'Void'

  const header = (
    <PageHeader eyebrow="Accounts" title={`${TYPE_LABEL[docType]} ${docNo}`} subtitle="As AutoCount holds it"
      actions={<>
        {vm && isPrintable(docType) && <a href={printPath(docType, docNo)} target="_blank" rel="noopener noreferrer" className={buttonClasses('secondary')}>Print</a>}
        {act?.pay && <ButtonLink to={act.pay.to} variant="secondary">{act.pay.label}</ButtonLink>}
        {act?.canChange && <ButtonLink to={changePath(docType, docNo)} variant="secondary">Edit</ButtonLink>}
        {act?.canVoid && <ButtonLink to={`/accounts/voids/new?type=${docType}&no=${encodeURIComponent(docNo)}`} variant="secondary">{voidWord}</ButtonLink>}
        {act?.copy && <ButtonLink to={act.copy.to} variant="secondary">{act.copy.label}</ButtonLink>}
        <ButtonLink to={back} variant="ghost">Back</ButtonLink>
      </>} />
  )

  if (!vm || !result || !act) {
    return (
      <div className="mx-auto max-w-5xl p-4 sm:p-6">
        {header}
        {error ? <Card className="border border-bad/25"><p className="text-sm text-bad">{error}</p></Card> : <p className="text-sm text-brown-muted">Loading from AutoCount…</p>}
      </div>
    )
  }

  const partySide = PARTY_SIDE[docType]
  const party = vm.partyCode || vm.partyName
  return (
    <div className="mx-auto max-w-5xl p-4 sm:p-6">
      {header}
      {error && <Card className="mb-4 border border-bad/25"><p role="alert" className="text-sm text-bad">{error}</p></Card>}

      <Card className="mb-4">
        <div className="flex items-center gap-2 flex-wrap mb-4">
          {vm.cancelled
            ? <><Badge tone="danger">Void</Badge>{vm.voidReason && <span className="text-sm text-brown-dark">{vm.voidReason}</span>}</>
            : vm.status && <Badge tone={/full payment/i.test(vm.status) ? 'success' : 'neutral'}>{vm.status}</Badge>}
          {!vm.cancelled && draft?.amended_at && <Badge tone="neutral">Changed</Badge>}
        </div>
        <div className="grid gap-4 sm:grid-cols-3">
          {vm.docDate && <Field label="Date">{vm.docDate}</Field>}
          {vm.dueDate && <Field label="Due date">{vm.dueDate}</Field>}
          {vm.creditTerm && <Field label="Credit term">{vm.creditTerm}</Field>}
          {party && (
            <Field label={PARTY_LABEL[docType] ?? 'Party'}>
              {vm.partyCode && partySide
                ? <Link className="underline-offset-2 hover:underline" to={`${PARTY_WORDS[partySide].base}/${encodeURIComponent(vm.partyCode)}`}>{vm.partyCode}</Link>
                : vm.partyCode}
              {vm.partyCode && vm.partyName ? ` · ${vm.partyName}` : vm.partyName}
            </Field>
          )}
          {vm.description && <Field label="Description">{vm.description}</Field>}
          {vm.note && <Field label="Note">{vm.note}</Field>}
          {vm.ref && <Field label="Our reference">{vm.ref}</Field>}
        </div>
      </Card>

      <Lines vm={vm} />

      {vm.methods.length > 0 && (
        <Card padded={false} className="mb-4 overflow-x-auto">
          <table className="w-full text-sm min-w-[480px]">
            <thead><tr className="text-left border-b border-border-mid"><th className={TH}>Paid by</th><th className={TH}>Cheque no.</th><th className={`${TH} text-right`}>Amount</th></tr></thead>
            <tbody>
              {vm.methods.map((p, i) => (
                <tr key={i} className="border-b border-border-mid/60"><td className="p-3">{p.method}</td><td className="p-3">{p.chequeNo}</td><td className="p-3 text-right">{money(p.amount)}</td></tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}

      <div className="mb-4 flex justify-end">
        <div className="w-full max-w-xs text-sm">
          <Total label="Total before tax" value={vm.beforeTax} />
          <Total label="Tax" value={vm.tax} />
          <Total label="Total" value={vm.total} strong />
          {vm.outstanding !== null && vm.outstanding > 0 && <Total label="Outstanding" value={vm.outstanding} strong />}
        </div>
      </div>

      {result.settledBy === null && <p className="text-sm text-brown-muted mb-4">Could not load what settled this document.</p>}
      {result.settledBy && result.settledBy.length > 0 && (
        <Card className="mb-4">
          <h2 className="text-sm font-medium text-brown-dark mb-2">Settled by</h2>
          <ul className="text-sm space-y-1">
            {result.settledBy.map(s => (
              <li key={s.docNo} className="flex justify-between gap-4">
                <span><Link className="font-mono text-xs text-brown-dark underline-offset-2 hover:underline" to={viewPath('knock_off', s.docNo)}>{s.docNo}</Link>{s.date && <span className="text-brown-muted">{` · ${String(s.date).slice(0, 10)}`}</span>}</span>
                <span>{formatCents(Math.round(s.amount * 100))}</span>
              </li>
            ))}
          </ul>
        </Card>
      )}

      {act.status.length > 0 && (
        <Card className="mb-4">
          <div className="flex gap-2 flex-wrap items-end">
            {act.status.includes('won') && <Button variant="secondary" disabled={busy} onClick={() => mark('success')}>Mark won</Button>}
            {act.status.includes('lost') && !losing && <Button variant="secondary" disabled={busy} onClick={() => setLosing(true)}>Mark lost</Button>}
            {act.status.includes('close') && <Button variant="secondary" disabled={busy} onClick={() => mark('closed')}>Mark closed</Button>}
            {act.status.includes('reopen') && <Button variant="secondary" disabled={busy} onClick={() => mark('pending')}>Reopen</Button>}
            {losing && (
              <>
                <div>
                  <label className="block text-xs font-medium text-brown-muted mb-1" htmlFor="dv-lost">Reason for losing</label>
                  <input id="dv-lost" className="rounded-lg border border-border-mid bg-white px-3 h-10 text-sm w-72" maxLength={100} value={lostReason} onChange={e => setLostReason(e.target.value)} />
                </div>
                <Button disabled={busy || !lostReason.trim()} onClick={() => mark('lost', lostReason.trim())}>Confirm lost</Button>
                <Button variant="ghost" onClick={() => { setLosing(false); setLostReason('') }}>Cancel</Button>
              </>
            )}
          </div>
        </Card>
      )}

      {draft && (
        <Card className="mb-4">
          <p className="text-sm text-brown-dark">
            {draftPath(draft) ? <Link className="underline-offset-2 hover:underline" to={draftPath(draft)!}>{`Entered in Craft OS by ${author}`}</Link> : `Entered in Craft OS by ${author}`}
          </p>
          <Attachments draftId={draft.id} editable={false} plain />
        </Card>
      )}
    </div>
  )
}
