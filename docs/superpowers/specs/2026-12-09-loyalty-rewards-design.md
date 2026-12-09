# Craft Rewards: redeeming points, welcome bonus, birthday treat, expiry — design

Date: 2026-12-09 · Status: direction approved by the owner in conversation (sketch
https://claude.ai/artifact/R9qBx8FgDxBm7wsg46Lrv6), awaiting review of this text
Builds on: Members (`2026-11-22-members-phone-points-design.md`: phone + WhatsApp code sign-in, earn
1 point per RM 1, ledger, POS attach) and POS discounts (`2026-10-30-pos-discounts-design.md`).

## 1. Goal

A member can spend points on three rewards at the counter, gets points for joining, and gets a free
dessert in their birthday month. Points lapse after 12 months without a visit. The programme stays
small enough that a guest understands it from one screen: one currency, three rewards.

**This version:** rewards and redeeming at the counter, the member's code that authorises it, welcome and
returning-member bonus, birthday treat, expiry, the guest screens that show all of it, owner settings,
receipt and Z report lines.

**Not in this version** (each its own later spec): tiers, missions, referral, stamp cards, vouchers,
marketing messages, a member page outside the QR page, redeeming inside the QR cart, scanning a QR code
at the till, points on Grab orders, points on online-store or machine orders, moving Feedme balances.

## 2. Owner decisions (2026-12-09)

- Points, not stamps. Programme name **Craft Rewards**; the unit stays **points**.
- Rewards are products, not cash off the bill. About 10% back as the guest sees it.
- Feedme balances are not moved. A returning Feedme member gets a larger joining bonus instead; the
  owner credits a large old balance by hand with `Adjust points`.
- Points lapse after 12 months without a visit.
- Tiers, missions and referral wait for three months of data.

Decided by me while writing this (small choices, open to change):

- Redeeming happens at the counter only. QR orders are paid at the counter anyway.
- The member's 6-digit code comes from their member sheet, or the cashier sends it to their WhatsApp. No
  QR scanning in this version.
- Points are taken when the cashier applies the reward, and returned if the reward comes off before
  payment. A refund after payment does not return them.
- The birthday is a day and a month, no year, entered once.

## 3. The rewards

Prices checked against the dev menu on 2026-12-09: drinks RM 9–25 (89 of 92 sizes are RM 18 or less,
milk coffee median RM 15), cake and tart slices RM 16–18, `Add Espresso` RM 3.

| Points | Reward (name on screen) | What it does | Seen as |
|---|---|---|---|
| 50 | `RM 3 off a drink` | Up to RM 3 off one drink | 6% |
| 150 | `Any drink` | One drink free, up to RM 18 | 10–12% |
| 300 | `Drink + cake` | One drink up to RM 18 and one cake or tart slice up to RM 18 | 10–12% |
| 0 | `Birthday dessert` | One cake or tart slice up to RM 18, in the birthday month, with any purchase | — |

All four are the same mechanism: a reward has one or two **slots**; a slot names the menu categories it
accepts and a cap in sen; applying it takes `min(cap, the line's price for one unit)` off one order line.
A drink above the cap can still be chosen; the guest pays the difference.

The owner edits names, points, caps and categories in the back office. The seed sets drinks = every
category with `kind = 'drink'`, cakes = `DESSERT` and `French Tart`. Each part is seeded on its own: the
birthday dessert whenever there is no birthday reward, the three points rewards only while there is no
points reward; a re-run restores a missing birthday row and a notice names anything skipped.

Cost: with 70% of points redeemed and ingredients at about 30% of menu price, rewards cost about 2% of
what members spend. The 30% is an assumption; the owner can read real figures on the Menu costing page
(the cost views refuse a caller without the costing capability, so they were not read for this spec).

## 4. Rules

- **One reward per bill**, plus the birthday dessert if it is due.
- **The bill must have a member** before a reward can be applied, and the member cannot be changed or
  removed while the bill holds a reward (`Remove the reward first.`).
- **Eligible line:** live (not voided), on an open bill at the cashier's outlet, in one of the slot's
  categories, not ordered from a discounted catalog (Staff Meal), and without an item discount. A line
  holds either a supervisor's item discount or a reward, never both. A bill discount may still be added.
- **Amount:** `min(cap, unit price after the catalog discount)` for one unit, even when the line's
  quantity is more than one. It is stored as an amount item discount, so service charge, SST, rounding,
  receipts and e-invoice lines follow the existing discount rules with no change to the bill math.
- **No supervisor PIN.** The member's code is the approval.
- **Points move when the cashier applies:** one `redeem` row of minus the cost. Removing the reward,
  voiding a rewarded line or voiding the bill before payment writes a `redeem_return` row for the same
  points and clears the discount on every line of that reward (a two-slot reward is all or nothing).
  After payment the reward is final: a refund returns money on what was paid, never points used.
- **Earning is unchanged:** points on the net amount paid, so a free drink earns nothing.
- **Merge, move, split:** a bill holding a reward cannot be merged into another bill or split, and its
  rewarded line cannot be moved; remove the reward first. Other bills can still be merged into it.
- **Welcome bonus:** 30 points the first time a member confirms a WhatsApp code (sign-in, or a redeem code
  sent by the cashier). A member already signed in when Rewards is switched on gets it the next time
  their member sheet reads the balance. A member staff added by number gets it at that moment, not before. If the number
  is on the returning list (`member_legacy_phones`, loaded by the owner from a Feedme member export) the
  bonus is 50. Once per member.
- **Birthday:** the member enters day and month once in their member sheet; only the owner can change it
  afterwards. The dessert is offered through the whole birthday month (Malaysia time), once per calendar
  year, on a bill that has at least one other live line with something to pay. A birthday entered during
  its own month starts the next year.
- **Expiry:** each night, while Rewards is on, a member whose newest credit (points earned, a bonus, a
  positive adjustment or a returned reward; the joining date if there is none) is more than 12 months old
  and who has points gets one `expire` row that brings the balance to zero.
- **Switch:** `Rewards` is off on a new project until the owner turns it on. Off hides the rewards list,
  the bill action and the bonuses; earning carries on.

## 5. What people see

All UI copy in English.

### Guest (QR page)

- **Cart:** a guest who is not signed in sees a dashed card above `Place order`: `Earn about 30 pts on this
  order` / `Plus 30 welcome pts. Sign in with your phone number.` / `Sign in or join`. The number is
  `floor(cart subtotal in RM × rate)`. Signed in, the card is one line: `You earn about 30 pts on this order.`
  Hidden when members are off for the QR page.
- **Member sheet, signed in:** `YOUR POINTS`, the balance in large digits, a progress bar to the next
  reward the member cannot yet afford with `22 pts to Any drink` (with every reward affordable:
  `You can use any reward.`), then `Use a reward`, then the last five entries as today.
- **Rewards list** (`Use a reward`): each reward with its points and one line of detail (`Up to RM 18`);
  `Ready` on those the balance covers, `22 more` on the others. Under `BIRTHDAY`: `Free dessert in March`
  with `With any purchase`, or a `Add your birthday` row that opens two selects (day, month) and
  `Save`, with `You can set this once.` Rewards are tappable only when ready.
- **Code screen** (`Show the cashier`): the reward's name, `150 pts will be used`, the six digits in
  large type, a countdown from 5:00, `One use only.`, `Cancel`. Under it: `Points are only taken when the
  cashier confirms.` At 0:00: `This code has expired.` and `Get a new code`. When the cashier has applied
  it the sheet returns to the balance on its next read.
- New ledger words in the sheet: `Welcome bonus +30`, `Any drink −150`, `Reward returned +150`,
  `Points expired −64`.
- Footer line: `Points stay as long as you earn once every 12 months.` (the owner's months, from
  `member_me.expiryMonths`; no line when expiry is 0 = never)

### Staff (POS)

- Bill action `Reward`, after `Member`. Off while offline, on a bill without a member (`Add the member
  first.`), and when rewards are switched off.
- The dialog shows `Member ••6789 · 128 points` and the rewards: ready ones tappable, the rest greyed with
  the points missing; the birthday dessert on top when due.
- Choose a reward → for each slot, the bill's eligible lines (`Iced Latte · RM 14.00`); with exactly one
  eligible line it is pre-selected; with none: `No drink on this bill yet.`
- Then `Enter the member's code`: six boxes, and `Send code to WhatsApp` for a member who has no code on
  their screen (`Sent to +60 12-345 6789.`, available again after 60 s). `Apply` → the dialog closes and
  the bill shows a grey row under the line: `Reward: Any drink  −RM 14.00`.
- A bill that holds a reward shows `Remove reward` in place of `Reward` (and `Birthday dessert` stays
  available if due and unused). Remove asks `Remove this reward? 150 points go back to the member.`
- Wrong code: `That code is not right.` After five wrong tries the code is dead: `Ask the member for a new
  code.` The member's right code typed for another of their rewards: `That code is for Any drink. Pick that
  reward.` (said only for the right code, and it counts no try; a wrong code typed against that pending code
  counts a try like any miss, five lock it); the dialog returns to the rewards and keeps the code.
- Receipt of a paid bill: the grey row under the line as with discounts, and after the totals `Points used
  150` above `Points earned`.
- Z report: a `Rewards` row (total and count) in the Discounts section, apart from item discounts.

### Owner (back office, Members page)

- `Rewards` section: the list with `Name`, `Points`, slot rows (`Categories`, `Up to RM`), `Active`.
  `Add reward` with one or two slots. The birthday reward is a fixed row that can be edited and switched
  off, not deleted.
- Settings gain: switch `Rewards`, `Welcome points` (default 30), `Returning member points` (50),
  `Points expire after (months)` (12; 0 = never). Starting expiry asks `Members who have not received
  points for more than 12 months lose their points at 4:00 am.`; switching Rewards on with expiry set adds
  ` Points expire after 12 months without new points.` The figure under the settings is `Codes sent today`
  (sign-in and WhatsApp reward codes). On a database without the rewards SQL the page is as before.
- `Returning members`: paste or upload a list of phone numbers (one per line); shows how many were
  accepted, how many refused by the phone rule, and how many of them have joined.
- The member panel shows the birthday with `Change` (owner only) and the new ledger kinds.

## 6. The member's code

- **From the member sheet:** `member_redeem_start(p_token, p_reward_id)` (anon, `security definer`): checks
  the switch, the reward and the balance, cancels the member's other pending codes, stores a 6-digit code
  hashed with a 5-minute expiry, returns the code and expiry. No points move.
- **From the till:** `pos_reward_send(p_bill_id, p_reward_id)` (the till's staff session) checks the
  outlet, the bill's member and the limits (3 per member per 15 minutes; it counts toward the daily cap on
  codes, and the cap counts both ways: sign-in codes and WhatsApp reward codes sent today stop each other) and creates a pending redemption with no code yet, returning its id. The till then calls the
  Edge Function `member-auth` with a new action `redeem_send` (`{redemption}`, from an allowed POS origin
  in a new secret `MEMBER_AUTH_POS_ORIGINS`). The redemption's id is the permission: the function sets a
  code on it through the service-only `member_redeem_code_set` (which accepts only a pending WhatsApp
  redemption without a code, created in the last 2 minutes), sends it with the existing `sendCode`
  adapter and voids it if the send fails. In `log` mode on dev the code goes to
  `member_redemptions.dev_code` under the same `dev_codes_allowed` rule as sign-in codes.
- A code is good for one reward, one use, five minutes, five wrong tries. Only the member's newest code
  counts. It is looked up by the bill's member and the code together, so six digits need not be unique
  across members.
- A code confirmed from WhatsApp counts as the member's first confirmation for the welcome bonus.
- Deleting a member (`member_delete`) still refuses while an open bill holds their reward (`Remove the reward
  first.`); otherwise it also clears the birthday, cancels pending codes and takes the number off the
  returning list.

## 7. Server

`supabase/migration-2026-12-09-loyalty-rewards.sql` + `-verify.sql`, additive only, dev first.

- **Tables** (RLS on, no policy for `anon` or `authenticated`, access through functions):
  - `member_rewards` (id, name, kind `'points' | 'birthday'`, points_cost ≥ 0, sort_order, is_active).
  - `member_reward_slots` (reward_id, slot_no 1–2, label, cap_sen > 0, category_ids uuid[]).
  - `member_redemptions` (id, member_id, reward_id, reward_name, points_cost — both copied when created,
    status `'pending' | 'applied' | 'returned' | 'cancelled' | 'expired'`, source `'sheet' | 'whatsapp'`,
    code_hash, code_expires_at, attempts, dev_code, bill_id, branch_id, applied_by, applied_at,
    returned_by, returned_at, birthday_year). Unique `(member_id, birthday_year)` where status =
    `'applied'` and birthday_year is not null.
  - `member_legacy_phones` (phone primary key, added_at).
- **Columns:** `order_items.reward_redemption_id uuid references member_redemptions`;
  `member_points.redemption_id`; `members.birthday_month`, `birthday_day`, `birthday_set_at`,
  `welcome_at`; `member_settings.rewards_enabled` (default false), `welcome_points`, `returning_points`,
  `expiry_months`.
- **Checks:** `member_points.kind` gains `'bonus'`, `'redeem'`, `'redeem_return'`, `'expire'`
  (the birthday dessert costs 0 points and writes no ledger row).
  `order_items_discount_check` is re-created to allow `discount_approved_by is null` when
  `reward_redemption_id` is set (kind `'amount'`, `discount_by` and `discount_at` still required).
- **Functions** (each `security definer` with its own `search_path`):
  - anon: `member_rewards_list(p_token)` → the rewards with `ready` / points missing and the birthday
    state; `member_redeem_start`; `member_redeem_cancel(p_token)`; `member_set_birthday(p_token, p_day,
    p_month)`. `member_me` gains `nextReward`, `expiryMonths` and the new ledger kinds.
  - till (staff session, own outlet, open bill): `pos_bill_rewards(p_bill_id)` → the dialog's data
    (rewards, eligible lines per slot); `pos_reward_apply(p_bill_id, p_reward_id, p_item_ids uuid[],
    p_code)` → `{ok} | {ok: false, error}`; `pos_reward_remove(p_bill_id, p_redemption_id)`;
    `pos_reward_send(p_bill_id, p_reward_id)`. Service role only: `member_redeem_code_set`,
    `member_redeem_code_void`.
  - back office (`access_settings`, writes owner only as today): `member_rewards_save`,
    `member_legacy_import(p_phones text[])`, `member_birthday_set` (owner), and the four new settings in
    `member_settings_get` / `member_settings_set`.
- **`pos_reward_apply` in one transaction:** locks the bill, then the member (the order checkout uses);
  checks the switch, the code, the balance, each line against its slot, and for the birthday reward the
  month, the year's use and the other paying line; writes the amount item discount and
  `reward_redemption_id` on each line; writes the `redeem` row and `members.points`; marks the redemption
  `applied`; sets `bills.updated_at` so other tablets hear of it.
- **Returns by trigger**, not by editing the void functions: `after update on order_items` when a line with
  `reward_redemption_id` becomes voided, and `after update of status on bills` when a bill becomes
  `voided`, call one helper that clears the reward from all its lines, writes `redeem_return` and marks
  the redemption `returned`. Idempotent on the redemption's status.
- **Guards by trigger, so no existing function is re-created:** `before update on order_items` refuses a
  change to the discount columns or to `bill_id` of a line that holds a reward (`This item has a reward.
  Remove the reward first.`); `before update of member_id on bills` refuses a bill that holds a reward
  (`Remove the reward first.`); `before update of status on bills` refuses `merged` for a bill that holds
  a reward (`Remove the reward before merging`); `before insert on bills` refuses a split part of a bill
  that holds a reward (`Remove the reward before splitting`). `pos_reward_apply` calls `pos_no_parts`, as
  the discount functions do: a bill with a part paid takes no reward.
- **Welcome bonus** by an `after insert on member_tokens` trigger (a token is written only by a confirmed
  sign-in) and inside `pos_reward_apply` for a WhatsApp code:
  when `welcome_at` is null and rewards are on, one `bonus` row (reason `welcome` or `returning`), then
  `welcome_at = now()`. In `pos_reward_apply` this happens before the balance is checked.
- **Expiry:** `member_expire_points()` run by pg_cron daily at 04:00 Malaysia time
  (`-cron.sql`, as the e-invoice job is scheduled). It also marks pending redemptions past their expiry.
- **Reports:** `pos_shift_report` and `pos_receipt_payload` (re-created from their live text, changing
  only the discount label and the totals split) split reward amounts from item discounts by
  `reward_redemption_id`. `pos_discount_log` is not written for rewards; `member_redemptions` is their log.
  The sales reports (Summary, Discounts tab) are not changed in this version: a reward's amount stays inside
  item discounts there and the Discounts tab does not list rewards. Only the Z report separates them.
- **Verify script:** apply takes points once and discounts the right amount (cap above and below the
  price, quantity 2); wrong, expired, used and older codes are refused; balance too low; ineligible line
  (category, Staff Meal, already discounted, voided); second reward on a bill refused; remove, void line
  and void bill each return the points once; two-slot reward returned as a whole; refund after payment
  returns nothing; birthday once a year, wrong month refused, needs a paying line, a birthday set in its
  own month waits a year; welcome once, returning amount for a listed number; expiry at the boundary and
  with `expiry_months = 0`; guards on member change, item discount and merge; every new function
  `security definer` with a `search_path`, anon and authenticated cannot touch the new tables; the bill
  vectors still pass unchanged; ends `rollback; select 'VERIFY OK'`.

## 8. Client

- QR: `src/qr/member/` gains `RewardsList.tsx`, `RedeemCode.tsx`, `BirthdayField.tsx`, and `rewards.ts`
  (next-reward and progress, pure functions with tests); `MemberSheet.tsx` shows them; `CartPage.tsx`
  shows the earn card (`earnEstimate` in `rewards.ts`).
- POS: `src/features/pos/order/RewardDialog.tsx` with `billReward.ts` and `useBillReward.ts`, after the
  pattern of `MemberDialog` / `billMember` / `useBillMember`; the grey row in the bill display reads
  `Reward: <name>` when the line has a reward; `receipt.ts` prints `Points used`.
- Back office: `src/features/pos/members/RewardsSection.tsx`, `ReturningMembers.tsx`; settings fields in
  `MembersPage.tsx`.
- Edge Function `member-auth`: action `redeem_send` in `handler.ts`, tested with the fake rpc.

## 9. Failure cases

| Case | What happens |
|---|---|
| Member has no WhatsApp | The code on their member sheet needs only a connection (café Wi-Fi), not WhatsApp. With no connection at all the reward waits for another visit. |
| Code expired while queueing | `Get a new code` on the sheet, or the cashier sends a new one. |
| Balance dropped between code and apply (another till) | `Not enough points.` Nothing changes. |
| Two tills apply the same code | The second gets `That code was already used.` |
| Line voided or bill voided before payment | Reward cleared from all its lines, points returned once. |
| Refund after payment | Money only, per the refund rules; used points stay used. The owner can `Adjust points`. |
| Reward applied, then the guest wants a different drink | `Remove reward`, then apply again with a new code. |
| Cashier tries to change the member on a bill with a reward | `Remove the reward first.` |
| Rewards switched off with rewards on open bills | Those bills keep them and can still remove them; nothing new can be applied. |
| A reward's cap or points edited while a code is pending | The redemption keeps the points copied when it was created; the cap is read at apply. |
| WhatsApp send fails | The code is voided; `Couldn't send the code. Ask the member to open their points on the table QR.` |
| Front end before SQL | Reward UI is hidden when `member_rewards_list` / `pos_bill_rewards` is missing or the switch is off. The Members page hides Rewards, Returning members and the birthday until its settings show the rewards switch. |
| Offline till | `Reward` is disabled, as `Member` and discounts are. |

## 10. Testing

Unit: `rewards.ts` (progress, next reward, earn estimate), the three guest components, `RewardDialog`
(line pre-selection, wrong code, send again), receipt lines, the handler's `redeem_send`. SQL verify as
in §7. Dev browser walk with dev codes: join and see +30; earn; code from the sheet; apply at the till;
receipt; remove and see the points back; void a rewarded line; birthday dessert; a listed returning
number gets 50; run the expiry function on a back-dated member.

## 11. Rollout and what waits for the owner

SQL (+ cron) → Edge Function and `MEMBER_AUTH_POS_ORIGINS` → back office → POS → QR, dev first. Prod
after the Members rollout it builds on, with `Rewards` off until the owner has checked the rewards list
and turned it on.

Waiting for the owner:

- The Meta WhatsApp setup (already open for sign-in); `Send code to WhatsApp` uses the same template.
- A member list exported from Feedme, for the returning bonus. Without it everyone gets 30.
- A look at the three rewards against real ingredient costs on the Menu costing page.
- Printing the card for Grab bags (`Join at the counter or any table on your next visit and get 30
  points`). No software.

## 12. Build order

1. SQL: tables, columns, checks, reward functions, return triggers, guards, verify. 2. Welcome bonus,
birthday, expiry and cron. 3. Edge Function `redeem_send`. 4. POS dialog, bill row, receipt, Z report.
5. QR sheet: rewards list, code screen, birthday, cart earn card. 6. Back office: rewards, settings,
returning members.
