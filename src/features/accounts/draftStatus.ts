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
  rejected: 'Rejected',
}

export const STATUS_TONE: Record<DraftStatus, BadgeTone> = {
  draft: 'neutral', submitted: 'brand', approved: 'brand', pushing: 'brand',
  posted: 'success', failed: 'danger', unknown: 'brand', rejected: 'danger',
}

type Who = Pick<AcDraft, 'status' | 'created_by' | 'fail_kind'>

/** UI gates only. ac_save_draft / ac_approve / ac_retry enforce the same rules. */
export const canEdit = (d: Who, meId: string | undefined) =>
  d.created_by === meId && (d.status === 'draft' || d.status === 'rejected' || d.status === 'failed')

export const canApprove = (d: Who, meId: string | undefined) => d.status === 'submitted' && d.created_by !== meId

export const canRetry = (d: Who) => d.status === 'failed' && d.fail_kind === 'auth'
