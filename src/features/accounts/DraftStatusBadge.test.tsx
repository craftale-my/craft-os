// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import { DraftStatusBadge } from './DraftStatusBadge'

afterEach(cleanup)

describe('DraftStatusBadge', () => {
  it('shows the status alone, as before', () => {
    render(<DraftStatusBadge status="posted" />)
    expect(screen.getByText('Posted')).toBeTruthy()
    expect(screen.queryByText('Void')).toBeNull()
  })

  it('adds a Void badge beside Posted for a voided draft', () => {
    render(<DraftStatusBadge status="posted" voided />)
    expect(screen.getByText('Posted')).toBeTruthy()
    expect(screen.getByText('Void')).toBeTruthy()
  })
})
