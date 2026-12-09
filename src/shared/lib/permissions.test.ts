import { describe, it, expect, vi } from 'vitest'

// permissions.ts also exports useCan(), which pulls in AuthContext/lookups —
// both of which instantiate the Supabase client at module load time. Mock
// them out so this file can unit-test the pure canReviewStaff function
// without needing real Supabase env vars.
vi.mock('../../features/auth/AuthContext', () => ({ useAuth: () => ({ staff: null }) }))
vi.mock('./lookups', () => ({ useLookups: () => ({ roleCaps: {} }) }))

import { canReviewStaff, canReadStaffPrivate, isManagerTier, creatableRanks, canManageHrRecords, canManageSalary } from './permissions'
import { DEFAULT_SYSTEM_ROLE_CAPS, SYSTEM_ROLES } from '../types'
import type { Capability, Rank, SystemRole, Staff } from '../types'

type Me = Pick<Staff, 'rank' | 'system_role' | 'department' | 'branch' | 'branch_id'>
type Target = Pick<Staff, 'rank' | 'department' | 'branch' | 'branch_id'>

const me = (overrides: Partial<Me> = {}): Me => ({
  rank: 'supervisor',
  system_role: 'supervisor',
  department: 'barista',
  branch: 'Main',
  branch_id: null,
  ...overrides,
})

const target = (overrides: Partial<Target> = {}): Target => ({
  rank: 'junior',
  department: 'barista',
  branch: 'Main',
  branch_id: null,
  ...overrides,
})

describe('canReviewStaff', () => {
  it('manager rank is true regardless of branch/department, even reviewing a supervisor', () => {
    const m = me({ rank: 'manager', department: 'kitchen', branch: 'Other' })
    const t = target({ rank: 'supervisor', department: 'barista', branch: 'Main' })
    expect(canReviewStaff(m, t)).toBe(true)
  })

  it('system_role-promoted manager (rank trainee) is true', () => {
    const m = me({ rank: 'trainee', system_role: 'manager' as SystemRole })
    expect(canReviewStaff(m, target())).toBe(true)
  })

  it('supervisor same branch text + same department + target junior is true', () => {
    expect(canReviewStaff(me(), target())).toBe(true)
  })

  it('supervisor different department is false', () => {
    const t = target({ department: 'kitchen' })
    expect(canReviewStaff(me(), t)).toBe(false)
  })

  it('supervisor different branch text is false', () => {
    const t = target({ branch: 'Other' })
    expect(canReviewStaff(me(), t)).toBe(false)
  })

  it('target rank supervisor is false, target rank manager is false', () => {
    expect(canReviewStaff(me(), target({ rank: 'supervisor' as Rank }))).toBe(false)
    expect(canReviewStaff(me(), target({ rank: 'manager' as Rank }))).toBe(false)
  })

  it('branch_id wins over branch text when both set: equal ids + different text is true', () => {
    const m = me({ branch_id: 'b1', branch: 'Main' })
    const t = target({ branch_id: 'b1', branch: 'Other' })
    expect(canReviewStaff(m, t)).toBe(true)
  })

  it('branch_id wins over branch text when both set: different ids + same text is false', () => {
    const m = me({ branch_id: 'b1', branch: 'Main' })
    const t = target({ branch_id: 'b2', branch: 'Main' })
    expect(canReviewStaff(m, t)).toBe(false)
  })

  it('one branch_id null falls back to text compare: equal text is true', () => {
    const m = me({ branch_id: 'b1', branch: 'Main' })
    const t = target({ branch_id: null, branch: 'Main' })
    expect(canReviewStaff(m, t)).toBe(true)
  })

  it('one branch_id null falls back to text compare: me.branch null is false', () => {
    const m = me({ branch_id: 'b1', branch: null })
    const t = target({ branch_id: null, branch: 'Main' })
    expect(canReviewStaff(m, t)).toBe(false)
  })

  it('plain staff (rank junior, system_role staff) is false', () => {
    const m = me({ rank: 'junior', system_role: 'staff' as SystemRole })
    expect(canReviewStaff(m, target())).toBe(false)
  })

  it('null me is false', () => {
    expect(canReviewStaff(null, target())).toBe(false)
  })

  it('hr system_role (rank trainee) is false', () => {
    const m = me({ rank: 'trainee', system_role: 'hr' as SystemRole })
    expect(canReviewStaff(m, target())).toBe(false)
  })
})

