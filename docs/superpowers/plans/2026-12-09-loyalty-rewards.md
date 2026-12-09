# Craft Rewards Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Members spend points on three rewards at the counter, get a joining bonus and a birthday dessert, and points lapse after 12 months without a visit.

**Architecture:** A reward is stored as an ordinary amount item discount on one order line plus `order_items.reward_redemption_id`, so the bill math, service charge, SST, rounding and e-invoice lines are untouched. Points move through the existing ledger (`member_points`) in the same transaction. Guards and returns are triggers, so the large checkout, void, merge and split functions are not re-created; only `pos_receipt_payload` and `pos_shift_report` are, for their labels.

**Tech Stack:** Postgres (Supabase, `security definer` plpgsql, pg_cron), Deno Edge Function `member-auth`, React 18 + TypeScript + Tailwind, Vitest + Testing Library.

Spec: `docs/superpowers/specs/2026-12-09-loyalty-rewards-design.md`. Read it before any task.

## Global Constraints

- Dev database only: project `egznnbjmicebbhwasloy`. Prod is not touched by this plan.
- Migrations are additive and safe to re-run (`if not exists`, `create or replace`, `drop trigger if exists`).
- Every new function: `language plpgsql security definer set search_path = public, pg_temp`, then `revoke all ... from public, anon` and one explicit `grant`. New tables: RLS on, `revoke all on <t> from public, anon, authenticated`, no policy.
- Every `UPDATE` / `DELETE` has a `WHERE` (pg-safeupdate). Never `auth.uid()` in POS functions: use `pos_ctx()` (`branch_id`, `staff_id`, `device_id`) as `pos_bill_set_member` does.
- Money is integer sen. Points are integers. The member row is locked after the bill row, the order checkout uses.
- All UI copy is English and is exactly the strings in the spec §5 and §9. Chinese only in conversation with the owner.
- Every task ends green on `npx tsc -b`, `npm test`, `npm run build`, `npm run build:pos`.
- Run dev SQL through the Management API (never paste for the owner):

```bash
devsql() { jq -n --rawfile q "$1" '{query:$q}' | curl -s -X POST \
  "https://api.supabase.com/v1/projects/egznnbjmicebbhwasloy/database/query" \
  -H "Authorization: Bearer $(cat ~/.supabase-access-token)" -H "Content-Type: application/json" -d @-; echo; }
```

- Commit messages end with `Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>`.
- Work on branch `feature/loyalty-rewards`, cut from `origin/main` after `docs/loyalty-rewards-spec` is merged into it.

## File Structure

| File | Responsibility |
|---|---|
| `supabase/migration-2026-12-09-loyalty-rewards.sql` | Tables, columns, checks, reward RPCs, return and guard triggers (Task 1); bonus, birthday, expiry, back-office RPCs (Task 2) |
| `supabase/migration-2026-12-09-loyalty-rewards-verify.sql` | One transaction of checks ending `rollback; select 'VERIFY OK'` |
| `supabase/migration-2026-12-09-loyalty-rewards-print.sql` | `pos_receipt_payload`, `pos_shift_report`, `print_jobs_member_line` (Task 3) |
| `supabase/migration-2026-12-09-loyalty-rewards-cron.sql` | pg_cron job `member-expire-daily` |
| `supabase/functions/member-auth/redeem.ts` (+ test) | The `redeem_send` action |
| `src/features/pos/order/billReward.ts` (+ test) | Till RPC client and pure helpers for the dialog |
| `src/features/pos/order/RewardDialog.tsx` (+ test) | Bill action `Reward` |
| `src/qr/member/rewards.ts` (+ test) | Pure: progress, next reward, earn estimate, ledger words |
| `src/qr/member/RewardsList.tsx`, `RedeemCode.tsx`, `BirthdayField.tsx` (+ tests) | Guest screens inside `MemberSheet` |
| `src/features/pos/members/RewardsSection.tsx`, `ReturningMembers.tsx` (+ tests) | Back office |

---

### Task 1: SQL — rewards, redeeming, returns, guards

**Files:**
- Create: `supabase/migration-2026-12-09-loyalty-rewards.sql`
- Create: `supabase/migration-2026-12-09-loyalty-rewards-verify.sql`

**Interfaces:**
- Consumes: `members`, `member_points`, `member_settings`, `member_by_token(text) returns members`, `member_phone_mask(text)`, `pos_ctx()`, `pos_no_parts(uuid)`, `bills.member_id`, `order_items.discount_*`, `order_items.catalog_discount_bp`, `menu_products.category_id`, `menu_categories.kind`.
- Produces (JSON keys are camelCase, exactly as written):
  - `member_rewards_list(p_token text) returns jsonb` (anon) → `null` for a dead token, else `{enabled, points, rewards: [{id, name, kind, pointsCost, ready, missing, slots: [{slotNo, label, capSen}]}], birthday: {set, day, month, due, used}, next: {name, missing} | null}`. Birthday reward is inside `rewards` with `kind: 'birthday'` only when `due and not used`.
  - `member_redeem_start(p_token text, p_reward_id uuid) returns jsonb` (anon) → `{ok: true, code, expiresAt, rewardName, pointsCost}` or `{ok: false, reason}` with reason `off | not_enough | unknown_reward | not_due`; `null` for a dead token.
  - `member_redeem_cancel(p_token text) returns void` (anon).
  - `pos_bill_rewards(p_bill_id uuid) returns jsonb` (authenticated) → `{enabled, member: {memberId, phone, points} | null, applied: [{redemptionId, rewardId, rewardName, kind, pointsCost, amountSen}], rewards: [{id, name, kind, pointsCost, ready, missing, slots: [{slotNo, label, capSen, lines: [{itemId, name, unitPriceSen, offSen}]}]}]}`.
  - `pos_reward_send(p_bill_id uuid, p_reward_id uuid) returns jsonb` (authenticated) → `{ok: true, redemptionId}` or `{ok: false, error}`.
  - `pos_reward_apply(p_bill_id uuid, p_reward_id uuid, p_item_ids uuid[], p_code text) returns jsonb` (authenticated) → `{ok: true, points}` or `{ok: false, error}`. `p_item_ids[n]` is the line for slot `n`.
  - `pos_reward_remove(p_bill_id uuid, p_redemption_id uuid) returns jsonb` (authenticated) → `{ok: true, points}`.
  - `member_redeem_code_set(p_redemption_id uuid, p_code text, p_keep_dev boolean) returns jsonb` (service_role) → `{status: 'ok' | 'gone' | 'cap', phone}`; `member_redeem_code_void(p_redemption_id uuid) returns void` (service_role).
  - Internal: `member_code_hash(p_member_id uuid, p_code text) returns text`, `member_points_add_r(p_member_id uuid, p_kind text, p_points integer, p_bill_id uuid, p_reason text, p_staff_id uuid, p_redemption_id uuid) returns integer`, `member_reward_return(p_redemption_id uuid, p_staff_id uuid) returns void`, `member_welcome(p_member_id uuid) returns void` (a no-op stub in this task; Task 2 fills it).

- [ ] **Step 1: Write the verify script first (it must fail)**

Follow the shape of `supabase/migration-2026-11-23-members-verify.sql`: `begin;`, fixtures built in a `do $$` block under a fake till session (copy its session helper block verbatim from that file), one `do $$` block per section that raises on a wrong result and records the section name in a temp table, a final block that raises unless every section ran, then `rollback; select 'VERIFY OK' as result;`.

Sections for this task, each an assertion the block raises on:

```text
R1  apply: a 150-point reward on a RM 14.00 drink → order_items.discount_kind='amount', discount_value=1400,
    reward_redemption_id set, discount_approved_by null; member balance 200 → 50; one 'redeem' row of -150;
    redemption status 'applied'; pos_compute_bill total for the bill dropped by the line's share
R2  cap below the price: cap 1800 on a RM 25.00 drink → discount_value=1800
R3  quantity 2 at RM 14.00 → discount_value=1400 (one unit)
R4  refused, nothing written: wrong code ('That code is not right.'); expired code; a used code ('That
    code was already used.'); an older code after a newer one; five wrong tries then the right code
    ('Ask the member for a new code.'); balance too low ('Not enough points.')
R5  refused lines: wrong category; catalog_discount_bp > 0; a line with an item discount; a voided line;
    a line of another bill — each 'That item cannot take this reward.'
R6  second points reward on the same bill → 'This bill already has a reward.'
R7  pos_reward_remove → discount columns null, reward_redemption_id null, one 'redeem_return' +150,
    status 'returned'; a second call → {ok:true}, no second row
R8  void the rewarded line (update voided_at) → returned once; void the bill (status 'voided') → returned once
R9  two-slot reward: void one of its two lines → both lines cleared, one return row
R10 refund after payment (insert into refunds as the members verify does) → no 'redeem_return' row
R11 guards: update of discount_kind on a rewarded line; update of bill_id on it; update of bills.member_id;
    status → 'merged'; insert of a bill with split_from = the bill — each raises its spec sentence
R12 pos_no_parts: a bill with a part paid → pos_reward_apply raises pos_no_parts' own words
R13 pos_reward_send: bill without member → {ok:false,'Add the member first.'}; fourth send in 15 minutes
    → {ok:false,'Too many codes. Try again in a few minutes.'}; member_redeem_code_set on it → 'ok' once,
    'gone' the second time and for a redemption older than 2 minutes
R14 rewards_enabled = false → member_rewards_list.enabled false, member_redeem_start reason 'off',
    pos_reward_apply 'Rewards are switched off.'; pos_reward_remove still works
R15 roles: as anon, select on each new table fails; anon can call only the three guest functions;
    authenticated cannot call member_redeem_code_set, member_points_add_r, member_reward_return
R16 every function created by this migration is security definer and has search_path set
    (query pg_proc by a name list, as the members verify does)
R17 the existing bill vectors: run the vector block of migration-2026-10-30-pos-discounts-verify.sql
    unchanged (copy it) → all pass
```

- [ ] **Step 2: Run it on dev and see it fail**

Run: `devsql supabase/migration-2026-12-09-loyalty-rewards-verify.sql`
Expected: an error naming `member_rewards` (relation does not exist).

- [ ] **Step 3: Write the migration — schema**

