import { describe, expect, it } from 'vitest'
import { filterDrafts, hasKeyProblem, overviewCounts } from './overview'
import type { AcDraft, DraftStatus } from './types'

const d = (id: string, status: DraftStatus, created_by: string, updated_at = '2026-12-09T02:00:00Z') =>
  ({ id, status, created_by, updated_at }) as AcDraft

const drafts = [
  d('a', 'draft', 'me'), d('b', 'rejected', 'me'), d('c', 'draft', 'other'),
  d('e', 'submitted', 'me'), d('f', 'submitted', 'other'),
  d('g', 'failed', 'other'), d('h', 'unknown', 'me'), d('n', 'needs_review', 'other'),
  d('i', 'posted', 'me', '2026-12-08T20:00:00Z'),   // 04:00 on the 9th in Malaysia
  d('j', 'posted', 'me', '2026-12-08T10:00:00Z'),   // 18:00 on the 8th in Malaysia
]

describe('overviewCounts', () => {
  it('counts my drafts, what awaits approval, failed pushes and what was posted today in Malaysia', () => {
    expect(overviewCounts(drafts, 'me', '2026-12-09')).toEqual({ mine: 2, awaiting: 2, failed: 3, postedToday: 1 })
  })
})

describe('filterDrafts', () => {
  it('returns the rows behind each counter', () => {
    const ids = (f: Parameters<typeof filterDrafts>[1]) => filterDrafts(drafts, f, 'me', '2026-12-09').map(x => x.id)
    expect(ids('mine')).toEqual(['a', 'b'])
    expect(ids('awaiting')).toEqual(['e', 'f'])
    expect(ids('failed')).toEqual(['g', 'h', 'n'])
    expect(ids('posted')).toEqual(['i'])
    expect(ids('all')).toHaveLength(10)
  })
})

describe('hasKeyProblem', () => {
  it('is true only while a push is stopped on the API key', () => {
    expect(hasKeyProblem(drafts)).toBe(false)
    expect(hasKeyProblem([{ ...d('k', 'failed', 'me'), fail_kind: 'validation' } as AcDraft])).toBe(false)
    expect(hasKeyProblem([{ ...d('k', 'failed', 'me'), fail_kind: 'auth' } as AcDraft])).toBe(true)
  })
})
