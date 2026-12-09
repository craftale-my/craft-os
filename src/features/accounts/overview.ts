import type { AcDraft } from './types'

export type ListFilter = 'all' | 'mine' | 'awaiting' | 'failed' | 'posted'

/** The calendar day in Malaysia (UTC+8, no DST) of an ISO timestamp. */
const dayMYT = (iso: string) => new Date(new Date(iso).getTime() + 8 * 60 * 60 * 1000).toISOString().slice(0, 10)

export function filterDrafts(drafts: AcDraft[], filter: ListFilter, meId: string | undefined, today: string): AcDraft[] {
  switch (filter) {
    case 'mine': return drafts.filter(d => d.created_by === meId && (d.status === 'draft' || d.status === 'rejected'))
    case 'awaiting': return drafts.filter(d => d.status === 'submitted')
    case 'failed': return drafts.filter(d => d.status === 'failed' || d.status === 'unknown' || d.status === 'needs_review')
    case 'posted': return drafts.filter(d => d.status === 'posted' && dayMYT(d.updated_at) === today)
    default: return drafts
  }
}

export function overviewCounts(drafts: AcDraft[], meId: string | undefined, today: string) {
  const n = (f: ListFilter) => filterDrafts(drafts, f, meId, today).length
  return { mine: n('mine'), awaiting: n('awaiting'), failed: n('failed'), postedToday: n('posted') }
}

/** AutoCount refused the API key on some push: nothing more will post until the key is fixed. */
export const hasKeyProblem = (drafts: AcDraft[]) => drafts.some(d => d.status === 'failed' && d.fail_kind === 'auth')