```sql
-- Craft Rewards (docs/superpowers/specs/2026-12-09-loyalty-rewards-design.md).
-- Run on craft-os-dev after migration-2026-11-23-members-pos.sql. Safe to re-run.
do $$ begin
  if to_regclass('public.member_points') is null then
    raise exception 'STOP: run migration-2026-11-23-members.sql first';
  end if;
end $$;

create table if not exists member_rewards (
  id          uuid primary key default gen_random_uuid(),
  name        text not null check (length(btrim(name)) between 1 and 40),
  kind        text not null default 'points' check (kind in ('points', 'birthday')),
  points_cost integer not null check (points_cost >= 0),
  sort_order  integer not null default 0,
  is_active   boolean not null default true,
  created_at  timestamptz not null default now(),
  constraint member_rewards_cost check ((kind = 'birthday' and points_cost = 0) or (kind = 'points' and points_cost > 0))
);
create unique index if not exists member_rewards_one_birthday on member_rewards(kind) where kind = 'birthday';

create table if not exists member_reward_slots (
  reward_id    uuid not null references member_rewards(id) on delete cascade,
  slot_no      integer not null check (slot_no in (1, 2)),
  label        text not null check (length(btrim(label)) between 1 and 30),
  cap_sen      integer not null check (cap_sen > 0),
  category_ids uuid[] not null check (cardinality(category_ids) > 0),
  primary key (reward_id, slot_no)
);

create table if not exists member_redemptions (
  id              uuid primary key default gen_random_uuid(),
  member_id       uuid not null references members(id),
  reward_id       uuid not null references member_rewards(id),
  reward_name     text not null,
  points_cost     integer not null check (points_cost >= 0),
  status          text not null default 'pending'
                  check (status in ('pending', 'applied', 'returned', 'cancelled', 'expired')),
  source          text not null check (source in ('sheet', 'whatsapp')),
  code_hash       text check (code_hash ~ '^[0-9a-f]{64}$'),
  code_expires_at timestamptz,
  attempts        integer not null default 0,
  dev_code        text,
  bill_id         uuid references bills(id),
  branch_id       uuid,
  applied_by      uuid,
  applied_at      timestamptz,
  returned_by     uuid,
  returned_at     timestamptz,
  birthday_year   integer,
  created_at      timestamptz not null default now()
);
create index if not exists member_redemptions_member on member_redemptions(member_id, created_at desc);
create index if not exists member_redemptions_bill on member_redemptions(bill_id) where bill_id is not null;
create unique index if not exists member_redemptions_birthday_once
  on member_redemptions(member_id, birthday_year) where status = 'applied' and birthday_year is not null;

create table if not exists member_legacy_phones (
  phone    text primary key check (phone ~ '^\+601(1[0-9]{8}|[02-9][0-9]{7})$'),
  added_at timestamptz not null default now()
);

do $$ declare t text; begin
  foreach t in array array['member_rewards','member_reward_slots','member_redemptions','member_legacy_phones'] loop
    execute format('alter table %I enable row level security', t);
    execute format('revoke all on %I from public, anon, authenticated', t);
  end loop;
end $$;

alter table order_items   add column if not exists reward_redemption_id uuid references member_redemptions(id);
alter table member_points add column if not exists redemption_id uuid references member_redemptions(id);
alter table members add column if not exists birthday_month  integer check (birthday_month between 1 and 12);
alter table members add column if not exists birthday_day    integer check (birthday_day between 1 and 31);
alter table members add column if not exists birthday_set_at timestamptz;
alter table members add column if not exists welcome_at      timestamptz;
alter table member_settings add column if not exists rewards_enabled  boolean not null default false;
alter table member_settings add column if not exists welcome_points   integer not null default 30  check (welcome_points between 0 and 10000);
alter table member_settings add column if not exists returning_points integer not null default 50  check (returning_points between 0 and 10000);
alter table member_settings add column if not exists expiry_months    integer not null default 12  check (expiry_months between 0 and 120);

-- the ledger's kinds and shapes. The kind check was written inline in the members migration: confirm its
-- name on dev first (select conname from pg_constraint where conrelid = 'member_points'::regclass and
-- contype = 'c') and drop that name here.
alter table member_points drop constraint if exists member_points_kind_check;
alter table member_points add constraint member_points_kind_check
  check (kind in ('earn', 'refund', 'adjust', 'bonus', 'redeem', 'redeem_return', 'expire'));
alter table member_points drop constraint if exists member_points_shape;
alter table member_points add constraint member_points_shape check (
  (kind = 'earn'   and bill_id is not null and points > 0 and rate is not null) or
  (kind = 'refund' and bill_id is not null and refund_id is not null and points < 0) or
  (kind = 'adjust' and bill_id is null and reason is not null and staff_id is not null) or
  (kind = 'bonus'  and points > 0 and reason in ('welcome', 'returning')) or
  (kind = 'redeem' and points < 0 and redemption_id is not null) or
  (kind = 'redeem_return' and points > 0 and redemption_id is not null) or
  (kind = 'expire' and points < 0));
create unique index if not exists member_points_one_redeem on member_points(redemption_id) where kind = 'redeem';
create unique index if not exists member_points_one_return on member_points(redemption_id) where kind = 'redeem_return';

-- a reward's discount has no supervisor: approved_by may be null only with reward_redemption_id
alter table order_items drop constraint if exists order_items_discount_check;
```

Before writing the new `order_items_discount_check`, read the live one and keep every clause of it, adding only the reward exception:

Run: `echo "select pg_get_constraintdef(oid) from pg_constraint where conname = 'order_items_discount_check'" > /tmp/q.sql && devsql /tmp/q.sql`

Then (the middle branch is the live definition's second branch, unchanged):

```sql
alter table order_items add constraint order_items_discount_check check (
     (discount_kind is null and discount_value is null and discount_reason is null
      and discount_approved_by is null and discount_by is null and discount_at is null
      and reward_redemption_id is null)
  or (reward_redemption_id is null and /* the live second branch, verbatim */ true)
  or (reward_redemption_id is not null and discount_kind = 'amount' and discount_value > 0
      and discount_approved_by is null and discount_by is not null and discount_at is not null));
```

Replace `/* the live second branch, verbatim */ true` with the text read from dev. The step is done when the members and discounts verify scripts still print `VERIFY OK`.

Seed (only when the table is empty; drinks = categories with `kind = 'drink'`, cakes = `DESSERT` and `French Tart`):

```sql
do $$
declare
  v_drinks uuid[] := (select array_agg(id) from menu_categories where kind = 'drink' and is_active);
  v_cakes  uuid[] := (select array_agg(id) from menu_categories where name in ('DESSERT', 'French Tart') and is_active);
  v_id uuid;
begin
  if exists (select 1 from member_rewards) or v_drinks is null or v_cakes is null then return; end if;
  insert into member_rewards(name, points_cost, sort_order) values ('RM 3 off a drink', 50, 1) returning id into v_id;
  insert into member_reward_slots values (v_id, 1, 'Drink', 300, v_drinks);
  insert into member_rewards(name, points_cost, sort_order) values ('Any drink', 150, 2) returning id into v_id;
  insert into member_reward_slots values (v_id, 1, 'Drink', 1800, v_drinks);
  insert into member_rewards(name, points_cost, sort_order) values ('Drink + cake', 300, 3) returning id into v_id;
  insert into member_reward_slots values (v_id, 1, 'Drink', 1800, v_drinks), (v_id, 2, 'Cake', 1800, v_cakes);
  insert into member_rewards(name, kind, points_cost, sort_order) values ('Birthday dessert', 'birthday', 0, 0) returning id into v_id;
  insert into member_reward_slots values (v_id, 1, 'Dessert', 1800, v_cakes);
end $$;
```

- [ ] **Step 4: Write the migration — helpers**

```sql
create or replace function member_code_hash(p_member_id uuid, p_code text) returns text
language sql immutable security definer set search_path = public, pg_temp as $$
  select encode(extensions.digest(p_member_id::text || ':' || p_code, 'sha256'), 'hex')
$$;
revoke all on function member_code_hash(uuid, text) from public, anon, authenticated;

-- the ledger writer for rows that carry a redemption (member_points_add keeps its 8 parameters)
create or replace function member_points_add_r(p_member_id uuid, p_kind text, p_points integer, p_bill_id uuid,
                                               p_reason text, p_staff_id uuid, p_redemption_id uuid) returns integer
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_bal integer;
begin
  update members set points = points + p_points where id = p_member_id returning points into v_bal;
  insert into member_points(member_id, kind, points, bill_id, reason, staff_id, redemption_id)
  values (p_member_id, p_kind, p_points, p_bill_id, p_reason, p_staff_id, p_redemption_id);
  return v_bal;
end $$;
revoke all on function member_points_add_r(uuid, text, integer, uuid, text, uuid, uuid) from public, anon, authenticated;

-- Task 2 replaces the body; apply calls it for a WhatsApp code
create or replace function member_welcome(p_member_id uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$ begin return; end $$;
revoke all on function member_welcome(uuid) from public, anon, authenticated;

-- what one unit of a line can take from a slot: 0 = not eligible
create or replace function member_slot_off(p_item order_items, p_slot member_reward_slots) returns integer
language sql stable security definer set search_path = public, pg_temp as $$
  select case
    when p_item.voided_at is not null or p_item.discount_kind is not null
      or p_item.catalog_discount_bp > 0 or p_item.reward_redemption_id is not null then 0
    when not exists (select 1 from menu_products p where p.id = p_item.product_id
                        and p.category_id = any (p_slot.category_ids)) then 0
    else least(p_slot.cap_sen, p_item.unit_price_sen) end
$$;
revoke all on function member_slot_off(order_items, member_reward_slots) from public, anon, authenticated;
```

- [ ] **Step 5: Write the migration — `pos_reward_apply`**

```sql
create or replace function pos_reward_apply(p_bill_id uuid, p_reward_id uuid, p_item_ids uuid[], p_code text)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_ctx   record;
  v_bill  bills;
  v_m     members;
  v_rw    member_rewards;
  v_red   member_redemptions;
  v_slot  member_reward_slots;
  v_item  order_items;
  v_off   integer;
  v_offs  integer[] := '{}';
  v_year  integer := extract(year from now() at time zone 'Asia/Kuala_Lumpur');
  v_month integer := extract(month from now() at time zone 'Asia/Kuala_Lumpur');
  v_bal   integer;
  v_no    constant jsonb := jsonb_build_object('ok', false);
begin
  select * into v_ctx from pos_ctx();
  if not coalesce((select rewards_enabled from member_settings where id), false) then
    return v_no || jsonb_build_object('error', 'Rewards are switched off.');
  end if;
  select * into v_bill from bills where id = p_bill_id and branch_id = v_ctx.branch_id for update;
  if not found then raise exception 'Bill not found'; end if;
  if v_bill.status <> 'open' then raise exception 'A reward can only be used on an open bill.'; end if;
  perform pos_no_parts(v_bill.id);
  if v_bill.member_id is null then return v_no || jsonb_build_object('error', 'Add the member first.'); end if;
  select * into v_m from members where id = v_bill.member_id and deleted_at is null for update;
  if not found then return v_no || jsonb_build_object('error', 'Add the member first.'); end if;
  select * into v_rw from member_rewards where id = p_reward_id and is_active;
  if not found then return v_no || jsonb_build_object('error', 'That reward is not available.'); end if;
  if exists (select 1 from member_redemptions r join member_rewards w on w.id = r.reward_id
              where r.bill_id = v_bill.id and r.status = 'applied' and w.kind = v_rw.kind) then
    return v_no || jsonb_build_object('error', case when v_rw.kind = 'birthday'
      then 'This bill already has the birthday dessert.' else 'This bill already has a reward.' end);
  end if;

  -- the member's newest pending code for this reward
  select * into v_red from member_redemptions
   where member_id = v_m.id and status = 'pending' and code_hash is not null
   order by created_at desc limit 1 for update;
  if not found or v_red.reward_id <> v_rw.id then
    if exists (select 1 from member_redemptions where member_id = v_m.id and status = 'applied'
                  and code_hash = member_code_hash(v_m.id, p_code) and applied_at > now() - interval '10 minutes') then
      return v_no || jsonb_build_object('error', 'That code was already used.');
    end if;
    return v_no || jsonb_build_object('error', 'That code is not right.');
  end if;
  if v_red.attempts >= 5 then return v_no || jsonb_build_object('error', 'Ask the member for a new code.'); end if;
  if v_red.code_expires_at <= now() then
    return v_no || jsonb_build_object('error', 'That code has expired. Ask the member for a new code.');
  end if;
  if v_red.code_hash <> member_code_hash(v_m.id, coalesce(p_code, '')) then
    update member_redemptions set attempts = attempts + 1 where id = v_red.id;
    return v_no || jsonb_build_object('error', case when v_red.attempts + 1 >= 5
      then 'Ask the member for a new code.' else 'That code is not right.' end);
  end if;

  -- a code that came by WhatsApp is the member's first confirmation
  if v_red.source = 'whatsapp' then
    perform member_welcome(v_m.id);
    select * into v_m from members where id = v_m.id;
  end if;
  if v_m.points < v_red.points_cost then return v_no || jsonb_build_object('error', 'Not enough points.'); end if;

  if v_rw.kind = 'birthday' then
    if v_m.birthday_month is distinct from v_month
       or (extract(year from v_m.birthday_set_at at time zone 'Asia/Kuala_Lumpur') = v_year
           and extract(month from v_m.birthday_set_at at time zone 'Asia/Kuala_Lumpur') = v_m.birthday_month) then
      return v_no || jsonb_build_object('error', 'The birthday dessert is not due.');
    end if;
    if exists (select 1 from member_redemptions where member_id = v_m.id and birthday_year = v_year and status = 'applied') then
      return v_no || jsonb_build_object('error', 'The birthday dessert was already used this year.');
    end if;
  end if;

  -- each slot's line
  if cardinality(p_item_ids) is distinct from (select count(*)::int from member_reward_slots where reward_id = v_rw.id)
     or cardinality(p_item_ids) <> (select count(distinct x) from unnest(p_item_ids) x) then
    return v_no || jsonb_build_object('error', 'Choose an item for each part of the reward.');
  end if;
  for v_slot in select * from member_reward_slots where reward_id = v_rw.id order by slot_no loop
    select * into v_item from order_items where id = p_item_ids[v_slot.slot_no] and bill_id = v_bill.id;
    v_off := case when found then member_slot_off(v_item, v_slot) else 0 end;
    if v_off <= 0 then return v_no || jsonb_build_object('error', 'That item cannot take this reward.'); end if;
    v_offs := v_offs || v_off;
  end loop;
  if v_rw.kind = 'birthday' and not exists (
       select 1 from order_items oi where oi.bill_id = v_bill.id and oi.voided_at is null
          and oi.id <> all (p_item_ids) and oi.unit_price_sen > 0) then
    return v_no || jsonb_build_object('error', 'The birthday dessert comes with any purchase.');
  end if;

  perform set_config('craft.reward_write', '1', true);       -- lets the guard trigger of Step 7 through
  for i in 1 .. cardinality(p_item_ids) loop
    update order_items
       set discount_kind = 'amount', discount_value = v_offs[i], discount_reason = 'Reward: ' || v_red.reward_name,
           discount_approved_by = null, discount_by = v_ctx.staff_id, discount_at = now(),
           reward_redemption_id = v_red.id
     where id = p_item_ids[i];
  end loop;
  perform set_config('craft.reward_write', '', true);
  update member_redemptions
     set status = 'applied', bill_id = v_bill.id, branch_id = v_bill.branch_id, applied_by = v_ctx.staff_id,
         applied_at = now(), birthday_year = case when v_rw.kind = 'birthday' then v_year end
   where id = v_red.id;
  v_bal := v_m.points;
  if v_red.points_cost > 0 then
    v_bal := member_points_add_r(v_m.id, 'redeem', -v_red.points_cost, v_bill.id, v_red.reward_name, v_ctx.staff_id, v_red.id);
  end if;
  update bills set updated_at = now() where id = v_bill.id;
  return jsonb_build_object('ok', true, 'points', v_bal);
end $$;
revoke all on function pos_reward_apply(uuid, uuid, uuid[], text) from public, anon;
grant execute on function pos_reward_apply(uuid, uuid, uuid[], text) to authenticated;
```

The transaction-local flag `craft.reward_write` is how the guard trigger of Step 7 tells this function's writes (and `member_reward_return`'s, Step 6) from everyone else's. No client can set it: the reward functions are the only code that does, and the flag is cleared straight after the update.

