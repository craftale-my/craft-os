// Who may call each action of the `autocount` function.
// job = pg_cron with the job secret; approve = accounts_approve; any = accounts_entry or accounts_approve.
export type Access = 'job' | 'approve' | 'any'

export const ACTIONS: Record<string, Access> = {
  test_connection: 'approve',
  sync_master: 'approve',
  push: 'approve',
  list_documents: 'any',
  get_document: 'any',
  push_queue: 'job',
  sync_job: 'job',
}

/** Constant-time comparison; an unset or empty secret matches nothing. */
export function secretMatches(given: string | null, expected: string | undefined): boolean {
  if (!given || !expected || given.length !== expected.length) return false
  let diff = 0
  for (let i = 0; i < given.length; i++) diff |= given.charCodeAt(i) ^ expected.charCodeAt(i)
  return diff === 0
}
