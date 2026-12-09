import { describe, expect, it } from 'vitest'
import { BILL_ACTION_LABEL, ITEM_ACTION_LABEL, MEMBER_OFFLINE, PART_PAID_FIRST, billActionNotes, billActions, clearedNotice, itemActionNotes, itemActions } from './billActions'
import { SPLIT_ACTION_LABEL, SPLIT_OFFLINE } from './splitSelection'
import { ADD_MEMBER_FIRST, REWARD_OFFLINE } from './billReward'

const table = { isTable: true, hasBill: true, loaded: true, liveSentCount: 2, draftCount: 0, qrPaused: false, qrRequiresOpenBill: false, billDiscount: false }

describe('billActions', () => {
  it('a table bill with items: Move, Split / Move items, Discount bill, Void bill, Pax, Pause QR', () => {
    expect(billActions(table)).toEqual(['move', 'split', 'discount_bill', 'void_bill', 'pax', 'pause_qr', 'clear_qr_cart', 'member'])
  })
  it('one live unit: nothing to split', () => {
    expect(billActions({ ...table, liveSentCount: 1 })).toEqual(['move', 'discount_bill', 'void_bill', 'pax', 'pause_qr', 'clear_qr_cart', 'member'])
  })
  it('drafts add Send first; a bill with nothing live offers Close empty bill instead of Void bill', () => {
    expect(billActions({ ...table, draftCount: 2, liveSentCount: 0 })).toEqual(['send', 'move', 'close_empty', 'pax', 'pause_qr', 'clear_qr_cart', 'member'])
  })
  it('neither split, void nor close before the items are loaded', () => {
    expect(billActions({ ...table, loaded: false })).toEqual(['move', 'pax', 'pause_qr', 'clear_qr_cart', 'member'])
  })
  it('an empty table: Pax and the QR switches; Open for QR only when QR waits for an open bill', () => {
    const empty = { ...table, hasBill: false, liveSentCount: 0, qrPaused: true }
    expect(billActions(empty)).toEqual(['pax', 'resume_qr', 'clear_qr_cart'])
    expect(billActions({ ...empty, qrRequiresOpenBill: true })).toEqual(['pax', 'resume_qr', 'clear_qr_cart', 'open_qr'])
  })
  it('a takeaway bill: Move, Split / Move items, Discount bill and Void bill', () => {
    expect(billActions({ ...table, isTable: false })).toEqual(['move', 'split', 'discount_bill', 'void_bill', 'member'])
    expect(billActions({ ...table, isTable: false, hasBill: false, draftCount: 1 })).toEqual(['send'])
  })
  it('a bill with a discount offers Edit and Remove instead; Remove stays even when nothing is live', () => {
    expect(billActions({ ...table, billDiscount: true })).toEqual(['move', 'split', 'edit_bill_discount', 'remove_bill_discount', 'void_bill', 'pax', 'pause_qr', 'clear_qr_cart', 'member'])
    expect(billActions({ ...table, billDiscount: true, liveSentCount: 0 })).toEqual(['move', 'edit_bill_discount', 'remove_bill_discount', 'close_empty', 'pax', 'pause_qr', 'clear_qr_cart', 'member'])
  })
  it('Clear QR cart sits right after Pause / Resume QR on every table, and never on a takeaway bill', () => {
    for (const qrPaused of [false, true]) {
      const a = billActions({ ...table, qrPaused })
      expect(a.indexOf('clear_qr_cart')).toBe(a.indexOf(qrPaused ? 'resume_qr' : 'pause_qr') + 1)
    }
    expect(billActions({ ...table, isTable: false })).not.toContain('clear_qr_cart')
    expect(BILL_ACTION_LABEL.clear_qr_cart).toBe('Clear QR cart')
  })
  it('Member on every open bill, dine-in or takeaway, right after Clear QR cart; never without a bill', () => {
    const a = billActions(table)
    expect(a.indexOf('member')).toBe(a.indexOf('clear_qr_cart') + 1)
    expect(billActions({ ...table, loaded: false })).toContain('member')
    const ta = billActions({ ...table, isTable: false })
    expect(ta[ta.length - 1]).toBe('member')
    expect(billActions({ ...table, hasBill: false, liveSentCount: 0 })).not.toContain('member')
    expect(billActions({ ...table, isTable: false, hasBill: false, draftCount: 1 })).not.toContain('member')
    expect(BILL_ACTION_LABEL.member).toBe('Member')
  })
  it('the split action reads Split / Move items', () => {
    expect(BILL_ACTION_LABEL.split).toBe('Split / Move items')
    expect(BILL_ACTION_LABEL.split).toBe(SPLIT_ACTION_LABEL)
  })
})