- [ ] **Step 6: Write the migration — return, remove, send, code set, guest functions**

```sql
-- gives a reward back: clears every line of it, returns the points once. Idempotent on the status.
create or replace function member_reward_return(p_redemption_id uuid, p_staff_id uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_red member_redemptions;
begin
  select * into v_red from member_redemptions where id = p_redemption_id for update;
  if not found or v_red.status <> 'applied' then return; end if;
  update member_redemptions set status = 'returned', returned_by = p_staff_id, returned_at = now() where id = v_red.id;
  perform set_config('craft.reward_write', '1', true);
  update order_items
     set discount_kind = null, discount_value = null, discount_reason = null, discount_approved_by = null,
         discount_by = null, discount_at = null, reward_redemption_id = null
   where reward_redemption_id = v_red.id;
  perform set_config('craft.reward_write', '', true);
  if v_red.points_cost > 0 then
    perform member_points_add_r(v_red.member_id, 'redeem_return', v_red.points_cost, v_red.bill_id,
                                v_red.reward_name, p_staff_id, v_red.id);
  end if;
  update bills set updated_at = now() where id = v_red.bill_id;
end $$;
revoke all on function member_reward_return(uuid, uuid) from public, anon, authenticated;

create or replace function pos_reward_remove(p_bill_id uuid, p_redemption_id uuid) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_ctx record; v_bill bills;
begin
  select * into v_ctx from pos_ctx();
  select * into v_bill from bills where id = p_bill_id and branch_id = v_ctx.branch_id for update;
  if not found then raise exception 'Bill not found'; end if;
  if v_bill.status <> 'open' then raise exception 'A reward can only be removed from an open bill.'; end if;
  if exists (select 1 from member_redemptions where id = p_redemption_id and bill_id = v_bill.id) then
    perform member_reward_return(p_redemption_id, v_ctx.staff_id);
  end if;
  return jsonb_build_object('ok', true, 'points', (select points from members where id = v_bill.member_id));
end $$;
revoke all on function pos_reward_remove(uuid, uuid) from public, anon;
grant execute on function pos_reward_remove(uuid, uuid) to authenticated;
```

Write the remaining functions of this task to these exact rules (signatures and return shapes are in **Interfaces**; grants: the three guest functions to `anon, authenticated`, the two `pos_` functions to `authenticated`, the two `member_redeem_code_` functions to `service_role` only):

- `member_redeem_start`: `member_by_token`; `off` when `rewards_enabled` is false; the reward must be active (`unknown_reward`); a `birthday` reward must be due and unused this year by the same test as in `pos_reward_apply` (`not_due`); `not_enough` when `points < points_cost`; `update member_redemptions set status = 'cancelled' where member_id = … and status = 'pending'`; code = `lpad((('x' || encode(extensions.gen_random_bytes(4), 'hex'))::bit(32)::bigint % 1000000)::text, 6, '0')`; insert `source 'sheet'`, `reward_name` and `points_cost` copied, `code_hash = member_code_hash(member_id, code)`, `code_expires_at = now() + interval '5 minutes'`; return the plain code once.
- `member_redeem_cancel`: `update member_redemptions set status = 'cancelled' where member_id = … and status = 'pending'`.
- `member_rewards_list`: `ready = points >= points_cost`, `missing = greatest(points_cost - points, 0)`; rewards ordered by `sort_order, points_cost`; `next` = the cheapest active points reward with `missing > 0`, else null; `birthday.due` and `birthday.used` by the same test as apply.
- `pos_bill_rewards`: `pos_ctx()`, the bill at the caller's outlet, any status; for each active reward and slot, `lines` = the bill's order items with `member_slot_off(item, slot) > 0`, `offSen` = that value, `name` = `name_snapshot`; `applied` = the bill's redemptions with status `applied`, `amountSen` = the sum of `discount_value` over their lines.
- `pos_reward_send`: bill open at the caller's outlet; `Add the member first.` without a member; `Rewards are switched off.`; more than 2 `whatsapp` redemptions of this member in the last 15 minutes → `Too many codes. Try again in a few minutes.`; cancel the member's pending redemptions; insert `source 'whatsapp'`, `code_hash null`; return its id.
- `member_redeem_code_set`: the row must be `pending`, `source = 'whatsapp'`, `code_hash is null`, `created_at > now() - interval '2 minutes'`, else `{status: 'gone'}`; the day's codes (rows of `member_otps` plus `whatsapp` redemptions since midnight Malaysia time) at or above `member_settings.sms_daily_cap` → `{status: 'cap'}`; else set `code_hash`, `code_expires_at = now() + interval '5 minutes'`, `dev_code = p_code` only when `p_keep_dev and dev_codes_allowed`; return `{status: 'ok', phone}`.
- `member_redeem_code_void`: `update member_redemptions set status = 'cancelled' where id = p_redemption_id and status = 'pending'`.

- [ ] **Step 7: Write the migration — triggers**

