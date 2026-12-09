// src/features/pos/order/billActions.ts
/** The bill actions overlay (spec §3) and what a tapped sent item offers: only what exists for this
 *  bill right now, Feedme order. */
import { SPLIT_ACTION_LABEL, SPLIT_OFFLINE, canSplit } from './splitSelection'
import { ADD_MEMBER_FIRST, REWARD_OFFLINE } from './billReward'

export type BillAction = 'send' | 'mark_served' | 'move' | 'split' | 'discount_bill' | 'edit_bill_discount' | 'remove_bill_discount'
  | 'void_bill' | 'close_empty' | 'pax' | 'pause_qr' | 'resume_qr' | 'clear_qr_cart' | 'member' | 'reward' | 'remove_reward' | 'open_qr'

export const BILL_ACTION_LABEL: Record<BillAction, string> = {
  send: 'Send', mark_served: 'Mark all served', move: 'Move', split: SPLIT_ACTION_LABEL, discount_bill: 'Discount bill', edit_bill_discount: 'Edit discount',
  remove_bill_discount: 'Remove discount', void_bill: 'Void bill', close_empty: 'Close empty bill', pax: 'Pax',
  pause_qr: 'Pause QR', resume_qr: 'Resume QR', clear_qr_cart: 'Clear QR cart', member: 'Member',
  reward: 'Reward', remove_reward: 'Remove reward', open_qr: 'Open for QR',
}

/** Send with drafts; Move with a bill; once its items are loaded: Split / Move items once loaded with
 *  two live units or more (split spec §3.1), Discount bill when it has live items
 *  (Edit and Remove discount when it has one), then Void bill when it has live items, Close empty
 *  bill when it has none; on a table: Pax, Pause or Resume QR, Clear QR cart, and Open for QR while it has no bill
 *  and the branch makes QR wait for an open bill (today's BillPanel). Member on any open bill, dine-in or takeaway,
 *  right after Clear QR cart (members spec §3 "Staff (POS)"). Then Reward while rewards are on, or Remove reward in its
 *  place once the bill holds one, even with rewards switched off (loyalty spec §5 "Staff (POS)", §9); Reward stays after
 *  it while the birthday dessert can still join the bill. */
export function billActions(p: {
  isTable: boolean; hasBill: boolean; loaded: boolean; liveSentCount: number; draftCount: number
  qrPaused: boolean; qrRequiresOpenBill: boolean; billDiscount: boolean
  unservedCount?: number   // W7: live sent lines not served yet — Mark all served right after Send
  rewardsOn?: boolean      // loyalty: the Rewards switch (pos_bill_rewards' enabled)
  hasMember?: boolean      // ...the bill has a member (Reward is shown off without one: billActionNotes)
  hasReward?: boolean      // ...the bill holds an applied reward
  moreReward?: boolean     // ...and another one can still join it (the birthday dessert, due and not on the bill)
}): BillAction[] {
  const out: BillAction[] = []
  if (p.draftCount > 0) out.push('send')
  if (p.hasBill && p.loaded && (p.unservedCount ?? 0) > 0) out.push('mark_served')
  if (p.hasBill) out.push('move')
  if (p.hasBill && p.loaded) {
    if (canSplit(p.liveSentCount)) out.push('split')
    if (p.billDiscount) out.push('edit_bill_discount', 'remove_bill_discount')
    else if (p.liveSentCount > 0) out.push('discount_bill')
    out.push(p.liveSentCount > 0 ? 'void_bill' : 'close_empty')
  }
  if (p.isTable) {
    out.push('pax', p.qrPaused ? 'resume_qr' : 'pause_qr', 'clear_qr_cart')
  }
  if (p.hasBill) out.push('member')
  if (p.hasBill && p.hasReward) {
    out.push('remove_reward')
    if (p.rewardsOn && p.moreReward) out.push('reward')
  } else if (p.hasBill && p.rewardsOn) out.push('reward')
  if (p.isTable && !p.hasBill && p.qrRequiresOpenBill) out.push('open_qr')
  return out
}

/** The words after Clear QR cart, from the number of lines pos_clear_qr_cart removed. */
export function clearedNotice(n: number): string {
  if (n <= 0) return 'The QR cart was already empty'
  return `QR cart cleared: ${n} ${n === 1 ? 'item' : 'items'} removed`
}

/** pos_no_parts' words (split spec §3.5): what the server answers while a bill has a part paid. */
export const PART_PAID_FIRST = 'This bill has a part payment. Pay the rest first.'

/** The bill actions shown off, each with why: offline, Split / Move items, Member and Reward need a connection; a
 *  bill with a part paid (split spec §3.5) refuses a split, setting or editing its discount, voiding it and a
 *  reward, so those are off with the server's words; Reward is off on a bill without a member
 *  (pos_reward_apply's words). Move, Remove discount and Remove reward stay (the server allows them). */
export function billActionNotes(p: { online: boolean; partPaid: boolean; hasMember?: boolean }): Partial<Record<BillAction, string>> {
  const reward: Partial<Record<BillAction, string>> = !p.online ? { reward: REWARD_OFFLINE, remove_reward: REWARD_OFFLINE }
    : p.partPaid ? { reward: PART_PAID_FIRST }
    : p.hasMember === false ? { reward: ADD_MEMBER_FIRST } : {}
  if (p.partPaid) return { split: PART_PAID_FIRST, discount_bill: PART_PAID_FIRST, edit_bill_discount: PART_PAID_FIRST, void_bill: PART_PAID_FIRST, ...(p.online ? {} : { member: MEMBER_OFFLINE }), ...reward }
  return p.online ? reward : { split: SPLIT_OFFLINE, member: MEMBER_OFFLINE, ...reward }
}

/** Member is read and written on the server: off while the till is offline. */
export const MEMBER_OFFLINE = 'Member needs a connection'

export type ItemAction = 'serve' | 'unserve' | 'discount_item' | 'edit_item_discount' | 'remove_item_discount' | 'void_item'

export const ITEM_ACTION_LABEL: Record<ItemAction, string> = {
  serve: 'Serve', unserve: 'Not served',
  discount_item: 'Discount item', edit_item_discount: 'Edit discount', remove_item_discount: 'Remove discount', void_item: 'Void item',
}

/** A tapped sent item (W7: the Feedme long-press menu): Serve, or Not served once served; then Discount item
 *  (Edit and Remove discount when it has one), then Void item. A line holding a reward offers only Serve and
 *  Void item: its discount changes only through Remove reward (loyalty spec §4). */
export function itemActions(p: { discounted: boolean; served: boolean; rewarded?: boolean }): ItemAction[] {
  if (p.rewarded) return [p.served ? 'unserve' : 'serve', 'void_item']
  const rest: ItemAction[] = p.discounted ? ['edit_item_discount', 'remove_item_discount', 'void_item'] : ['discount_item', 'void_item']
  return [p.served ? 'unserve' : 'serve', ...rest]
}

/** A tapped item of a bill with a part paid: discounting it (set or edit) and voiding it are off with the
 *  server's words; Remove discount stays. */
export function itemActionNotes(p: { partPaid: boolean }): Partial<Record<ItemAction, string>> {
  return p.partPaid ? { discount_item: PART_PAID_FIRST, edit_item_discount: PART_PAID_FIRST, void_item: PART_PAID_FIRST } : {}
}
