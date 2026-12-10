import { describe, expect, it } from 'vitest'
import { groupKeyOf, groupLabel, matchesSearch, NO_GROUP } from './itemGroups'
import { ITEM_GROUPS, ITEM_GROUP_LABELS } from '../../shared/types'

describe('item groups', () => {
  it('puts an item with no group under Other', () => {
    expect(groupKeyOf({ order_group: null })).toBe(NO_GROUP)
    expect(groupKeyOf({ order_group: 'meat' })).toBe('meat')
    expect(groupLabel(NO_GROUP)).toBe('Other')
  })
  it('has a label for every group', () => {
    for (const g of ITEM_GROUPS) expect(ITEM_GROUP_LABELS[g]).toBeTruthy()
    expect(new Set(ITEM_GROUPS).size).toBe(ITEM_GROUPS.length)
  })
})

describe('matchesSearch', () => {
  it('finds every typed word anywhere in the name, any case', () => {
    expect(matchesSearch('Chicken Boneless Leg', 'chick leg')).toBe(true)
    expect(matchesSearch('Chicken Boneless Leg', 'LEG chicken')).toBe(true)
    expect(matchesSearch('Chicken Wing', 'chick leg')).toBe(false)
  })
  it('matches everything when nothing is typed', () => {
    expect(matchesSearch('Salt', '')).toBe(true)
    expect(matchesSearch('Salt', '   ')).toBe(true)
  })
})