```sql
-- a rewarded line: its discount and its bill change only through the reward functions
create or replace function order_items_reward_guard() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if coalesce(current_setting('craft.reward_write', true), '') = '1' then return new; end if;
  if old.reward_redemption_id is not null and (
       new.reward_redemption_id is distinct from old.reward_redemption_id
    or new.discount_kind is distinct from old.discount_kind
    or new.discount_value is distinct from old.discount_value
    or new.bill_id is distinct from old.bill_id) then
    raise exception 'This item has a reward. Remove the reward first.';
  end if;
  if old.reward_redemption_id is null and new.reward_redemption_id is not null then
    raise exception 'A reward is set by pos_reward_apply only';
  end if;
  return new;
end $$;
revoke all on function order_items_reward_guard() from public, anon, authenticated;
drop trigger if exists order_items_reward_guard on order_items;
create trigger order_items_reward_guard before update on order_items
  for each row execute function order_items_reward_guard();

-- a voided line gives its reward back
create or replace function order_items_reward_void() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if new.voided_at is not null and old.voided_at is null and old.reward_redemption_id is not null then
    perform member_reward_return(old.reward_redemption_id, new.voided_by);
  end if;
  return null;
end $$;
revoke all on function order_items_reward_void() from public, anon, authenticated;
drop trigger if exists order_items_reward_void on order_items;
create trigger order_items_reward_void after update of voided_at on order_items
  for each row execute function order_items_reward_void();

create or replace function bills_reward_guard() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_has boolean;
begin
  if tg_op = 'INSERT' then
    if new.split_from is not null and exists (select 1 from member_redemptions
          where bill_id = new.split_from and status = 'applied') then
      raise exception 'Remove the reward before splitting';
    end if;
    return new;
  end if;
  v_has := exists (select 1 from member_redemptions where bill_id = new.id and status = 'applied');
  if v_has and new.member_id is distinct from old.member_id then raise exception 'Remove the reward first.'; end if;
  if v_has and new.status = 'merged' and old.status <> 'merged' then raise exception 'Remove the reward before merging'; end if;
  return new;
end $$;
revoke all on function bills_reward_guard() from public, anon, authenticated;
drop trigger if exists bills_reward_guard_ins on bills;
create trigger bills_reward_guard_ins before insert on bills for each row execute function bills_reward_guard();
drop trigger if exists bills_reward_guard_upd on bills;
create trigger bills_reward_guard_upd before update of member_id, status on bills
  for each row execute function bills_reward_guard();

-- a voided bill gives its rewards back
create or replace function bills_reward_void() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare r record;
begin
  if new.status = 'voided' and old.status <> 'voided' then
    for r in select id from member_redemptions where bill_id = new.id and status = 'applied' loop
      perform member_reward_return(r.id, new.closed_by);
    end loop;
  end if;
  return null;
end $$;
revoke all on function bills_reward_void() from public, anon, authenticated;
drop trigger if exists bills_reward_void on bills;
create trigger bills_reward_void after update of status on bills for each row execute function bills_reward_void();

notify pgrst, 'reload schema';
select 'loyalty-rewards applied' as result;
```

The void trigger on a line fires while `void_order_item` holds the bill lock; `member_reward_return` then locks the member, which is the bill-then-member order.

- [ ] **Step 8: Apply and verify on dev**

Run: `devsql supabase/migration-2026-12-09-loyalty-rewards.sql` → `loyalty-rewards applied`
Run: `devsql supabase/migration-2026-12-09-loyalty-rewards-verify.sql` → `VERIFY OK`
Run the members, members-pos, discounts and split-bill verify scripts → each `VERIFY OK`.

- [ ] **Step 9: Commit**

```bash
git add supabase/migration-2026-12-09-loyalty-rewards.sql supabase/migration-2026-12-09-loyalty-rewards-verify.sql
git commit -m "feat(db): Craft Rewards — rewards, member codes, apply, return and guards"
```

---

### Task 2: SQL — welcome bonus, birthday, expiry, back office

**Files:**
- Modify: `supabase/migration-2026-12-09-loyalty-rewards.sql` (append a section `-- ── bonus, birthday, expiry, back office`, before the final `notify`)
- Modify: `supabase/migration-2026-12-09-loyalty-rewards-verify.sql`
- Create: `supabase/migration-2026-12-09-loyalty-rewards-cron.sql`

**Interfaces:**
- Consumes: Task 1's tables and `member_points_add_r`; `member_require_back_office()`, `member_require_owner()`, `member_settings_json()`, `member_phone_normalise(text)`.
- Produces:
  - `member_welcome(p_member_id uuid) returns void` — real body.
  - `member_set_birthday(p_token text, p_day integer, p_month integer) returns jsonb` (anon) → `{ok: true}` or `{ok: false, reason: 'already_set' | 'invalid'}`; `null` for a dead token.
  - `member_birthday_set(p_member_id uuid, p_day integer, p_month integer) returns void` (owner; both null clears it).
  - `member_expire_points() returns integer` (service_role and postgres only) — members expired.
  - `member_rewards_admin_list() returns jsonb` (back office) → `[{id, name, kind, pointsCost, sortOrder, isActive, slots: [{slotNo, label, capSen, categoryIds}]}]`.
  - `member_rewards_save(p_reward jsonb) returns jsonb` (owner) — the same object shape in; `id` null inserts; returns the saved row. A `birthday` row can be edited and deactivated, never inserted or deleted.
  - `member_reward_settings_set(p_rewards_enabled boolean, p_welcome_points integer, p_returning_points integer, p_expiry_months integer) returns jsonb` (owner) → `member_settings_json()`.
  - `member_settings_json()` re-created to add `rewardsEnabled`, `welcomePoints`, `returningPoints`, `expiryMonths` to its existing keys.
  - `member_legacy_import(p_phones text[]) returns jsonb` (owner) → `{accepted, refused, total, joined}`; `member_legacy_stats() returns jsonb` (back office) → `{total, joined}`.
  - `member_me` re-created: `entries[].kind` now carries the new kinds and each entry gains `reason`; adds `rewardsEnabled`.
  - `member_ledger` re-created only to pass `redemption`'s `reward_name` as `reason` for `redeem` / `redeem_return` rows, and adds `birthdayDay`, `birthdayMonth` to `member`.

- [ ] **Step 1: Add the failing verify sections**

```text
B1  welcome: insert into member_tokens for a member with welcome_at null → one 'bonus' row +30 reason
    'welcome', welcome_at set; a second token → no second row; rewards_enabled false → no row, welcome_at null
B2  returning: the member's phone in member_legacy_phones → +50 reason 'returning'
B3  member_set_birthday: day 31 month 2 → 'invalid'; valid → ok and birthday_set_at set; again → 'already_set'
B4  birthday due: birthday_month = this month and birthday_set_at 40 days ago in an earlier month → due;
    birthday_set_at this month → not due; after one applied birthday redemption this year → used
B5  birthday needs a paying line: only the dessert on the bill → refused; with a drink → applied, 0 points moved,
    no ledger row
B6  expiry: last_visit_at 13 months ago, 64 points → one 'expire' row -64, balance 0; 11 months ago → untouched;
    never visited and joined 13 months ago → expired; expiry_months = 0 → nobody; a run twice → no second row
B7  member_expire_points marks pending redemptions past code_expires_at as 'expired'
B8  member_rewards_save: edit cap and points; a second slot; inserting kind 'birthday' refused; as a
    non-owner back-office user → 'Only the owner can change this.' (member_require_owner's own words)
B9  member_legacy_import(['012-345 6789', '0123', '+60123456789']) → accepted 1, refused 1, total 1
B10 member_me returns kind 'bonus' with reason 'welcome'; member_ledger shows the reward's name
```

Run: `devsql supabase/migration-2026-12-09-loyalty-rewards-verify.sql` → fails at B1.

- [ ] **Step 2: Write `member_welcome`, its trigger and expiry**

```sql
create or replace function member_welcome(p_member_id uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_m members; v_s member_settings; v_legacy boolean; v_pts integer;
begin
  select * into v_s from member_settings where id;
  if not coalesce(v_s.rewards_enabled, false) then return; end if;
  select * into v_m from members where id = p_member_id and deleted_at is null for update;
  if not found or v_m.welcome_at is not null then return; end if;
  v_legacy := exists (select 1 from member_legacy_phones where phone = v_m.phone);
  v_pts := case when v_legacy then v_s.returning_points else v_s.welcome_points end;
  update members set welcome_at = now() where id = v_m.id;
  if v_pts > 0 then
    perform member_points_add_r(v_m.id, 'bonus', v_pts, null,
                                case when v_legacy then 'returning' else 'welcome' end, null, null);
  end if;
end $$;
revoke all on function member_welcome(uuid) from public, anon, authenticated;

create or replace function member_tokens_welcome() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  begin
    perform member_welcome(new.member_id);
  exception when others then
    raise warning 'member_tokens_welcome: % (sign-in went through without the bonus)', sqlerrm;
  end;
  return null;
end $$;
revoke all on function member_tokens_welcome() from public, anon, authenticated;
drop trigger if exists member_tokens_welcome on member_tokens;
create trigger member_tokens_welcome after insert on member_tokens
  for each row execute function member_tokens_welcome();

create or replace function member_expire_points() returns integer
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_months integer; v_n integer := 0; r record;
begin
  update member_redemptions set status = 'expired'
   where status = 'pending' and coalesce(code_expires_at, created_at + interval '2 minutes') < now();
  select expiry_months into v_months from member_settings where id;
  if coalesce(v_months, 0) = 0 then return 0; end if;
  for r in select id, points from members
            where deleted_at is null and points > 0
              and coalesce(last_visit_at, joined_at) < now() - make_interval(months => v_months)
            for update skip locked loop
    perform member_points_add_r(r.id, 'expire', -r.points, null, null, null, null);
    v_n := v_n + 1;
  end loop;
  return v_n;
end $$;
revoke all on function member_expire_points() from public, anon, authenticated;
grant execute on function member_expire_points() to service_role;
```

The sign-in must never fail because of the bonus: hence the `exception` block in the trigger. A token row is written only by `member_otp_verify` (check: `grep -n "insert into member_tokens" supabase/*.sql`); if another writer exists, call `member_welcome` from the verified path only and drop the trigger.

- [ ] **Step 3: Write the birthday and back-office functions**

Rules (signatures in **Interfaces**):

- `member_set_birthday`: `invalid` unless `make_date(2024, p_month, p_day)` succeeds (2024 is a leap year, so 29 Feb is allowed); `already_set` when `birthday_set_at is not null`; else set the three columns.
- `member_birthday_set`: `member_require_owner()`; same date test; sets `birthday_set_at = now() - interval '1 year'` so the owner's correction is usable this year.
- `member_rewards_save`: `member_require_owner()`; validates name 1–40 characters, `pointsCost` > 0 for `points`, one or two slots numbered 1 and 2, `capSen` > 0, every category id exists in `menu_categories`; replaces the reward's slot rows inside the same call.
- `member_reward_settings_set`: `member_require_owner()`; ranges as the column checks; `update member_settings set … where id`.
- `member_legacy_import`: `member_require_owner()`; at most 5,000 entries per call; each through `member_phone_normalise`; `insert … on conflict do nothing`; `refused` counts the nulls; `joined` = listed phones that are live members.
- `member_me` / `member_ledger` / `member_settings_json`: read their live text with `select pg_get_functiondef('member_me(text)'::regprocedure)` (and the other two) on dev, and change only what **Interfaces** lists.