describe('billActionNotes', () => {
  it('nothing is off online on a bill with no part paid', () => {
    expect(billActionNotes({ online: true, partPaid: false })).toEqual({})
  })
  it('offline: Split / Move items needs a connection', () => {
    expect(billActionNotes({ online: false, partPaid: false })).toEqual({ split: SPLIT_OFFLINE, member: MEMBER_OFFLINE, reward: REWARD_OFFLINE, remove_reward: REWARD_OFFLINE })
    expect(billActionNotes({ online: false, partPaid: true }).member).toBe(MEMBER_OFFLINE)
    expect(billActionNotes({ online: true, partPaid: true }).member).toBeUndefined()
  })
  it('a part paid: split, discount (set or edit) and void bill are off with the server\'s words; Remove discount and Move stay', () => {
    expect(PART_PAID_FIRST).toBe('This bill has a part payment. Pay the rest first.')
    const notes = billActionNotes({ online: true, partPaid: true })
    expect(notes).toEqual({ split: PART_PAID_FIRST, discount_bill: PART_PAID_FIRST, edit_bill_discount: PART_PAID_FIRST, void_bill: PART_PAID_FIRST, reward: PART_PAID_FIRST })
    expect(notes.remove_bill_discount).toBeUndefined()
    expect(notes.move).toBeUndefined()
  })
  it('a part paid and offline: the part note wins for split', () => {
    expect(billActionNotes({ online: false, partPaid: true }).split).toBe(PART_PAID_FIRST)
  })
})

describe('itemActions', () => {
  it('Serve first (Not served once served), then Discount item and Void item; a discounted item offers Edit and Remove', () => {
    expect(itemActions({ discounted: false, served: false })).toEqual(['serve', 'discount_item', 'void_item'])
    expect(itemActions({ discounted: true, served: false })).toEqual(['serve', 'edit_item_discount', 'remove_item_discount', 'void_item'])
    expect(itemActions({ discounted: false, served: true })).toEqual(['unserve', 'discount_item', 'void_item'])
    expect([ITEM_ACTION_LABEL.serve, ITEM_ACTION_LABEL.unserve]).toEqual(['Serve', 'Not served'])
  })
  it('a part paid does not stop Serve', () => {
    const notes = itemActionNotes({ partPaid: true })
    expect(notes.serve).toBeUndefined()
    expect(notes.unserve).toBeUndefined()
  })
})

describe('itemActionNotes', () => {
  it('no part paid: nothing is off', () => {
    expect(itemActionNotes({ partPaid: false })).toEqual({})
  })
  it('a part paid: discount (set or edit) and void item are off with the server\'s words; Remove discount stays', () => {
    expect(itemActionNotes({ partPaid: true })).toEqual({ discount_item: PART_PAID_FIRST, edit_item_discount: PART_PAID_FIRST, void_item: PART_PAID_FIRST })
  })
})

describe('clearedNotice', () => {
  it('says how many items were removed, or that the cart was already empty', () => {
    expect(clearedNotice(0)).toBe('The QR cart was already empty')
    expect(clearedNotice(1)).toBe('QR cart cleared: 1 item removed')
    expect(clearedNotice(5)).toBe('QR cart cleared: 5 items removed')
  })
})

