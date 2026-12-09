import { ButtonLink } from '../../shared/components/ui'
import { isLedgerType, viewPath } from './docs'
import type { AcDraft } from './types'

/** On a posted draft's own page: the document as AutoCount holds it. */
export function ViewLink({ draft }: { draft: Pick<AcDraft, 'status' | 'doc_type' | 'autocount_doc_no'> | null }) {
  if (!draft || draft.status !== 'posted' || !draft.autocount_doc_no || !isLedgerType(draft.doc_type)) return null
  return <ButtonLink to={viewPath(draft.doc_type, draft.autocount_doc_no)} variant="secondary">Open in AutoCount view</ButtonLink>
}