describe('canReadStaffPrivate', () => {
  const who = (rank: Rank, system_role: SystemRole) => ({ rank, system_role })

  it('allows hr, manager, admin and owner system roles regardless of rank', () => {
    expect(canReadStaffPrivate(who('trainee', 'hr'))).toBe(true)
    expect(canReadStaffPrivate(who('trainee', 'manager'))).toBe(true)
    expect(canReadStaffPrivate(who('junior', 'admin'))).toBe(true)
    expect(canReadStaffPrivate(who('senior', 'owner'))).toBe(true)
  })

  it('allows rank manager even when system_role lags behind', () => {
    expect(canReadStaffPrivate(who('manager', 'staff'))).toBe(true)
  })

  it('denies supervisors and plain staff', () => {
    expect(canReadStaffPrivate(who('supervisor', 'supervisor'))).toBe(false)
    expect(canReadStaffPrivate(who('senior', 'staff'))).toBe(false)
  })

  it('denies when there is no signed-in staff', () => {
    expect(canReadStaffPrivate(null)).toBe(false)
    expect(canReadStaffPrivate(undefined)).toBe(false)
  })
})

describe('isManagerTier / creatableRanks', () => {
  const who = (rank: Rank, system_role: SystemRole) => ({ rank, system_role })

  it('treats rank manager and system_role manager/admin/owner as manager-tier', () => {
    expect(isManagerTier(who('manager', 'staff'))).toBe(true)
    expect(isManagerTier(who('senior', 'manager'))).toBe(true)
    expect(isManagerTier(who('trainee', 'admin'))).toBe(true)
    expect(isManagerTier(who('trainee', 'owner'))).toBe(true)
  })

  it('does not treat supervisor, hr or staff as manager-tier', () => {
    expect(isManagerTier(who('supervisor', 'supervisor'))).toBe(false)
    expect(isManagerTier(who('senior', 'hr'))).toBe(false)
    expect(isManagerTier(who('trainee', 'staff'))).toBe(false)
    expect(isManagerTier(null)).toBe(false)
  })

  it('offers every rank to manager-tier and only trainee/junior/senior otherwise', () => {
    expect(creatableRanks(who('manager', 'manager'))).toEqual(['trainee', 'junior', 'senior', 'supervisor', 'manager'])
    expect(creatableRanks(who('trainee', 'owner'))).toEqual(['trainee', 'junior', 'senior', 'supervisor', 'manager'])
    expect(creatableRanks(who('supervisor', 'supervisor'))).toEqual(['trainee', 'junior', 'senior'])
    expect(creatableRanks(who('senior', 'hr'))).toEqual(['trainee', 'junior', 'senior'])
    expect(creatableRanks(null)).toEqual(['trainee', 'junior', 'senior'])
  })
})

// ─── Leave / Claims / Salary team-view gates ────────────────────────────────

const RANKS: Rank[] = ['trainee', 'junior', 'senior', 'supervisor', 'manager']
type Caps = Partial<Record<SystemRole, Partial<Record<Capability, boolean>>>>
/** can() as useCan() builds it: the role's row of the (possibly overridden) matrix. */
const canFor = (role: SystemRole, overrides: Caps = {}) => (cap: Capability) =>
  !!({ ...DEFAULT_SYSTEM_ROLE_CAPS[role], ...(overrides[role] ?? {}) })[cap]
const who = (rank: Rank, system_role: SystemRole) => ({ rank, system_role })

