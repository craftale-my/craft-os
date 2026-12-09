import { Badge } from '../../shared/components/ui'
import { STATUS_LABEL, STATUS_TONE } from './draftStatus'
import type { DraftStatus } from './types'

export function DraftStatusBadge({ status }: { status: DraftStatus }) {
  return <Badge tone={STATUS_TONE[status]}>{STATUS_LABEL[status]}</Badge>
}
