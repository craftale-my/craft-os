import { Badge } from '../../shared/components/ui'
import { STATUS_LABEL, STATUS_TONE } from './draftStatus'
import type { DraftStatus } from './types'

/**
 * `voided` (the draft's voided_at is set) adds a Void badge: the draft stays Posted, but its document is cancelled.
 * `changed` (amended_at is set) adds a quiet Changed tag: a change to the document has been posted since.
 */
export function DraftStatusBadge({ status, voided = false, changed = false }: { status: DraftStatus; voided?: boolean; changed?: boolean }) {
  return (
    <>
      <Badge tone={STATUS_TONE[status]}>{STATUS_LABEL[status]}</Badge>
      {voided && <Badge tone="danger" className="ml-1">Void</Badge>}
      {changed && !voided && <Badge tone="neutral" className="ml-1">Changed</Badge>}
    </>
  )
}
