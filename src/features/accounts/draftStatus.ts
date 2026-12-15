import type { BadgeTone } from '../../shared/components/ui'
import type { AcDraft, DraftStatus } from './types'

export const STATUS_LABEL: Record<DraftStatus, string> = {
  draft: 'Draft',
  submitted: 'Awaiting approval',
  approved: 'Sending',
  pushing: 'Sending',
  posted: 'Posted',
  failed: 'Push failed',
  unknown: 'Checking AutoCount',
  needs_review: 'Needs checking',
  rejected: 'Rejected',
}

export const STATUS_TONE: Record<DraftStatus, BadgeTone> = {
  draft: 'neutral', submitted: 'brand', approved: 'brand', pushing: 'brand',
  posted: 'success', failed: 'danger', unknown: 'brand', needs_review: 'danger', rejected: 'danger',
}

/**
 * A quotation changes no ledger figure, so it, a change to it and its void go to AutoCount without a second person.
 * `docType` is the document concerned: the target's for a change or a void. ac_submit enforces the same rule.
 */
export const skipsApproval = (docType: string | null | undefined) => docType === 'quotation'

type Who = Pick<AcDraft, 'status' | 'created_by' | 'fail_kind'>

/** UI gates only. ac_save_draft / ac_approve / ac_retry enforce the same rules. */
export const canEdit = (d: Who, meId: string | undefined) =>
  d.created_by === meId && (d.status === 'draft' || d.status === 'rejected' || d.status === 'failed')

export const canApprove = (d: Who, meId: string | undefined) => d.status === 'submitted' && d.created_by !== meId

export const canRetry = (d: Who) => d.status === 'failed' && d.fail_kind === 'auth'

/** Craft OS cannot tell whether AutoCount has it: an approver checks and resolves it (ac_resolve). */
export const canResolve = (d: Who) => d.status === 'needs_review'