- [ ] **Step 4: Write the cron file**

```sql
-- Craft Rewards: nightly expiry at 04:00 Malaysia time (20:00 UTC). Run after migration-2026-12-09-loyalty-rewards.sql.
do $$ begin
  if to_regprocedure('public.member_expire_points()') is null then
    raise exception 'STOP: run migration-2026-12-09-loyalty-rewards.sql first';
  end if;
  if not exists (select 1 from pg_extension where extname = 'pg_cron') then
    raise exception 'STOP: enable pg_cron first (Database → Extensions)';
  end if;
end $$;
select cron.unschedule('member-expire-daily') where exists (select 1 from cron.job where jobname = 'member-expire-daily');
select cron.schedule('member-expire-daily', '0 20 * * *', $$select public.member_expire_points()$$);
select 'member-expire-daily scheduled' as result;
```

- [ ] **Step 5: Apply, verify, commit**

Run the migration, the cron file and the verify → `VERIFY OK`; members and members-pos verify still `VERIFY OK`.

```bash
git add supabase/migration-2026-12-09-loyalty-rewards*.sql
git commit -m "feat(db): Craft Rewards — welcome bonus, birthday, expiry and owner settings"
```

---

### Task 3: SQL — receipt and Z report

**Files:**
- Create: `supabase/migration-2026-12-09-loyalty-rewards-print.sql`
- Modify: `supabase/migration-2026-12-09-loyalty-rewards-verify.sql`

**Interfaces:**
- Consumes: `order_items.reward_redemption_id`, `member_redemptions`.
- Produces: receipt payload — a rewarded line's discount row has `label = 'Reward: <reward name>'`; `payload.member` gains `pointsUsed` (integer, omitted when 0). Shift report — its discounts object gains `rewardsSen` and `rewardsCount`, and `itemDiscountSen` / its count no longer include rewards.

- [ ] **Step 1: Add the failing verify sections**

```text
P1  pos_receipt_payload of a paid bill with a reward: the line's discount row label is 'Reward: Any drink'
P2  a receipt print job of that bill: payload.member.pointsUsed = 150 and pointsEarned as before
P3  pos_shift_report of the shift: rewardsSen = 1400, rewardsCount = 1; a supervisor item discount of
    RM 2.00 on another bill of the shift → itemDiscountSen = 200 (not 1600)
```

- [ ] **Step 2: Re-create the two functions from their live text**

Read each with `select pg_get_functiondef('pos_receipt_payload(uuid, boolean)'::regprocedure)` and `select pg_get_functiondef('pos_shift_report(uuid)'::regprocedure)` on dev; paste into the new file unchanged; then make only these edits:

In `pos_receipt_payload`, both places that build the item discount row's label:

```sql
'label', case when oi.reward_redemption_id is not null then oi.discount_reason
              when oi.discount_kind = 'percent' then 'Discount ' || (oi.discount_value / 100) || '%'
              else 'Discount' end,
```

(keep the live `else` text if it differs from `'Discount'`).

In `pos_shift_report`, where the shift's bills are summed (`item_disc` from `sb.totals->>'itemDiscountSen'`), add beside it, over the same bills:

```sql
coalesce((select sum(oi.discount_value) from order_items oi
           where oi.bill_id = sb.id and oi.voided_at is null and oi.reward_redemption_id is not null), 0)::integer as reward_disc,
(select count(*) from order_items oi
  where oi.bill_id = sb.id and oi.voided_at is null and oi.reward_redemption_id is not null)::integer as reward_n,
```