describe('Mark all served (W7 spec §6)', () => {
  it('on a loaded bill with a live unserved line, right after Send; never without one', () => {
    expect(billActions({ ...table, unservedCount: 2 })).toEqual(['mark_served', 'move', 'split', 'discount_bill', 'void_bill', 'pax', 'pause_qr', 'clear_qr_cart', 'member'])
    expect(billActions({ ...table, draftCount: 1, unservedCount: 1 }).slice(0, 2)).toEqual(['send', 'mark_served'])
    expect(billActions({ ...table, unservedCount: 0 })).not.toContain('mark_served')
    expect(billActions({ ...table, loaded: false, unservedCount: 2 })).not.toContain('mark_served')
    expect(billActions({ ...table, hasBill: false, liveSentCount: 0, unservedCount: 2 })).not.toContain('mark_served')
    expect(BILL_ACTION_LABEL.mark_served).toBe('Mark all served')
  })
})

describe('Reward (loyalty spec §5 "Staff (POS)")', () => {
  const on = { ...table, rewardsOn: true, hasMember: true, hasReward: false }
  it('Reward right after Member on an open bill while rewards are on; Remove reward in its place once the bill holds one', () => {
    const a = billActions(on)
    expect(a.indexOf('reward')).toBe(a.indexOf('member') + 1)
    expect(billActions({ ...on, hasReward: true })).toEqual([...billActions(table), 'remove_reward'])
    expect(billActions({ ...on, hasReward: true })).not.toContain('reward')
    expect(billActions({ ...on, isTable: false }).slice(-2)).toEqual(['member', 'reward'])
    expect([BILL_ACTION_LABEL.reward, BILL_ACTION_LABEL.remove_reward]).toEqual(['Reward', 'Remove reward'])
  })
  it('a bill holding a points reward keeps Reward after Remove reward while the birthday dessert can still join', () => {
    expect(billActions({ ...on, hasReward: true, moreReward: true }).slice(-2)).toEqual(['remove_reward', 'reward'])
    expect(billActions({ ...on, hasReward: true, moreReward: true, rewardsOn: false })).not.toContain('reward')
  })
  it('no Reward while rewards are off, or without a bill; a held reward can still be removed with rewards off', () => {
    expect(billActions({ ...on, rewardsOn: false })).not.toContain('reward')
    expect(billActions({ ...on, rewardsOn: false, hasReward: true })).toContain('remove_reward')
    expect(billActions({ ...on, hasBill: false, liveSentCount: 0 })).not.toContain('reward')
    expect(billActions(table)).not.toContain('reward')
  })
  it('Reward is shown off: offline, with a part paid, or on a bill without a member', () => {
    expect(billActionNotes({ online: false, partPaid: false }).reward).toBe(REWARD_OFFLINE)
    expect(billActionNotes({ online: true, partPaid: true, hasMember: true }).reward).toBe(PART_PAID_FIRST)
    expect(billActionNotes({ online: true, partPaid: false, hasMember: false }).reward).toBe(ADD_MEMBER_FIRST)
    expect(billActionNotes({ online: true, partPaid: false, hasMember: true }).reward).toBeUndefined()
    expect(billActionNotes({ online: true, partPaid: false, hasMember: true }).remove_reward).toBeUndefined()
  })
  it('a rewarded item offers only Serve (or Not served) and Void item', () => {
    expect(itemActions({ discounted: true, served: false, rewarded: true })).toEqual(['serve', 'void_item'])
    expect(itemActions({ discounted: true, served: true, rewarded: true })).toEqual(['unserve', 'void_item'])
    expect(itemActions({ discounted: true, served: false, rewarded: false })).toEqual(['serve', 'edit_item_discount', 'remove_item_discount', 'void_item'])
  })
})
