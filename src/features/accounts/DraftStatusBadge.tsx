import { Badge } from '../../shared/components/ui'
import { STATUS_LABEL, STATUS_TONE } from './draftStatus'
import type { DraftStatus } from './types'

/** `voided` (the draft's voided_at is set) adds a Void badge: the draft stays Posted, but its document is cancelled. */
export function DraftStatusBadge({ status, voided = false }: { status: DraftStatus; voided?: boolean }) {
  return (
    <>
      <Badge tone={STATUS_TONE[status]}>{STATUS_LABEL[status]}</Badge>
      {voided && <Badge tone="danger" className="ml-1">Void</Badge>}
    </>
  )
}
