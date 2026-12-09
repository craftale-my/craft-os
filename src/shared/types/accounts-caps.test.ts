import { describe, expect, it } from 'vitest'
import { CAPABILITIES, DEFAULT_SYSTEM_ROLE_CAPS } from './index'

describe('accounts capabilities', () => {
  it('are listed for the System Roles screen', () => {
    const keys = CAPABILITIES.map(c => c.key)
    expect(keys).toContain('accounts_entry')
    expect(keys).toContain('accounts_approve')
  })

  it('default to owner (both) and admin (entry only)', () => {
    expect(DEFAULT_SYSTEM_ROLE_CAPS.owner.accounts_entry).toBe(true)
    expect(DEFAULT_SYSTEM_ROLE_CAPS.owner.accounts_approve).toBe(true)
    expect(DEFAULT_SYSTEM_ROLE_CAPS.admin.accounts_entry).toBe(true)
    expect(DEFAULT_SYSTEM_ROLE_CAPS.admin.accounts_approve).toBe(false)
    for (const role of ['hr', 'manager', 'supervisor', 'staff'] as const) {
      expect(DEFAULT_SYSTEM_ROLE_CAPS[role].accounts_entry).toBe(false)
      expect(DEFAULT_SYSTEM_ROLE_CAPS[role].accounts_approve).toBe(false)
    }
  })
})
