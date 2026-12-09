import { useEffect, useState } from 'react'
import { useParams, useSearchParams } from 'react-router-dom'
import { useAuth } from '../auth/AuthContext'
import { ButtonLink, Card, PageHeader } from '../../shared/components/ui'
import { fetchDocument, fetchDraft } from './accountsApi'
import { asRecord, changeRefusal, targetOf, type ChangeMode, type ChangeTarget } from './change'
import CashFormPage from './CashForm'
import { DiscardButton } from './DiscardButton'
import { TYPE_LABEL, isChangeable } from './docs'
import { canEdit } from './draftStatus'
import JournalFormPage from './JournalForm'
import TradeFormPage from './TradeForm'
import type { TradeKind } from './trade'
import type { AcDraft } from './types'
import { enteredHere, toViewModel } from './view'

const LIST = '/accounts/changes'
const NEW = '/accounts/changes/new'
const message = (e: unknown) => (e instanceof Error ? e.message : String(e))

export default function ChangeFormPage() {
  const { id } = useParams()
  const [params] = useSearchParams()
  // One component serves a new change and a saved one; a key keeps one's state out of the other.
  return <ChangeLoader key={`${id ?? 'new'}/${params.get('type') ?? ''}/${params.get('no') ?? ''}`} />
}

type State = { kind: 'loading' } | { kind: 'error'; text: string; draft: AcDraft | null; again?: string } | { kind: 'ready'; mode: ChangeMode }

/** Finds what is being changed, reads it live, and hands the right form its change mode. */
function ChangeLoader() {
  const { id } = useParams()
  const [params] = useSearchParams()
  const { staff } = useAuth()
  const queryType = params.get('type') ?? ''
  const queryNo = params.get('no') ?? ''
  const [state, setState] = useState<State>({ kind: 'loading' })

  useEffect(() => {
    let alive = true
    const fail = (text: string, draft: AcDraft | null = null, again?: string) => { if (alive) setState({ kind: 'error', text, draft, again }) }
    ;(async () => {
      let draft: AcDraft | null = null
      let target: ChangeTarget | null = null
      try {
        if (id) {
          draft = await fetchDraft(id)
          if (!alive) return
          if (!draft || draft.doc_type !== 'amend') return fail('This document does not exist.')
          target = targetOf(draft.payload)
          if (!target) return fail('This change names no document it can change.', draft)
        } else if (isChangeable(queryType) && queryNo) {
          target = { docType: queryType, docNo: queryNo }
        } else {
          return fail('Open a document and press Edit to start a change.')
        }
      } catch (e) {
        return fail(message(e))
      }

      let live: ChangeMode['live'] = null
      let fresh = ''
      try {
        const r = await fetchDocument(target.docType, target.docNo)
        live = r.document
        fresh = r.basis
      } catch (e) {
        // A saved change still opens when AutoCount cannot be reached; a new one has nothing to start from.
        if (!draft) return fail(message(e))
      }
      if (!alive) return
      if (live) {
        const vm = toViewModel(target.docType, live)
        if (vm.cancelled && (!draft || canEdit(draft, staff?.id))) return fail(`${target.docNo} is void and cannot be changed.`, draft)
        if (!enteredHere(vm) && (!draft || canEdit(draft, staff?.id))) {
          return fail(`${target.docNo} was not entered in Craft OS. Change it in AutoCount.`, draft)
        }
        const editable = !draft || canEdit(draft, staff?.id)
        const refusal = changeRefusal(target.docNo, live, !!draft)
        if (refusal && editable) return fail(refusal, draft)
      }
      if (!draft && !fresh) return fail('This document cannot be changed right now. Try again.')
      const stored = draft ? asRecord(draft.payload) : null
      // The document moved on after the change was entered: its before no longer describes it.
      if (draft && live && fresh && canEdit(draft, staff?.id) && stored?.basis !== fresh) {
        const again = `${NEW}?type=${encodeURIComponent(target.docType)}&no=${encodeURIComponent(target.docNo)}`
        return fail(`${target.docNo} changed in AutoCount after this change was entered. Discard this change and start again.`, draft, again)
      }
      setState({
        kind: 'ready',
        mode: {
          target, live, draft,
          // A saved change keeps the basis and the before it started from, however long ago that was.
          basis: stored ? (typeof stored.basis === 'string' ? stored.basis : '') : fresh,
          before: stored && stored.before && typeof stored.before === 'object' ? asRecord(stored.before) : null,
        },
      })
    })()
    return () => { alive = false }
  }, [id, queryType, queryNo, staff?.id])

  if (state.kind === 'loading') return <p className="p-6 text-sm text-brown-muted">Loading…</p>
  if (state.kind === 'error') {
    return (
      <div className="mx-auto max-w-3xl p-4 sm:p-6">
        <PageHeader eyebrow="Accounts" title="Change" subtitle="Nothing changes in AutoCount until someone else approves it"
          actions={<ButtonLink to={LIST} variant="ghost">Back</ButtonLink>} />
        <Card className="mb-4 border border-bad/25"><p role="alert" className="text-sm text-bad">{state.text}</p></Card>
        {state.draft && (
          <div className="flex justify-end gap-2">
            {state.again && <ButtonLink to={state.again} variant="secondary">Start again</ButtonLink>}
            <DiscardButton draft={state.draft} backTo={LIST} />
          </div>
        )}
      </div>
    )
  }

  const { mode } = state
  const t = mode.target.docType
  if (t === 'journal') return <JournalFormPage change={mode} />
  if (t === 'receipt' || t === 'payment') return <CashFormPage kind={t} change={mode} />
  if (isChangeable(t)) return <TradeFormPage kind={t as TradeKind} change={mode} />
  return <Card className="border border-bad/25"><p className="text-sm text-bad">{`${TYPE_LABEL[t]} cannot be changed.`}</p></Card>
}