and in the report's JSON: `itemDiscountSen` = `item_disc − reward_disc`, its count less `reward_n`, plus `'rewardsSen', reward_disc, 'rewardsCount', reward_n`. A reward's `discount_value` equals what came off (it is already capped at one unit's price, and a rewarded line has no catalog discount), so no line totals are needed.

Then re-create `print_jobs_member_line` from `supabase/migration-2026-11-23-members-pos.sql`, adding inside its block:

```sql
select coalesce(-sum(x.points), 0) into v_used from member_points x
 where x.bill_id = b_id and x.kind in ('redeem', 'redeem_return');
```

(`v_used integer`, `b_id` = the bill's id selected alongside the phone) and building `member` as `jsonb_build_object('last4', …, 'pointsEarned', v_points) || case when v_used > 0 then jsonb_build_object('pointsUsed', v_used) else '{}'::jsonb end`. A bill that used points but earned none (a fully free bill) must still print the member lines: change the condition to `v_points >= 1 or v_used > 0`, and take the member from the bill (`b.member_id`) when there is no earn row.

- [ ] **Step 3: Apply, verify, commit**

Run the print file and all verify scripts (this one, discounts, receipt-numbers, feedme-habits, split-bill, members-pos) → each `VERIFY OK`.

```bash
git add supabase/migration-2026-12-09-loyalty-rewards-print.sql supabase/migration-2026-12-09-loyalty-rewards-verify.sql
git commit -m "feat(db): rewards on the receipt and the Z report"
```

---

### Task 4: Edge Function — `redeem_send`

**Files:**
- Create: `supabase/functions/member-auth/redeem.ts`, `supabase/functions/member-auth/redeem.test.ts`
- Modify: `supabase/functions/member-auth/handler.ts` (origin check and dispatch), `supabase/functions/member-auth/logic.ts` (`parseBody`)

**Interfaces:**
- Consumes: `member_redeem_code_set(p_redemption_id, p_code, p_keep_dev) → {status, phone}`, `member_redeem_code_void(p_redemption_id)`; `selectProvider`, `makeCode`, `SendFailure`, `maskForLog` from `logic.ts`; `Deps` from `handler.ts`.
- Produces: `POST {action: 'redeem_send', redemption: '<uuid>'}` → `{ok: true}` or `{ok: false, reason: 'gone' | 'busy' | 'unavailable'}`. Allowed origins for this action: secret `MEMBER_AUTH_POS_ORIGINS` (comma-separated, exact match). `export async function redeemSend(deps: Deps, log, redemptionId: string): Promise<{ok: true} | {ok: false; reason: 'gone' | 'busy' | 'unavailable'}>`.

- [ ] **Step 1: Write the failing tests** (`redeem.test.ts`, in the style of `handler.test.ts`: a fake `rpc` that records calls, `env` from a map, `makeCode: () => '482913'`)

```ts
Deno.test('redeem_send: sets the code, sends it, answers ok', async () => {
  const calls: [string, Record<string, unknown>][] = []
  const sent: [string, string][] = []
  const deps = fakeDeps({
    env: { SMS_PROVIDER: 'whatsapp', MEMBER_AUTH_POS_ORIGINS: 'https://pos.test' },
    rpc: (fn, args) => { calls.push([fn, args]); return { data: { status: 'ok', phone: '+60123456789' }, error: null } },
    provider: { kind: 'real', name: 'whatsapp', sendCode: async (to, code) => { sent.push([to, code]) } },
  })
  const res = await handle(post('https://pos.test', { action: 'redeem_send', redemption: UUID }), deps)
  assertEquals(await res.json(), { ok: true })
  assertEquals(calls[0], ['member_redeem_code_set', { p_redemption_id: UUID, p_code: '482913', p_keep_dev: false }])
  assertEquals(sent, [['+60123456789', '482913']])
})
```

Further tests, one each: status `gone` → `{ok:false,reason:'gone'}` and nothing sent; status `cap` → `busy`; a send that throws `SendFailure('busy', …)` → `member_redeem_code_void` called and reason `busy`; the QR origin (in `MEMBER_AUTH_ORIGINS` only) → 403 for this action; a POS origin calling `request` → 403; `redemption` not a uuid → 400; log mode (`SMS_PROVIDER=log`, `MEMBER_AUTH_ALLOW_LOG=1`) → `p_keep_dev: true` and nothing sent; no client IP header is **not** required for this action.

- [ ] **Step 2: Run them** — `deno test supabase/functions/member-auth/redeem.test.ts` → FAIL (module not found).

- [ ] **Step 3: Implement**

`redeem.ts`:

```ts
import type { Deps } from './handler.ts'
import { REAL_PROVIDERS } from './handler.ts'
import { makeCode as makeCodeReal, maskForLog, selectProvider, SendFailure } from './logic.ts'

export type RedeemReply = { ok: true } | { ok: false; reason: 'gone' | 'busy' | 'unavailable' }

export async function redeemSend(deps: Deps, log: NonNullable<Deps['log']>, redemptionId: string): Promise<RedeemReply> {
  const provider = selectProvider(deps.env, deps.realProviders ?? REAL_PROVIDERS)
  if (!provider) { log.error('member-auth: no code provider for redeem_send'); return { ok: false, reason: 'unavailable' } }
  const code = (deps.makeCode ?? makeCodeReal)()
  const { data, error } = await deps.rpc('member_redeem_code_set', {
    p_redemption_id: redemptionId, p_code: code, p_keep_dev: provider.kind === 'log',
  })
  if (error) { log.error('member_redeem_code_set', error.message); return { ok: false, reason: 'unavailable' } }
  const d = data as { status?: string; phone?: string } | null
  if (d?.status === 'cap') return { ok: false, reason: 'busy' }
  if (d?.status !== 'ok' || typeof d.phone !== 'string') return { ok: false, reason: 'gone' }
  try {
    await provider.sendCode(d.phone, code)
  } catch (e) {
    const reason = e instanceof SendFailure && e.reason === 'busy' ? 'busy' : 'unavailable'
    log.error('redeem sendCode', provider.name, maskForLog(d.phone), reason)
    const { error: voidErr } = await deps.rpc('member_redeem_code_void', { p_redemption_id: redemptionId })
    if (voidErr) log.error('member_redeem_code_void', voidErr.message)
    return { ok: false, reason }
  }
  return { ok: true }
}
```

In `handler.ts`: the origin is accepted when it is in `allowedOrigins(env)` **or** in the POS list (`MEMBER_AUTH_POS_ORIGINS`, parsed the same way); remember which list matched. After the body is parsed, read `action` from the raw JSON first: when it is `redeem_send`, require the POS list (else 403), require `redemption` to match `/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/` (else 400) and return `json(await redeemSend(deps, log, redemption))` before the phone and IP checks. Every other action requires the QR list (else 403). `parseBody` is not changed.

- [ ] **Step 4: Run all function tests** — `deno test supabase/functions/member-auth/` → all pass.

- [ ] **Step 5: Deploy to dev and commit**

```bash
supabase functions deploy member-auth --project-ref egznnbjmicebbhwasloy --no-verify-jwt
supabase secrets set MEMBER_AUTH_POS_ORIGINS=https://craft-pos-dev.vercel.app,http://localhost:5174 --project-ref egznnbjmicebbhwasloy
git add supabase/functions/member-auth && git commit -m "feat(member-auth): redeem_send — the cashier sends a reward code to WhatsApp"
```

Confirm the deploy flags against how `member-auth` was last deployed (`docs/pos/2026-11-23-members-whatsapp-setup.md`) and the local POS port in `vite.pos.config.ts` before running.

---

### Task 5: POS — the Reward dialog

**Files:**
- Create: `src/features/pos/order/billReward.ts`, `billReward.test.ts`, `RewardDialog.tsx`, `RewardDialog.test.tsx`
- Modify: `src/features/pos/order/billActions.ts` (+ its test), `OrderScreen.tsx`, `src/features/pos/checkout/discounts.ts` (+ test), and the file that selects `order_items` columns for the till (find it: `grep -rn "discount_reason" src/features/pos --include=*.ts | grep -v test`)

**Interfaces:**
- Consumes: Task 1's `pos_bill_rewards`, `pos_reward_send`, `pos_reward_apply`, `pos_reward_remove`; Task 4's `redeem_send`; `readableError` from `../checkout/rpcResult`; `formatSen` from `./cart`; `shortMask` from `shared/lib/memberPhone`.
- Produces:

```ts
// billReward.ts
export interface RewardLine { itemId: string; name: string; unitPriceSen: number; offSen: number }
export interface RewardSlot { slotNo: number; label: string; capSen: number; lines: RewardLine[] }
export interface BillRewardOption { id: string; name: string; kind: 'points' | 'birthday'; pointsCost: number; ready: boolean; missing: number; slots: RewardSlot[] }
export interface AppliedReward { redemptionId: string; rewardId: string; rewardName: string; kind: 'points' | 'birthday'; pointsCost: number; amountSen: number }
export interface BillRewards { enabled: boolean; member: { memberId: string; phone: string; points: number } | null; applied: AppliedReward[]; rewards: BillRewardOption[] }
export type RewardResult = { ok: true; points: number } | { ok: false; error: string }
export function fetchBillRewards(billId: string): Promise<BillRewards>
export function sendRewardCode(billId: string, rewardId: string): Promise<{ ok: true } | { ok: false; error: string }>
export function applyReward(billId: string, rewardId: string, itemIds: string[], code: string): Promise<RewardResult>
export function removeReward(billId: string, redemptionId: string): Promise<void>
/** the line each slot starts on: the only eligible line, else null */
export function preselect(slots: RewardSlot[]): (string | null)[]
/** a reward can be offered now: ready, every slot has a line, and no applied reward of its kind */
export function offerable(r: BillRewardOption, applied: AppliedReward[]): boolean
export const NO_LINE = (label: string) => `No ${label.toLowerCase()} on this bill yet.`
export const REWARD_OFFLINE = 'Reward needs a connection'
export const ADD_MEMBER_FIRST = 'Add the member first.'
```

  `billActions` gains `'reward' | 'remove_reward'` with labels `Reward` and `Remove reward`, and parameters `rewardsOn: boolean; hasMember: boolean; hasReward: boolean`. `itemActions` gains `rewarded: boolean`.

- [ ] **Step 1: Failing tests for the pure helpers** (`billReward.test.ts`)

```ts
const drink = (id: string): RewardLine => ({ itemId: id, name: 'Iced Latte', unitPriceSen: 1400, offSen: 1400 })
const slot = (n: number, lines: RewardLine[]): RewardSlot => ({ slotNo: n, label: n === 1 ? 'Drink' : 'Cake', capSen: 1800, lines })

it('preselects a slot with exactly one eligible line', () => {
  expect(preselect([slot(1, [drink('a')]), slot(2, [])])).toEqual(['a', null])
  expect(preselect([slot(1, [drink('a'), drink('b')])])).toEqual([null])
})
it('offers a ready reward only when every slot has a line and its kind is unused', () => {
  const r: BillRewardOption = { id: 'r', name: 'Any drink', kind: 'points', pointsCost: 150, ready: true, missing: 0, slots: [slot(1, [drink('a')])] }
  expect(offerable(r, [])).toBe(true)
  expect(offerable({ ...r, ready: false, missing: 22 }, [])).toBe(false)
  expect(offerable({ ...r, slots: [slot(1, [])] }, [])).toBe(false)
  expect(offerable(r, [{ redemptionId: 'x', rewardId: 'q', rewardName: 'RM 3 off a drink', kind: 'points', pointsCost: 50, amountSen: 300 }])).toBe(false)
})
it('says which part is missing', () => { expect(NO_LINE('Drink')).toBe('No drink on this bill yet.') })
```

Run: `npx vitest run src/features/pos/order/billReward.test.ts` → FAIL.

- [ ] **Step 2: Implement `billReward.ts`**

The RPC calls follow `billMember.ts` exactly (same `fail` helper, same `supabase.rpc`). `sendRewardCode` calls `pos_reward_send`, and on `{ok: true, redemptionId}` posts `{action: 'redeem_send', redemption: redemptionId}` to `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/member-auth` with headers `Content-Type: application/json`, `apikey` and `Authorization: Bearer` set to `import.meta.env.VITE_SUPABASE_ANON_KEY`; reasons map to `gone` → `Couldn't send the code. Try again.`, `busy` → `Too many codes right now. Ask the member to open their points on the table QR.`, anything else or no reply → `Couldn't send the code. Ask the member to open their points on the table QR.`

```ts
export const preselect = (slots: RewardSlot[]): (string | null)[] =>
  slots.map((s) => (s.lines.length === 1 ? s.lines[0].itemId : null))

export const offerable = (r: BillRewardOption, applied: AppliedReward[]): boolean =>
  r.ready && r.slots.every((s) => s.lines.length > 0) && !applied.some((a) => a.kind === r.kind)
```

Run the test → PASS.

- [ ] **Step 3: Failing component tests** (`RewardDialog.test.tsx`, Testing Library, the props below with `vi.fn()` handlers)

```ts
export default function RewardDialog(props: {
  billNo: string
  load: () => Promise<BillRewards>
  onSend: (rewardId: string) => Promise<{ ok: true } | { ok: false; error: string }>
  onApply: (rewardId: string, itemIds: string[], code: string) => Promise<RewardResult>
  onClose: () => void
  now?: () => number
})
```

Cases, each asserting on visible text and handler calls:

1. While `load` is pending: `Loading…`. On reject: `Couldn't read the rewards.` and `Retry` calls `load` again.
2. Loaded: heading `Reward`, line `Member ••6789 · 128 points`; `RM 3 off a drink` is a button; `Any drink` is disabled with `22 more`.
3. A ready reward whose slot has no line is disabled with `No drink on this bill yet.`
4. Picking a one-slot reward with one eligible line goes straight to the code step: `Enter the member's code`, summary `RM 3 off a drink · Iced Latte · −RM 3.00 · 50 points`.
5. With two eligible lines the dialog lists them as radio buttons (`Iced Latte · RM 14.00`) and `Next` is disabled until one is chosen.
6. `Apply` is disabled until six digits are typed; a pasted `482 913` fills them; `Apply` calls `onApply('r1', ['a'], '482913')` once even on a double click, then `onClose`.
7. `onApply` resolving `{ok: false, error: 'That code is not right.'}` shows the sentence in a `role="alert"`, empties the boxes and returns focus to the first.
8. `Send code to WhatsApp` calls `onSend('r1')`, shows `Sent to +60 12-345 6789.` and is disabled with `Send again in 60s` counting down from the injected `now`.
9. A two-slot reward shows `Drink` and `Cake` groups and sends the item ids in slot order.
10. `Escape` and `✕` call `onClose`; the dialog is `role="dialog"` labelled by its title.

Run → FAIL.

- [ ] **Step 4: Implement `RewardDialog.tsx`**

Model it on `MemberDialog.tsx` (same overlay, focus handling, `busyRef` double-tap guard, Tailwind classes) and take the six code boxes from `src/qr/member/MemberSheet.tsx` (move that input into `src/shared/components/CodeBoxes.tsx` and use it from both; keep `MemberSheet`'s tests green). State: `{ step: 'pick' } | { step: 'lines'; reward; chosen: (string | null)[] } | { step: 'code'; reward; itemIds: string[] }`. Run the tests → PASS.

- [ ] **Step 5: Wire it into the order screen**

- `billActions.ts`: after `'member'`, push `'remove_reward'` when `p.hasReward`, else `'reward'` when `p.hasBill && p.rewardsOn`. In `billActionNotes`: offline → `reward: REWARD_OFFLINE`; part paid → `reward: PART_PAID_FIRST`; no member → `reward: ADD_MEMBER_FIRST`. `itemActions`: with `rewarded`, return only the serve action and `void_item`. Add a test for each rule to the existing `billActions` test file.
- Add `reward_redemption_id` to the `order_items` select and its row type.
- `discounts.ts`: `lineDiscountRows` takes `reward_redemption_id: string | null` in `item`; when set, the row's label is `item.discount_reason ?? 'Reward'` instead of `discountLabel(d, true)`. Test: `{…item, reward_redemption_id: 'x', discount_reason: 'Reward: Any drink'}` → label `Reward: Any drink`.
- `OrderScreen.tsx`: a `useEffect` reads `fetchBillRewards(bill.id)` on the same key as `useBillMember` and keeps `{enabled, applied}`; pass `rewardsOn`, `hasMember`, `hasReward` to `billActions`; dialog kind `{ kind: 'reward' }` renders `RewardDialog` with `load={() => fetchBillRewards(bill.id)}`, `onSend={(id) => sendRewardCode(bill.id, id)}`, `onApply` → `applyReward` then `setLocalKey((k) => k + 1)`; `remove_reward` opens the existing confirm with title `` `Remove this reward? ${pointsCost} points go back to the member.` ``, label `Remove reward`, calling `removeReward(bill.id, applied[0].redemptionId)`. A bill with both a points reward and the birthday dessert asks which one first, using the existing overlay list component with the two reward names.

- [ ] **Step 6: Green and commit**

Run: `npx tsc -b && npm test && npm run build:pos` → all pass.

```bash
git add src/features/pos src/shared/components/CodeBoxes.tsx src/qr/member/MemberSheet.tsx
git commit -m "feat(pos): Reward bill action — apply and remove a member's reward"
```

---

### Task 6: POS — receipt and Z report lines

**Files:**
- Modify: the receipt builder and the Z report builder under `src/features/pos/print/` (find them: `grep -rln "pointsEarned\|itemDiscount" src/features/pos/print`), with their tests.

**Interfaces:**
- Consumes: Task 3's payload keys `member.pointsUsed`, `rewardsSen`, `rewardsCount`.
- Produces: receipt line `Points used` + right-aligned number, printed directly above `Points earned`; Z report row `Rewards (n)` + amount, directly under the item discounts row.

- [ ] **Step 1: Failing tests**

In the receipt test file, beside the existing `memberLines` cases:

```ts
it('prints points used above points earned', () => {
  expect(memberLines({ last4: '6789', pointsEarned: 30, pointsUsed: 50 }).map((l) => l.left))
    .toEqual(['Member', 'Points used', 'Points earned'])
})
it('prints the member and points used on a bill that earned nothing', () => {
  expect(memberLines({ last4: '6789', pointsEarned: 0, pointsUsed: 150 }).map((l) => l.left)).toEqual(['Member', 'Points used'])
})
it('prints nothing new without points used', () => {
  expect(memberLines({ last4: '6789', pointsEarned: 30 }).map((l) => l.left)).toEqual(['Member', 'Points earned'])
})
```

Match the real return shape of `memberLines` in the file (adapt `.map((l) => l.left)` to it). In the Z report test: a report with `rewardsSen: 1400, rewardsCount: 1` has a row `Rewards (1)` with `14.00` after the item discounts row; with `rewardsCount: 0` there is no such row.

- [ ] **Step 2: Run → FAIL. Step 3: implement the two changes. Step 4: run → PASS.**

Sales reports (Reports → Summary and Discounts) are not changed: they keep counting a reward's amount inside item discounts, and the Discounts tab, which reads `pos_discount_log`, does not list rewards. Only the Z report separates them in this version (spec §7 "Reports").

- [ ] **Step 5: Commit**

```bash
git add src/features/pos/print && git commit -m "feat(pos): points used on the receipt, Rewards row on the Z report"
```

---

### Task 7: QR — rewards in the member sheet

**Files:**
- Create: `src/qr/member/rewards.ts`, `rewards.test.ts`, `RewardsList.tsx`, `RedeemCode.tsx`, `BirthdayField.tsx` and a test file for each component
- Modify: `src/qr/member/memberApi.ts` (+ test), `MemberSheet.tsx` (+ test)

**Interfaces:**
- Consumes: `member_rewards_list`, `member_redeem_start`, `member_redeem_cancel`, `member_set_birthday`, and the new `member_me` keys.
- Produces:

```ts
// memberApi.ts additions
export interface MemberReward { id: string; name: string; kind: 'points' | 'birthday'; pointsCost: number; ready: boolean; missing: number; slots: { slotNo: number; label: string; capSen: number }[] }
export interface MemberRewards { enabled: boolean; points: number; rewards: MemberReward[]; birthday: { set: boolean; day: number | null; month: number | null; due: boolean; used: boolean }; next: { name: string; missing: number } | null }
export type RedeemStart = { ok: true; code: string; expiresAt: string; rewardName: string; pointsCost: number } | { ok: false; reason: 'off' | 'not_enough' | 'unknown_reward' | 'not_due' | 'network' }
// on MemberApi:
memberRewards(token: string): Promise<MemberRewards | null>
redeemStart(token: string, rewardId: string): Promise<RedeemStart | null>
redeemCancel(token: string): Promise<void>
setBirthday(token: string, day: number, month: number): Promise<{ ok: true } | { ok: false; reason: 'already_set' | 'invalid' }>
// MemberEntry gains: reason: string | null

// rewards.ts
export function progress(points: number, next: { name: string; missing: number } | null): { fraction: number; text: string }
export function rewardDetail(r: MemberReward): string
export function entryWords(e: MemberEntry): string
export function earnEstimate(subtotalSen: number, rate: number): number
export const MONTHS: readonly string[]   // 'January' … 'December'
export function secondsLeft(expiresAt: string, nowMs: number): number
export function clock(seconds: number): string   // 299 → '4:59'
```

- [ ] **Step 1: Failing tests for `rewards.ts`**

```ts
it('shows how far the next reward is', () => {
  expect(progress(128, { name: 'Any drink', missing: 22 })).toEqual({ fraction: 128 / 150, text: '22 pts to Any drink' })
  expect(progress(400, null)).toEqual({ fraction: 1, text: 'You can use any reward.' })
  expect(progress(0, { name: 'RM 3 off a drink', missing: 50 }).fraction).toBe(0)
})
it('describes a reward by its caps', () => {
  expect(rewardDetail({ ...r, slots: [{ slotNo: 1, label: 'Drink', capSen: 1800 }] })).toBe('Up to RM 18')
  expect(rewardDetail({ ...r, slots: [{ slotNo: 1, label: 'Drink', capSen: 300 }] })).toBe('Up to RM 3')
  expect(rewardDetail({ ...r, slots: [{ slotNo: 1, label: 'Drink', capSen: 1850 }] })).toBe('Up to RM 18.50')
  expect(rewardDetail({ ...r, slots: [{ slotNo: 1, label: 'Drink', capSen: 1800 }, { slotNo: 2, label: 'Cake', capSen: 1800 }] }))
    .toBe('Drink and cake, up to RM 18 each')
  expect(rewardDetail({ ...r, kind: 'birthday' })).toBe('With any purchase')
})
it('names the new ledger kinds', () => {
  const e = { at: '2026-12-06T04:00:00Z', branchName: 'Craft Cafe Cheras', points: 30, kind: 'bonus', reason: 'welcome' }
  expect(entryWords(e)).toBe('Welcome bonus')
  expect(entryWords({ ...e, reason: 'returning' })).toBe('Welcome back bonus')
  expect(entryWords({ ...e, kind: 'redeem', reason: 'Any drink', points: -150 })).toBe('Any drink')
  expect(entryWords({ ...e, kind: 'redeem_return', reason: 'Any drink', points: 150 })).toBe('Reward returned')
  expect(entryWords({ ...e, kind: 'expire', reason: null, points: -64 })).toBe('Points expired')
})
it('estimates what an order earns', () => {
  expect(earnEstimate(3000, 1)).toBe(30); expect(earnEstimate(1499, 1)).toBe(14); expect(earnEstimate(3000, 0)).toBe(0)
})
it('counts a code down', () => {
  expect(secondsLeft('2026-12-09T10:05:00Z', Date.parse('2026-12-09T10:00:01Z'))).toBe(299)
  expect(secondsLeft('2026-12-09T10:05:00Z', Date.parse('2026-12-09T10:06:00Z'))).toBe(0)
  expect(clock(299)).toBe('4:59'); expect(clock(5)).toBe('0:05')
})
```

- [ ] **Step 2: Run → FAIL. Step 3: implement**

```ts
const rm = (sen: number) => (sen % 100 === 0 ? `RM ${sen / 100}` : `RM ${(sen / 100).toFixed(2)}`)

export function progress(points: number, next: { name: string; missing: number } | null) {
  if (!next) return { fraction: 1, text: 'You can use any reward.' }
  const cost = points + next.missing
  return { fraction: cost > 0 ? Math.min(1, points / cost) : 0, text: `${next.missing} pts to ${next.name}` }
}
export function rewardDetail(r: MemberReward): string {
  if (r.kind === 'birthday') return 'With any purchase'
  if (r.slots.length === 2 && r.slots[0].capSen === r.slots[1].capSen) {
    return `${r.slots[0].label} and ${r.slots[1].label.toLowerCase()}, up to ${rm(r.slots[0].capSen)} each`
  }
  return r.slots.map((s) => `Up to ${rm(s.capSen)}`).join(' + ')
}
export function entryWords(e: MemberEntry): string {
  if (e.kind === 'bonus') return e.reason === 'returning' ? 'Welcome back bonus' : 'Welcome bonus'
  if (e.kind === 'redeem') return e.reason ?? 'Reward'
  if (e.kind === 'redeem_return') return 'Reward returned'
  if (e.kind === 'expire') return 'Points expired'
  if (e.kind === 'adjust') return 'Adjustment'
  if (e.kind === 'refund') return e.branchName ? `${e.branchName} · refund` : 'Refund'
  return e.branchName ?? 'Visit'
}
export const earnEstimate = (subtotalSen: number, rate: number): number => Math.max(0, Math.floor((subtotalSen / 100) * rate))
export const secondsLeft = (expiresAt: string, nowMs: number): number => Math.max(0, Math.floor((Date.parse(expiresAt) - nowMs) / 1000))
export const clock = (s: number): string => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
export const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'] as const
```

Before using `entryWords`, read `entryText` in `MemberSheet.tsx`: the existing `earn` / `refund` / `adjust` wording there stays as it is (its tests pin it); `entryWords` only supplies the four new kinds and `entryText` delegates to it for them. Adjust the `earn`/`refund`/`adjust` branches above to return exactly what `entryText` returns today, and the tests with them.

- [ ] **Step 4: `memberApi.ts`** — add the four calls with the same defensive parsing as `memberMe` (unknown shape → `throw new Error(UNEXPECTED)`; `redeemStart` catches a thrown fetch error as `{ok: false, reason: 'network'}`); `memberMe` parses `reason`. Tests in `memberApi.test.ts`: one happy and one malformed reply per call.

- [ ] **Step 5: The three components — failing tests first, then implement**

`RewardsList` props: `{ rewards: MemberRewards; onPick: (r: MemberReward) => void; onBirthday: (day: number, month: number) => Promise<{ ok: true } | { ok: false; reason: string }> }`. Tests: a ready reward is a button with `Ready`; an unready one is not a button and shows `22 more`; under the label `BIRTHDAY`: not set → `Add your birthday` opens `BirthdayField`; set and due → the birthday reward as a ready row `Birthday dessert` / `With any purchase`; set, not due → `Free dessert in March`; used → `Enjoyed this year`.

`BirthdayField` props: `{ onSave: (day: number, month: number) => Promise<{ ok: true } | { ok: false; reason: string }>; onCancel: () => void }`. Tests: two labelled selects `Day` and `Month`; `Save` disabled until both chosen; the note `You can set this once.`; `invalid` → `That date does not exist.`; `already_set` → `Your birthday is already set. Ask our staff to change it.`

`RedeemCode` props: `{ start: RedeemStart & { ok: true }; onCancel: () => void; onNew: () => void; now?: () => number }`. Tests (fake timers): title `Show the cashier`; the reward name; `150 pts will be used` (`Free` for 0 points); the code as `482 913` with `aria-label="Code 4 8 2 9 1 3"`; the countdown `4:59` → `4:58`; at 0 `This code has expired.` and `Get a new code` calls `onNew`; `Cancel` calls `onCancel`; the footer `Points are only taken when the cashier confirms.`; `One use only.`

- [ ] **Step 6: `MemberSheet.tsx`**

The signed-in view becomes: label `YOUR POINTS`, the balance in large digits (`type-condensed`, `tabular-nums`), the progress bar (`role="progressbar"`, `aria-valuenow` = percent) with `progress().text`, button `Use a reward`, the last five entries (each `entryText`), the footer `Points stay as long as you visit once every 12 months.`, then `Sign out` / `Done` as today. `Use a reward` shows `RewardsList`; picking calls `api.redeemStart` and shows `RedeemCode`; leaving `RedeemCode` by `Cancel` calls `api.redeemCancel`; on `RedeemCode` the sheet polls `member.refresh()` every 5 s and returns to the balance when the balance changes. With `rewards.enabled === false` the sheet is exactly today's. Reasons: `not_enough` → `You need more points for this one.`; `not_due` → `Your birthday dessert is not ready yet.`; `off` / `unknown_reward` → `That reward is not available right now.`; `network` → `No connection. Try again.` Add a test for each new state to `MemberSheet.test.tsx`; every existing test stays green.

- [ ] **Step 7: Green and commit**

Run: `npx tsc -b && npm test && npm run build` → pass.

```bash
git add src/qr/member && git commit -m "feat(qr): rewards list, member code and birthday in the member sheet"
```

---

### Task 8: QR — the earn card in the cart

**Files:**
- Modify: `src/qr/CartPage.tsx` (+ `CartPage.test.tsx`), `src/qr/QrApp.tsx`

**Interfaces:**
- Consumes: `earnEstimate` from `./member/rewards`; `MemberSettings.rate`, `qrEnabled`; `member.status`; `MemberRewards.enabled`.
- Produces: `CartPage` props `earn?: { points: number; signedIn: boolean; welcomePoints: number } | null` and `onJoin?: () => void`.

`welcomePoints` must reach the page: add `welcomePoints` and `rewardsEnabled` to `member_public_settings()` (re-create it from its live text in the Task 2 section of the migration, adding the two keys) and to `MemberSettings` / `memberPublicSettings()`.

- [ ] **Step 1: Failing tests** in `CartPage.test.tsx`

```ts
it('invites a guest who is not signed in', () => {
  renderCart({ earn: { points: 30, signedIn: false, welcomePoints: 30 }, onJoin })
  expect(screen.getByText('Earn about 30 pts on this order')).toBeInTheDocument()
  expect(screen.getByText('Plus 30 welcome pts. Sign in with your phone number.')).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Sign in or join' })); expect(onJoin).toHaveBeenCalled()
})
it('tells a signed-in guest what the order earns', () => {
  renderCart({ earn: { points: 30, signedIn: true, welcomePoints: 30 } })
  expect(screen.getByText('You earn about 30 pts on this order.')).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Sign in or join' })).toBeNull()
})
it('shows no card without earn, at 0 points, or with welcome 0 leaves the second line out', () => {
  renderCart({ earn: null }); expect(screen.queryByText(/pts on this order/)).toBeNull()
})
```

- [ ] **Step 2: Implement** — the card sits directly above the `Place order` button: `rounded-xl border border-dashed` in the page's existing brown tokens. `QrApp` passes `earn = settings.qrEnabled && settings.rate > 0 && earnEstimate(subtotalSen, settings.rate) > 0 ? {…} : null` and `onJoin = openSheet`. `welcomePoints` is passed as 0 when `rewardsEnabled` is false.

- [ ] **Step 3: Run → PASS; commit**

```bash
git add src/qr supabase/migration-2026-12-09-loyalty-rewards.sql
git commit -m "feat(qr): show what an order earns in the cart"
```

---

### Task 9: Back office — rewards, settings, returning members

**Files:**
- Create: `src/features/pos/members/RewardsSection.tsx`, `ReturningMembers.tsx` and a test for each
- Modify: `src/features/pos/members/membersApi.ts`, `membersView.ts` (+ test), `MembersPage.tsx` (+ test)

**Interfaces:**
- Consumes: `member_rewards_admin_list`, `member_rewards_save`, `member_reward_settings_set`, `member_legacy_import`, `member_legacy_stats`, `member_birthday_set`, the new `member_settings_get` keys; the menu categories list the back office already loads for the Menu pages (find its hook: `grep -rn "menu_categories" src/features --include=*.ts -l`).
- Produces in `membersApi.ts`:

```ts
export interface AdminRewardSlot { slotNo: number; label: string; capSen: number; categoryIds: string[] }
export interface AdminReward { id: string | null; name: string; kind: 'points' | 'birthday'; pointsCost: number; sortOrder: number; isActive: boolean; slots: AdminRewardSlot[] }
export type LedgerKind = 'earn' | 'refund' | 'adjust' | 'bonus' | 'redeem' | 'redeem_return' | 'expire'
export interface MemberSettings { rate: number; qrEnabled: boolean; smsDailyCap: number; smsSentToday: number; rewardsEnabled: boolean; welcomePoints: number; returningPoints: number; expiryMonths: number }
export const fetchRewards: () => Promise<AdminReward[]>
export const saveReward: (r: AdminReward) => Promise<AdminReward>
export const saveRewardSettings: (s: { rewardsEnabled: boolean; welcomePoints: number; returningPoints: number; expiryMonths: number }) => Promise<MemberSettings>
export const importReturning: (phones: string[]) => Promise<{ accepted: number; refused: number; total: number; joined: number }>
export const fetchReturningStats: () => Promise<{ total: number; joined: number }>
export const setMemberBirthday: (memberId: string, day: number | null, month: number | null) => Promise<void>
```

- [ ] **Step 1: Failing tests**

`membersView.test.ts`: `kindLabel('bonus')` → `Bonus`, `redeem` → `Reward`, `redeem_return` → `Reward returned`, `expire` → `Expired`; `rewardProblem({name: '', …})` → `Enter a name`; points 0 on a points reward → `Enter the points`; a slot with no category → `Choose at least one category`; cap `0` → `Enter an amount above RM 0.00`; a valid reward → `null`. `splitPhones('012-345 6789\n\n 0111 2345678 ,0198765432')` → three entries, blanks dropped.

`RewardsSection.test.tsx`: lists the four rewards with points and `Up to RM 18`; the birthday row has no points field and no delete; `Add reward` opens an empty form with one slot and `Add a second item`; `Save` is disabled while `rewardProblem` is not null and shows its sentence; saving calls `saveReward` with caps in sen (`18` typed → `1800`); a non-owner sees the list read-only (no `Add reward`, no `Save`).

`ReturningMembers.test.tsx`: pasting three lines and `Import` calls `importReturning` with three strings, then shows `1 added, 1 not a valid number. 1 on the list, 0 have joined.`; more than 5,000 lines → `Import at most 5,000 numbers at a time.` without a call.

`MembersPage.test.tsx`: the settings show the switch `Rewards`, `Welcome points`, `Returning member points`, `Points expire after (months)` with the note `0 = never`; saving calls `saveRewardSettings`; the member panel shows `Birthday 14 March` with `Change` for the owner only.

- [ ] **Step 2: Implement** — follow `MembersPage.tsx`'s existing settings block and `MemberPanel` for layout, confirm dialogs and owner gating (`isOwner`). Each section is its own file, rendered by `MembersPage` under the existing settings.

- [ ] **Step 3: Green and commit**

Run: `npx tsc -b && npm test && npm run build` → pass.

```bash
git add src/features/pos/members && git commit -m "feat(members): owner settings for rewards, bonuses, expiry and returning members"
```

---

### Task 10: Dev rollout and browser walk

**Files:**
- Modify: `docs/pos/2026-10-29-feedme-replacement-readiness.md` (add the prod order for Craft Rewards under its rollout section)

- [ ] **Step 1: Deploy the dev sites** — fetch and merge `origin/main` first; deploy `craft-os-dev`, `craft-pos-dev` and the QR trial site the way `docs/pos` describes for the members rollout; compare the live asset name with the local build.

- [ ] **Step 2: Turn rewards on for dev** — in the back office on dev: `Rewards` on. Confirm `dev_codes_allowed` is true on dev.

- [ ] **Step 3: Walk it in the browser** (dev codes read by SQL from `member_otps.dev_code` / `member_redemptions.dev_code`), noting each result:

1. QR page at a Demo table: cart shows `Earn about … pts`; join with a dev code → balance 30, entry `Welcome bonus`.
2. Order a drink and a cake; pay at the till with the member attached → balance rises by the amount paid.
3. Top the member up with `Adjust points` to 200. Sheet → `Use a reward` → `Any drink` → code screen counts down.
4. Till: new bill with a drink, `Member`, `Reward` → `Any drink` → type the code → grey row `Reward: Any drink −RM …`; totals drop; balance 50 on the sheet within 5 s.
5. `Remove reward` → row gone, balance 200. Apply again with a new code, then void the drink → balance 200.
6. Apply again, pay; receipt (office printer `192.168.0.32`) shows the row, `Points used 150`, `Points earned`.
7. `Send code to WhatsApp` on a bill → in log mode the code is in `member_redemptions.dev_code`; apply with it.
8. Set a birthday in the current month by SQL with `birthday_set_at` two months back → `Birthday dessert` appears; refused on a bill with only the dessert; applied with a drink on the bill.
9. Add a number to `Returning members`, join with it → 50.
10. Back-date a test member's `last_visit_at` by 13 months, run `select member_expire_points()` → entry `Points expired`.
11. Z report of the shift: `Rewards (n)` row; item discounts unchanged.
12. Offline till: `Reward` is off with `Reward needs a connection`.

- [ ] **Step 4: Write the prod order into the readiness doc and commit**

```text
Craft Rewards (after Members is live on prod): migration-2026-12-09-loyalty-rewards.sql → -print.sql →
-cron.sql → verify → member-auth deploy + MEMBER_AUTH_POS_ORIGINS=https://craft-pos.vercel.app →
back office → POS → QR. Rewards stays off until the owner has checked the rewards list (categories and
caps are seeded from category names: confirm DESSERT and French Tart exist on prod) and switched it on.
Never set dev_codes_allowed on prod.
```

```bash
git add docs/pos && git commit -m "docs(pos): Craft Rewards prod order" && git push -u origin feature/loyalty-rewards
```

---

## Order

1 → 2 → 3 → 4, then 5 → 6 → 7 → 8 → 9 one after another (they share the worktree), then 10. Tasks 5–9 need Tasks 1–2 applied on dev; Task 6 needs Task 3; Task 5's WhatsApp button needs Task 4.

## What this plan leaves to the task's implementer

The SQL core, the pure TypeScript functions, the Edge Function action and every interface are written out above. Component bodies (Tasks 5, 7, 8, 9) and the smaller SQL functions are specified by their props, rules, exact copy and test cases rather than by finished code, as this repository's earlier plans did with a brief per task; the named sibling file in each task is the pattern to copy.