describe('canManageHrRecords (Leave + Claims team view)', () => {
  it('is false with no staff', () => {
    expect(canManageHrRecords(null, () => true)).toBe(false)
  })

  it('low-rank hr / admin / owner / manager / supervisor roles see the team view', () => {
    for (const role of ['hr', 'admin', 'owner', 'manager', 'supervisor'] as SystemRole[]) {
      expect(canManageHrRecords(who('junior', role), canFor(role)), role).toBe(true)
    }
  })

  it('plain staff do not', () => {
    for (const rank of ['trainee', 'junior', 'senior'] as Rank[]) {
      expect(canManageHrRecords(who(rank, 'staff'), canFor('staff')), rank).toBe(false)
    }
  })

  it('nobody loses the view they had by rank, whatever their system role or the matrix says', () => {
    const noHr: Caps = Object.fromEntries(SYSTEM_ROLES.map(r => [r, { manage_hr: false }]))
    for (const rank of ['supervisor', 'manager'] as Rank[]) {
      for (const role of SYSTEM_ROLES) {
        expect(canManageHrRecords(who(rank, role), canFor(role, noHr)), `${rank}/${role}`).toBe(true)
      }
    }
  })

  it('the Owner can take manage_hr away from a role', () => {
    expect(canManageHrRecords(who('senior', 'hr'), canFor('hr', { hr: { manage_hr: false } }))).toBe(false)
  })

  it('granting manage_hr to the staff role does not open a view RLS would leave empty', () => {
    expect(canManageHrRecords(who('senior', 'staff'), canFor('staff', { staff: { manage_hr: true } }))).toBe(false)
  })

  it('falls back to the rank-derived role when system_role is missing', () => {
    const legacy = { rank: 'junior', system_role: undefined } as unknown as Pick<Staff, 'rank' | 'system_role'>
    expect(canManageHrRecords(legacy, canFor('staff'))).toBe(false)
  })

  it('with default caps, matches the RLS rule for every rank x role', () => {
    for (const rank of RANKS) for (const role of SYSTEM_ROLES) {
      const rls = rank === 'supervisor' || rank === 'manager'
        || ['hr', 'supervisor', 'manager', 'admin', 'owner'].includes(role)
      expect(canManageHrRecords(who(rank, role), canFor(role)), `${rank}/${role}`).toBe(rls)
    }
  })
})

describe('canManageSalary (all-staff salary table)', () => {
  it('is false with no staff', () => {
    expect(canManageSalary(null, () => true)).toBe(false)
  })

  it('low-rank hr / manager / admin / owner roles see the table', () => {
    for (const role of ['hr', 'manager', 'admin', 'owner'] as SystemRole[]) {
      expect(canManageSalary(who('junior', role), canFor(role)), role).toBe(true)
    }
  })

  it('rank manager keeps it whatever the system role or matrix', () => {
    for (const role of SYSTEM_ROLES) {
      expect(canManageSalary(who('manager', role), canFor(role, { [role]: { view_salary: false } })), role).toBe(true)
    }
  })

  it('supervisors and staff see only their own payslips', () => {
    expect(canManageSalary(who('supervisor', 'supervisor'), canFor('supervisor'))).toBe(false)
    expect(canManageSalary(who('senior', 'staff'), canFor('staff'))).toBe(false)
  })

  it('granting view_salary to supervisor does not open a table RLS would leave empty', () => {
    expect(canManageSalary(who('supervisor', 'supervisor'), canFor('supervisor', { supervisor: { view_salary: true } }))).toBe(false)
  })

  it('the Owner can take view_salary away from hr', () => {
    expect(canManageSalary(who('senior', 'hr'), canFor('hr', { hr: { view_salary: false } }))).toBe(false)
  })

  it('with default caps, matches the RLS rule for every rank x role', () => {
    for (const rank of RANKS) for (const role of SYSTEM_ROLES) {
      const rls = rank === 'manager' || ['hr', 'manager', 'admin', 'owner'].includes(role)
      expect(canManageSalary(who(rank, role), canFor(role)), `${rank}/${role}`).toBe(rls)
    }
  })
})
