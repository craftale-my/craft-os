-- Craft Rewards (docs/superpowers/specs/2026-12-09-loyalty-rewards-design.md), part 1: rewards, the member's
-- code, applying a reward to a bill, giving it back, and the guards around a rewarded bill.
-- Run on craft-os-dev after migration-2026-11-23-members-pos.sql, then -cron.sql, then -print.sql (all three, in that
-- order). Safe to re-run. Self-check: migration-2026-12-09-loyalty-rewards-verify.sql.
--   1 tables: member_rewards, member_reward_slots, member_redemptions, member_legacy_phones; new columns on
--     order_items, member_points, members, member_settings; the ledger and item-discount checks; the seed
--   2 helpers (not callable by clients): code hash, ledger writer with a redemption, the welcome bonus,
--     what a line can take from a slot, whether a line leaves something to pay, the birthday test
--   3 pos_reward_apply (the till), member_reward_return (the one way back), pos_reward_remove
--   4 guest RPCs (anon): member_rewards_list, member_redeem_start, member_redeem_cancel
--   5 till RPCs: pos_bill_rewards, pos_reward_send; Edge Function only: member_redeem_code_set / _void
--   6 triggers: guards on a rewarded line, bill and order (merge), returns on a voided line or open bill;
--     refunds_member_points re-created so a bill's net points count its earn and refund rows only (a redeem row
--     carries the bill id). print_jobs_member_line is NOT in this file: its one definition is in
--     migration-2026-12-09-loyalty-rewards-print.sql, which runs after this file and -cron.sql
--   7 (Task 2) bonus, birthday, expiry, back office: the welcome bonus by a trigger on member_tokens; the nightly
--     member_expire_points (scheduled by migration-2026-12-09-loyalty-rewards-cron.sql); member_set_birthday (anon),
--     member_birthday_set (owner); the rewards back office and reward settings; the returning list; member_me,
--     member_ledger, member_settings_json and member_public_settings re-created from their live text
-- Every DELETE / UPDATE has a WHERE: Supabase's API role runs pg-safeupdate.
do $$ begin
  if to_regclass('public.member_points') is null then
    raise exception 'STOP: run migration-2026-11-23-members.sql first';
  end if;
  if to_regprocedure('public.pos_no_parts(uuid)') is null then
    raise exception 'STOP: run migration-2026-11-17-pos-bill-parts.sql first';
  end if;
  if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'menu_categories'
                    and column_name = 'kind') then
    raise exception 'STOP: menu_categories.kind is missing (the seed finds the drinks by it)';
  end if;
end $$;

-- ── 1 tables ──────────────────────────────────────────────────────────────────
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
  reward_name     text not null,                       -- copied when created
  points_cost     integer not null check (points_cost >= 0),   -- copied when created
  status          text not null default 'pending'
                  check (status in ('pending', 'applied', 'returned', 'cancelled', 'expired')),
  source          text not null check (source in ('sheet', 'whatsapp')),
  code_hash       text check (code_hash ~ '^[0-9a-f]{64}$'),   -- member_code_hash(member, code); null until a WhatsApp code is set
  code_expires_at timestamptz,
  attempts        integer not null default 0,
  dev_code        text,                                 -- dev 'log' mode only (member_settings.dev_codes_allowed)
  bill_id         uuid references bills(id),            -- set when applied
  branch_id       uuid,
  applied_by      uuid,
  applied_at      timestamptz,
  returned_by     uuid,
  returned_at     timestamptz,
  birthday_year   integer,                              -- the birthday dessert: the calendar year it was used for
  created_at      timestamptz not null default now()
);
create index if not exists member_redemptions_member on member_redemptions(member_id, created_at desc);
create index if not exists member_redemptions_bill on member_redemptions(bill_id) where bill_id is not null;
create unique index if not exists member_redemptions_birthday_once
  on member_redemptions(member_id, birthday_year) where status = 'applied' and birthday_year is not null;

-- the returning-member list (a Feedme member export, loaded by the owner): a bigger welcome bonus (Task 2)
create table if not exists member_legacy_phones (
  phone    text primary key check (phone ~ '^\+601(1[0-9]{8}|[02-9][0-9]{7})$'),
  added_at timestamptz not null default now()
);

do $$ declare t text; begin
  foreach t in array array['member_rewards','member_reward_slots','member_redemptions','member_legacy_phones'] loop
    execute format('alter table %I enable row level security', t);       -- no policies: functions only
    execute format('revoke all on %I from public, anon, authenticated', t);
  end loop;
end $$;

alter table order_items   add column if not exists reward_redemption_id uuid references member_redemptions(id);
create index if not exists order_items_reward_redemption on order_items(reward_redemption_id) where reward_redemption_id is not null;
alter table member_points add column if not exists redemption_id uuid references member_redemptions(id);
alter table members add column if not exists birthday_month  integer check (birthday_month between 1 and 12);
alter table members add column if not exists birthday_day    integer check (birthday_day between 1 and 31);
alter table members add column if not exists birthday_set_at timestamptz;
alter table members add column if not exists welcome_at      timestamptz;
alter table member_settings add column if not exists rewards_enabled  boolean not null default false;
alter table member_settings add column if not exists welcome_points   integer not null default 30  check (welcome_points between 0 and 10000);
alter table member_settings add column if not exists returning_points integer not null default 50  check (returning_points between 0 and 10000);
alter table member_settings add column if not exists expiry_months    integer not null default 12  check (expiry_months between 0 and 120);

-- the ledger's kinds and shapes (the members migration named its inline kind check member_points_kind_check);
-- replaced only while they still lack the new kinds, so a re-run does not re-check the whole ledger
do $$
begin
  if not exists (select 1 from pg_constraint where conrelid = 'member_points'::regclass and conname = 'member_points_kind_check'
                    and pg_get_constraintdef(oid) like '%redeem_return%') then
    alter table member_points drop constraint if exists member_points_kind_check;
    alter table member_points add constraint member_points_kind_check
      check (kind in ('earn', 'refund', 'adjust', 'bonus', 'redeem', 'redeem_return', 'expire'));
  end if;
  if not exists (select 1 from pg_constraint where conrelid = 'member_points'::regclass and conname = 'member_points_shape'
                    and pg_get_constraintdef(oid) like '%redeem_return%') then
    alter table member_points drop constraint if exists member_points_shape;
    alter table member_points add constraint member_points_shape check (
      (kind = 'earn'   and bill_id is not null and points > 0 and rate is not null) or
      (kind = 'refund' and bill_id is not null and refund_id is not null and points < 0) or
      (kind = 'adjust' and bill_id is null and reason is not null and staff_id is not null) or
      (kind = 'bonus'  and points > 0 and reason in ('welcome', 'returning')) or
      (kind = 'redeem' and points < 0 and redemption_id is not null) or
      (kind = 'redeem_return' and points > 0 and redemption_id is not null) or
      (kind = 'expire' and points < 0));
  end if;
end $$;
create unique index if not exists member_points_one_redeem on member_points(redemption_id) where kind = 'redeem';
create unique index if not exists member_points_one_return on member_points(redemption_id) where kind = 'redeem_return';

-- A reward's discount has no supervisor: approved_by may be null only with reward_redemption_id (kind 'amount',
-- discount_by and discount_at still required). The middle branch is the live definition's second branch
-- (migration-2026-10-30-pos-discounts.sql), unchanged. Replaced once.
do $$
begin
  if not exists (select 1 from pg_constraint where conrelid = 'order_items'::regclass and conname = 'order_items_discount_check'
                    and pg_get_constraintdef(oid) like '%reward_redemption_id%') then
    alter table order_items drop constraint if exists order_items_discount_check;
    alter table order_items add constraint order_items_discount_check check (
         (discount_kind is null and discount_value is null and discount_reason is null
          and discount_approved_by is null and discount_by is null and discount_at is null
          and reward_redemption_id is null)
      or (reward_redemption_id is null
          and discount_approved_by is not null and discount_by is not null and discount_at is not null
          and ((discount_kind = 'amount' and discount_value > 0)
               or (discount_kind = 'percent' and (discount_value >= 100 and discount_value <= 10000) and (discount_value % 100) = 0)))
      or (reward_redemption_id is not null and discount_kind = 'amount' and discount_value > 0
          and discount_approved_by is null and discount_by is not null and discount_at is not null));
  end if;
end $$;

-- the seed: drinks = every active category of kind 'drink', cakes = DESSERT and French Tart. Each part on its own and
-- idempotent: the birthday dessert whenever no reward of kind 'birthday' exists (it needs the cakes); the three points
-- rewards only while the table holds no points reward (they need the drinks, and Drink + cake the cakes too). Whatever
-- is skipped is named in a notice. A function (internal) so the verify can prove a re-run restores a missing row.
create or replace function member_rewards_seed() returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_drinks uuid[] := (select array_agg(id) from menu_categories where kind = 'drink' and is_active);
  v_cakes  uuid[] := (select array_agg(id) from menu_categories where name in ('DESSERT', 'French Tart') and is_active);
  v_id uuid;
begin
  if v_drinks is null then
    raise notice 'seed: no active category of kind ''drink'' (the drink rewards are not seeded)';
  end if;
  if v_cakes is null then
    raise notice 'seed: no active category DESSERT or French Tart (the birthday dessert and Drink + cake are not seeded)';
  elsif (select count(*) from menu_categories where name in ('DESSERT', 'French Tart') and is_active) < 2 then
    raise notice 'seed: % is missing; the cake slots take only %',
      (select string_agg(n, ', ') from unnest(array['DESSERT', 'French Tart']) n
        where not exists (select 1 from menu_categories where name = n and is_active)),
      (select string_agg(name, ', ') from menu_categories where name in ('DESSERT', 'French Tart') and is_active);
  end if;

  if not exists (select 1 from member_rewards where kind = 'birthday') and v_cakes is not null then
    insert into member_rewards(name, kind, points_cost, sort_order) values ('Birthday dessert', 'birthday', 0, 0) returning id into v_id;
    insert into member_reward_slots values (v_id, 1, 'Dessert', 1800, v_cakes);
  end if;

  if exists (select 1 from member_rewards where kind = 'points') or v_drinks is null then return; end if;
  insert into member_rewards(name, points_cost, sort_order) values ('RM 3 off a drink', 50, 1) returning id into v_id;
  insert into member_reward_slots values (v_id, 1, 'Drink', 300, v_drinks);
  insert into member_rewards(name, points_cost, sort_order) values ('Any drink', 150, 2) returning id into v_id;
  insert into member_reward_slots values (v_id, 1, 'Drink', 1800, v_drinks);
  if v_cakes is not null then
    insert into member_rewards(name, points_cost, sort_order) values ('Drink + cake', 300, 3) returning id into v_id;
    insert into member_reward_slots values (v_id, 1, 'Drink', 1800, v_drinks), (v_id, 2, 'Cake', 1800, v_cakes);
  end if;
end $$;
revoke all on function member_rewards_seed() from public, anon, authenticated;
select member_rewards_seed();

-- ── 2 helpers ─────────────────────────────────────────────────────────────────
-- A code is stored hashed with its member: six digits need not be unique across members.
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

-- The welcome bonus: once per member, at the first confirmation (a sign-in token, or a WhatsApp code applied at the
-- till), when rewards are on. 'returning' points for a number on the returning list, else 'welcome' points; a 0 amount
-- writes no row but still marks the member welcomed.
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


-- what one unit of a line can take from a slot: 0 = not eligible
create or replace function member_slot_off(p_item order_items, p_slot member_reward_slots) returns integer
language sql stable security definer set search_path = public, pg_temp as $$
  select case
    when p_item.voided_at is not null or p_item.discount_kind is not null
      or coalesce(p_item.catalog_discount_bp, 0) > 0 or p_item.reward_redemption_id is not null then 0
    when not exists (select 1 from menu_products p where p.id = p_item.product_id
                        and p.category_id = any (p_slot.category_ids)) then 0
    else least(p_slot.cap_sen, p_item.unit_price_sen) end
$$;
revoke all on function member_slot_off(order_items, member_reward_slots) from public, anon, authenticated;

-- "Any purchase" (spec §4) = a line that leaves something to pay: live, holding no reward, priced above 0, not fully
-- taken by a catalog discount (Staff Meal), and with no item discount or one that leaves part of the line (a percent
-- below 100%, an amount below the line after its catalog discount). A bill discount is not looked at.
create or replace function member_line_pays(p_item order_items) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select p_item.voided_at is null and p_item.reward_redemption_id is null and p_item.unit_price_sen > 0
     and coalesce(p_item.catalog_discount_bp, 0) < 10000
     and (p_item.discount_kind is null
          or (p_item.discount_kind = 'percent' and p_item.discount_value < 10000)
          or (p_item.discount_kind = 'amount' and p_item.discount_value <
                p_item.unit_price_sen * p_item.qty
                - round(p_item.unit_price_sen * p_item.qty * coalesce(p_item.catalog_discount_bp, 0) / 10000.0)))
$$;
revoke all on function member_line_pays(order_items) from public, anon, authenticated;

-- The birthday dessert is due through the birthday month (Malaysia time), except in the year the birthday was
-- entered during its own month. Whether it was used this year is asked separately.
create or replace function member_birthday_due(p_member members) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(p_member.birthday_month = extract(month from now() at time zone 'Asia/Kuala_Lumpur')::integer
    and not coalesce(extract(year from p_member.birthday_set_at at time zone 'Asia/Kuala_Lumpur')::integer
                       = extract(year from now() at time zone 'Asia/Kuala_Lumpur')::integer
                     and extract(month from p_member.birthday_set_at at time zone 'Asia/Kuala_Lumpur')::integer
                       = p_member.birthday_month, false), false)
$$;
revoke all on function member_birthday_due(members) from public, anon, authenticated;

-- ── 3 apply, return, remove ───────────────────────────────────────────────────
-- The till applies a reward with the member's code. One transaction: the bill is locked, then the member (the
-- order checkout uses). p_item_ids[n] is the line for slot n. {ok: true, points} or {ok: false, error}.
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

  -- the member's newest pending code (only the newest counts), and it must be for this reward
  select * into v_red from member_redemptions
   where member_id = v_m.id and status = 'pending' and code_hash is not null
   order by created_at desc limit 1 for update;
  if not found or v_red.reward_id <> v_rw.id then
    -- a usable code for another reward: the right code names its reward (no try counted); any other code counts a
    -- try on it exactly as below, so no code is ever compared without a miss being counted
    if found and v_red.attempts < 5 and v_red.code_expires_at > now() then
      if v_red.code_hash = member_code_hash(v_m.id, coalesce(p_code, '')) then
        return v_no || jsonb_build_object('error', 'That code is for ' || v_red.reward_name || '. Pick that reward.');
      end if;
      update member_redemptions set attempts = attempts + 1 where id = v_red.id;
      return v_no || jsonb_build_object('error', case when v_red.attempts + 1 >= 5
        then 'Ask the member for a new code.' else 'That code is not right.' end);
    end if;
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

  -- a code that came by WhatsApp is the member's first confirmation (the welcome bonus comes before the balance check)
  if v_red.source = 'whatsapp' then
    perform member_welcome(v_m.id);
    select * into v_m from members where id = v_m.id;
  end if;
  if v_m.points < v_red.points_cost then return v_no || jsonb_build_object('error', 'Not enough points.'); end if;

  if v_rw.kind = 'birthday' then
    if not member_birthday_due(v_m) then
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
  -- the birthday dessert needs another line with something to pay: when it is applied, and when a points reward
  -- joins a bill that already holds it
  if (v_rw.kind = 'birthday'
      or exists (select 1 from member_redemptions r join member_rewards w on w.id = r.reward_id
                  where r.bill_id = v_bill.id and r.status = 'applied' and w.kind = 'birthday'))
     and not exists (select 1 from order_items oi where oi.bill_id = v_bill.id
                        and oi.id <> all (p_item_ids) and member_line_pays(oi)) then
    return v_no || jsonb_build_object('error', 'The birthday dessert comes with any purchase.');
  end if;

  perform set_config('craft.reward_write', '1', true);       -- lets the guard trigger through (section 6)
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
  update bills set updated_at = now() where id = v_bill.id;   -- a bills event, so other tablets hear of it
  return jsonb_build_object('ok', true, 'points', v_bal);
end $$;
revoke all on function pos_reward_apply(uuid, uuid, uuid[], text) from public, anon;
grant execute on function pos_reward_apply(uuid, uuid, uuid[], text) to authenticated;

-- Gives a reward back: clears every line of it, returns the points once. Idempotent on the status.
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

-- The till takes a reward off an open bill. {ok: true, points} (the member's balance); a retry is ok.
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

-- ── 4 guest RPCs (anon) ───────────────────────────────────────────────────────
-- The member sheet's rewards: null for a dead token, else {enabled, points, rewards: [{id, name, kind, pointsCost,
-- ready, missing, slots: [{slotNo, label, capSen}]}], birthday: {set, day, month, due, used}, next: {name, missing}
-- | null}. The birthday reward is listed only when it is due and not used this year. Not STABLE: the token is stamped.
create or replace function member_rewards_list(p_token text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_m    members;
  v_due  boolean;
  v_used boolean;
begin
  v_m := member_by_token(p_token);
  if v_m.id is null then return null; end if;
  v_due := member_birthday_due(v_m);
  v_used := exists (select 1 from member_redemptions where member_id = v_m.id and status = 'applied'
                       and birthday_year = extract(year from now() at time zone 'Asia/Kuala_Lumpur')::integer);
  return jsonb_build_object(
    'enabled', coalesce((select rewards_enabled from member_settings where id), false),
    'points', v_m.points,
    'rewards', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', w.id, 'name', w.name, 'kind', w.kind, 'pointsCost', w.points_cost,
               'ready', v_m.points >= w.points_cost, 'missing', greatest(w.points_cost - v_m.points, 0),
               'slots', coalesce((select jsonb_agg(jsonb_build_object('slotNo', s.slot_no, 'label', s.label, 'capSen', s.cap_sen)
                                                   order by s.slot_no)
                                    from member_reward_slots s where s.reward_id = w.id), '[]'::jsonb))
             order by w.sort_order, w.points_cost, w.id)
        from member_rewards w
       where w.is_active and (w.kind = 'points' or (v_due and not v_used))), '[]'::jsonb),
    'birthday', jsonb_build_object('set', v_m.birthday_month is not null, 'day', v_m.birthday_day, 'month', v_m.birthday_month,
                                   'due', v_due, 'used', v_used),
    'next', (select jsonb_build_object('name', w.name, 'missing', w.points_cost - v_m.points)
               from member_rewards w
              where w.is_active and w.kind = 'points' and w.points_cost > v_m.points
              order by w.points_cost, w.sort_order, w.id limit 1));
end $$;
revoke all on function member_rewards_list(text) from public;
grant execute on function member_rewards_list(text) to anon, authenticated;

-- The member asks for a code on their sheet: {ok: true, code, expiresAt, rewardName, pointsCost} (the plain code is
-- returned this once) or {ok: false, reason: off | not_enough | unknown_reward | not_due}; null for a dead token.
-- The member's other pending codes are cancelled. No points move.
create or replace function member_redeem_start(p_token text, p_reward_id uuid) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_m    members;
  v_rw   member_rewards;
  v_code text;
  v_exp  timestamptz := now() + interval '5 minutes';
begin
  v_m := member_by_token(p_token);
  if v_m.id is null then return null; end if;
  if not coalesce((select rewards_enabled from member_settings where id), false) then
    return jsonb_build_object('ok', false, 'reason', 'off');
  end if;
  select * into v_rw from member_rewards where id = p_reward_id and is_active;
  if not found then return jsonb_build_object('ok', false, 'reason', 'unknown_reward'); end if;
  select * into v_m from members where id = v_m.id for update;            -- one start at a time per member
  if v_rw.kind = 'birthday' and (not member_birthday_due(v_m) or exists (
       select 1 from member_redemptions where member_id = v_m.id and status = 'applied'
          and birthday_year = extract(year from now() at time zone 'Asia/Kuala_Lumpur')::integer)) then
    return jsonb_build_object('ok', false, 'reason', 'not_due');
  end if;
  if v_m.points < v_rw.points_cost then return jsonb_build_object('ok', false, 'reason', 'not_enough'); end if;
  update member_redemptions set status = 'cancelled' where member_id = v_m.id and status = 'pending';
  v_code := lpad((('x' || encode(extensions.gen_random_bytes(4), 'hex'))::bit(32)::bigint % 1000000)::text, 6, '0');
  insert into member_redemptions(member_id, reward_id, reward_name, points_cost, source, code_hash, code_expires_at)
  values (v_m.id, v_rw.id, v_rw.name, v_rw.points_cost, 'sheet', member_code_hash(v_m.id, v_code), v_exp);
  return jsonb_build_object('ok', true, 'code', v_code, 'expiresAt', v_exp, 'rewardName', v_rw.name, 'pointsCost', v_rw.points_cost);
end $$;
revoke all on function member_redeem_start(text, uuid) from public;
grant execute on function member_redeem_start(text, uuid) to anon, authenticated;

-- The member's Cancel on the code screen: every pending code of the member goes.
create or replace function member_redeem_cancel(p_token text) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_m members;
begin
  v_m := member_by_token(p_token);
  if v_m.id is null then return; end if;
  update member_redemptions set status = 'cancelled' where member_id = v_m.id and status = 'pending';
end $$;
revoke all on function member_redeem_cancel(text) from public;
grant execute on function member_redeem_cancel(text) to anon, authenticated;

-- ── 5 till RPCs and the Edge Function's ───────────────────────────────────────
-- The Reward dialog's data. A till's staff session, the bill at the device's outlet, any status.
-- {enabled, member: {memberId, phone, points} | null, applied: [{redemptionId, rewardId, rewardName, kind, pointsCost,
-- amountSen}], rewards: [{id, name, kind, pointsCost, ready, missing, slots: [{slotNo, label, capSen, lines: [{itemId,
-- name, unitPriceSen, offSen}]}]}]}. The birthday reward is listed only for a member it is due to and not yet used.
create or replace function pos_bill_rewards(p_bill_id uuid) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_ctx  record;
  v_bill bills;
  v_m    members;
  v_pts  integer;
  v_bday boolean := false;
begin
  select * into v_ctx from pos_ctx();
  select * into v_bill from bills where id = p_bill_id and branch_id = v_ctx.branch_id;
  if not found then raise exception 'Bill not found'; end if;
  if v_bill.member_id is not null then
    select * into v_m from members where id = v_bill.member_id and deleted_at is null;
  end if;
  v_pts := coalesce(v_m.points, 0);
  if v_m.id is not null then
    v_bday := member_birthday_due(v_m) and not exists (
      select 1 from member_redemptions where member_id = v_m.id and status = 'applied'
         and birthday_year = extract(year from now() at time zone 'Asia/Kuala_Lumpur')::integer);
  end if;
  return jsonb_build_object(
    'enabled', coalesce((select rewards_enabled from member_settings where id), false),
    'member', case when v_m.id is not null
                   then jsonb_build_object('memberId', v_m.id, 'phone', v_m.phone, 'points', v_m.points) end,
    'applied', coalesce((
      select jsonb_agg(jsonb_build_object(
               'redemptionId', r.id, 'rewardId', r.reward_id, 'rewardName', r.reward_name, 'kind', w.kind,
               'pointsCost', r.points_cost,
               'amountSen', coalesce((select sum(oi.discount_value) from order_items oi where oi.reward_redemption_id = r.id), 0))
             order by r.applied_at, r.id)
        from member_redemptions r join member_rewards w on w.id = r.reward_id
       where r.bill_id = v_bill.id and r.status = 'applied'), '[]'::jsonb),
    'rewards', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', w.id, 'name', w.name, 'kind', w.kind, 'pointsCost', w.points_cost,
               'ready', v_m.id is not null and v_pts >= w.points_cost, 'missing', greatest(w.points_cost - v_pts, 0),
               'slots', coalesce((
                 select jsonb_agg(jsonb_build_object(
                          'slotNo', s.slot_no, 'label', s.label, 'capSen', s.cap_sen,
                          'lines', coalesce((
                            select jsonb_agg(jsonb_build_object('itemId', x.id, 'name', x.name_snapshot,
                                                                'unitPriceSen', x.unit_price_sen, 'offSen', x.off)
                                             order by x.placed_at, x.id)
                              from (select oi.id, oi.name_snapshot, oi.unit_price_sen, o.placed_at, member_slot_off(oi, s) as off
                                      from order_items oi left join orders o on o.id = oi.order_id
                                     where oi.bill_id = v_bill.id) x
                             where x.off > 0), '[]'::jsonb))
                        order by s.slot_no)
                   from member_reward_slots s where s.reward_id = w.id), '[]'::jsonb))
             order by w.sort_order, w.points_cost, w.id)
        from member_rewards w
       where w.is_active and (w.kind = 'points' or v_bday)), '[]'::jsonb));
end $$;
revoke all on function pos_bill_rewards(uuid) from public, anon;
grant execute on function pos_bill_rewards(uuid) to authenticated;

-- The till's "Send code to WhatsApp": a pending WhatsApp redemption with no code yet, for the Edge Function to give
-- a code and send. 3 per member per 15 minutes. {ok: true, redemptionId} or {ok: false, error}.
create or replace function pos_reward_send(p_bill_id uuid, p_reward_id uuid) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_ctx  record;
  v_bill bills;
  v_m    members;
  v_rw   member_rewards;
  v_id   uuid;
  v_no   constant jsonb := jsonb_build_object('ok', false);
begin
  select * into v_ctx from pos_ctx();
  select * into v_bill from bills where id = p_bill_id and branch_id = v_ctx.branch_id for update;
  if not found then raise exception 'Bill not found'; end if;
  if v_bill.status <> 'open' then raise exception 'A reward can only be used on an open bill.'; end if;
  if v_bill.member_id is null then return v_no || jsonb_build_object('error', 'Add the member first.'); end if;
  select * into v_m from members where id = v_bill.member_id and deleted_at is null for update;
  if not found then return v_no || jsonb_build_object('error', 'Add the member first.'); end if;
  if not coalesce((select rewards_enabled from member_settings where id), false) then
    return v_no || jsonb_build_object('error', 'Rewards are switched off.');
  end if;
  select * into v_rw from member_rewards where id = p_reward_id and is_active;
  if not found then return v_no || jsonb_build_object('error', 'That reward is not available.'); end if;
  if (select count(*) from member_redemptions where member_id = v_m.id and source = 'whatsapp'
         and created_at > now() - interval '15 minutes') > 2 then
    return v_no || jsonb_build_object('error', 'Too many codes. Try again in a few minutes.');
  end if;
  update member_redemptions set status = 'cancelled' where member_id = v_m.id and status = 'pending';
  insert into member_redemptions(member_id, reward_id, reward_name, points_cost, source)
  values (v_m.id, v_rw.id, v_rw.name, v_rw.points_cost, 'whatsapp')
  returning id into v_id;
  return jsonb_build_object('ok', true, 'redemptionId', v_id);
end $$;
revoke all on function pos_reward_send(uuid, uuid) from public, anon;
grant execute on function pos_reward_send(uuid, uuid) to authenticated;

-- Edge Function only: the code for a WhatsApp redemption (6 digits, made by the function). The id is the
-- permission: only a pending WhatsApp redemption without a code, created in the last 2 minutes, of a live member
-- takes one; else {status: 'gone'}. Codes today (Malaysia day: sign-in codes plus WhatsApp redemption codes) at the
-- daily cap → {status: 'cap'}, nothing stored. Else the code is stored for 5 minutes → {status: 'ok', phone}.
-- The plain code goes to dev_code only when p_keep_dev and member_settings.dev_codes_allowed.
create or replace function member_redeem_code_set(p_redemption_id uuid, p_code text, p_keep_dev boolean) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_red   member_redemptions;
  v_set   member_settings;
  v_phone text;
  v_day   timestamptz := date_trunc('day', now() at time zone 'Asia/Kuala_Lumpur') at time zone 'Asia/Kuala_Lumpur';
begin
  if p_code is null or p_code !~ '^[0-9]{6}$' then raise exception 'Invalid code'; end if;
  -- the same lock as member_otp_request: the day's count and the write cannot race a sign-in code
  perform pg_advisory_xact_lock(hashtextextended('member_otp_request', 0));
  select * into v_red from member_redemptions
   where id = p_redemption_id and status = 'pending' and source = 'whatsapp' and code_hash is null
     and created_at > now() - interval '2 minutes'
   for update;
  if not found then return jsonb_build_object('status', 'gone'); end if;
  select phone into v_phone from members where id = v_red.member_id and deleted_at is null;
  if v_phone is null then return jsonb_build_object('status', 'gone'); end if;
  select * into v_set from member_settings where id;
  if (select count(*) from member_otps where created_at >= v_day)
     + (select count(*) from member_redemptions where source = 'whatsapp' and code_hash is not null and created_at >= v_day)
     >= v_set.sms_daily_cap then
    return jsonb_build_object('status', 'cap');
  end if;
  update member_redemptions
     set code_hash = member_code_hash(v_red.member_id, p_code), code_expires_at = now() + interval '5 minutes',
         dev_code = case when coalesce(p_keep_dev, false) and coalesce(v_set.dev_codes_allowed, false) then p_code end
   where id = v_red.id;
  return jsonb_build_object('status', 'ok', 'phone', v_phone);
end $$;
revoke all on function member_redeem_code_set(uuid, text, boolean) from public, anon, authenticated;
grant execute on function member_redeem_code_set(uuid, text, boolean) to service_role;

-- Edge Function only: the WhatsApp send failed, so the code can never be used.
create or replace function member_redeem_code_void(p_redemption_id uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  update member_redemptions set status = 'cancelled' where id = p_redemption_id and status = 'pending';
end $$;
revoke all on function member_redeem_code_void(uuid) from public, anon, authenticated;
grant execute on function member_redeem_code_void(uuid) to service_role;

-- ── 6 triggers ────────────────────────────────────────────────────────────────
-- A rewarded line: its discount, its reward and its bill change only through the reward functions (the
-- transaction-local flag craft.reward_write, set and cleared around their own writes). A new line split off a
-- rewarded one (part of it moved to another bill) is refused too, before the discount check sees it.
create or replace function order_items_reward_guard() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if coalesce(current_setting('craft.reward_write', true), '') = '1' then return new; end if;
  if tg_op = 'INSERT' then
    if new.reward_redemption_id is not null then raise exception 'A reward is set by pos_reward_apply only'; end if;
    if new.split_from_item is not null
       and exists (select 1 from order_items where id = new.split_from_item and reward_redemption_id is not null) then
      raise exception 'This item has a reward. Remove the reward first.';
    end if;
    return new;
  end if;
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
create trigger order_items_reward_guard before insert or update on order_items
  for each row execute function order_items_reward_guard();

-- a voided line gives its reward back (from all its lines). It fires while void_order_item / void_bill hold the
-- bill lock; member_reward_return then locks the member: the bill-then-member order.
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

-- a bill that holds a reward keeps its member, is not merged into another bill and is not split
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

-- a voided open bill gives its rewards back
create or replace function bills_reward_void() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare r record;
begin
  if new.status = 'voided' and old.status = 'open' then
    for r in select id from member_redemptions where bill_id = new.id and status = 'applied' order by id loop
      perform member_reward_return(r.id, new.closed_by);
    end loop;
  end if;
  return null;
end $$;
revoke all on function bills_reward_void() from public, anon, authenticated;
drop trigger if exists bills_reward_void on bills;
create trigger bills_reward_void after update of status on bills for each row execute function bills_reward_void();

-- merge_bills moves the bill's orders before its lines: a bill that holds a reward is refused here, with the
-- merge sentence (only merge_bills moves orders between bills)
create or replace function orders_reward_guard() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if new.bill_id is distinct from old.bill_id
     and exists (select 1 from member_redemptions where bill_id = old.bill_id and status = 'applied') then
    raise exception 'Remove the reward before merging';
  end if;
  return new;
end $$;
revoke all on function orders_reward_guard() from public, anon, authenticated;
drop trigger if exists orders_reward_guard on orders;
create trigger orders_reward_guard before update of bill_id on orders
  for each row execute function orders_reward_guard();

-- print_jobs_member_line (the receipt's member lines) is re-created only in migration-2026-12-09-loyalty-rewards-print.sql,
-- which runs after this file: its net points count the earn and refund rows only, and it adds pointsUsed.

-- Re-created from migration-2026-11-23-members.sql with one change: the bill's net (what it still holds) counts its
-- earn and refund rows only. A redeem row now carries the bill id too, and a refund after payment never returns the
-- points used (spec §4), so it must not lower the net the refund takes back from.
create or replace function refunds_member_points() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_earn     member_points;
  v_total    integer;
  v_refunded bigint;
  v_target   integer;
  v_net      integer;
  v_bal      integer;
  v_take     integer;
begin
  select * into v_earn from member_points where bill_id = new.bill_id and kind = 'earn';
  if not found then return null; end if;
  select points into v_bal from members where id = v_earn.member_id for update;
  select total_sen into v_total from bills where id = new.bill_id;
  select coalesce(sum(amount_sen), 0) into v_refunded from refunds where bill_id = new.bill_id;   -- this one included
  v_target := greatest(floor((coalesce(v_total, 0) - v_refunded) / 100.0 * v_earn.rate)::integer, 0);
  select coalesce(sum(points), 0) into v_net from member_points where bill_id = new.bill_id and kind in ('earn', 'refund');
  v_take := least(v_net - v_target, v_bal);
  if v_take > 0 then
    perform member_points_add(v_earn.member_id, 'refund', -v_take, new.bill_id, new.id, null, null, null);
  end if;
  return null;
end $$;
revoke all on function refunds_member_points() from public, anon, authenticated;

-- ── bonus, birthday, expiry, back office ──────────────────────────────────────
-- A token is written only by member_otp_verify (a confirmed sign-in). The sign-in never fails because of the bonus.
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

-- The nightly job (pg_cron, -cron.sql): pending codes past their time become 'expired' (a WhatsApp row that never got
-- a code: 2 minutes), whether rewards are on or off; then, only while rewards are on, a member with points whose
-- latest credit (the newest ledger row with points > 0: earn, bonus, a positive adjust, redeem_return; joining, if
-- none) is more than expiry_months old gets one 'expire' row to zero. expiry_months 0 = never. Returns how many members expired.
create or replace function member_expire_points() returns integer
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_months integer; v_n integer := 0; r record;
begin
  update member_redemptions set status = 'expired'
   where status = 'pending' and coalesce(code_expires_at, created_at + interval '2 minutes') < now();
  -- points expire only while the programme is on (it is not announced to guests until the owner switches it on)
  if not coalesce((select rewards_enabled from member_settings where id), false) then return 0; end if;
  select expiry_months into v_months from member_settings where id;
  if coalesce(v_months, 0) = 0 then return 0; end if;
  for r in select id, points from members
            where deleted_at is null and points > 0
              and coalesce((select max(p.created_at) from member_points p where p.member_id = members.id and p.points > 0),
                           joined_at) < now() - make_interval(months => v_months)
            for update skip locked loop
    perform member_points_add_r(r.id, 'expire', -r.points, null, null, null, null);
    v_n := v_n + 1;
  end loop;
  return v_n;
end $$;
revoke all on function member_expire_points() from public, anon, authenticated;
grant execute on function member_expire_points() to service_role;

-- The member sheet's birthday, once: {ok: true} | {ok: false, reason: 'already_set' | 'invalid'}; null for a dead
-- token. Any real day of a leap year is a date (29 Feb included).
create or replace function member_set_birthday(p_token text, p_day integer, p_month integer) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_m members;
  v_n integer;
begin
  v_m := member_by_token(p_token);
  if v_m.id is null then return null; end if;
  begin
    if make_date(2024, p_month, p_day) is null then return jsonb_build_object('ok', false, 'reason', 'invalid'); end if;
  exception when others then
    return jsonb_build_object('ok', false, 'reason', 'invalid');
  end;
  update members set birthday_day = p_day, birthday_month = p_month, birthday_set_at = now()
   where id = v_m.id and birthday_set_at is null;
  get diagnostics v_n = row_count;
  if v_n = 0 then return jsonb_build_object('ok', false, 'reason', 'already_set'); end if;
  return jsonb_build_object('ok', true);
end $$;
revoke all on function member_set_birthday(text, integer, integer) from public;
grant execute on function member_set_birthday(text, integer, integer) to anon, authenticated;

-- The owner changes a member's birthday (both null clears it, and the member may set it again). A change counts as
-- set a year ago, so the dessert is due this year in that month.
create or replace function member_birthday_set(p_member_id uuid, p_day integer, p_month integer) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_ok boolean;
begin
  perform member_require_owner();
  if not exists (select 1 from members where id = p_member_id and deleted_at is null) then
    raise exception 'Member not found';
  end if;
  if p_day is null and p_month is null then
    update members set birthday_day = null, birthday_month = null, birthday_set_at = null where id = p_member_id;
    return;
  end if;
  begin
    v_ok := make_date(2024, p_month, p_day) is not null;
  exception when others then
    v_ok := false;
  end;
  if not coalesce(v_ok, false) then raise exception 'That birthday is not a real date.'; end if;
  update members set birthday_day = p_day, birthday_month = p_month, birthday_set_at = now() - interval '1 year'
   where id = p_member_id;
end $$;
revoke all on function member_birthday_set(uuid, integer, integer) from public, anon;
grant execute on function member_birthday_set(uuid, integer, integer) to authenticated;

-- The rewards in the back office's shape: [{id, name, kind, pointsCost, sortOrder, isActive, slots: [{slotNo, label,
-- capSen, categoryIds}]}], every reward (p_id null) or one. Internal.
create or replace function member_rewards_json(p_id uuid) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', w.id, 'name', w.name, 'kind', w.kind, 'pointsCost', w.points_cost, 'sortOrder', w.sort_order,
           'isActive', w.is_active,
           'slots', coalesce((select jsonb_agg(jsonb_build_object('slotNo', s.slot_no, 'label', s.label, 'capSen', s.cap_sen,
                                                                  'categoryIds', to_jsonb(s.category_ids)) order by s.slot_no)
                                from member_reward_slots s where s.reward_id = w.id), '[]'::jsonb))
         order by w.sort_order, w.points_cost, w.id), '[]'::jsonb)
    from member_rewards w
   where p_id is null or w.id = p_id
$$;
revoke all on function member_rewards_json(uuid) from public, anon, authenticated;

-- The back office's rewards list (active and inactive).
create or replace function member_rewards_admin_list() returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  perform member_require_back_office();
  return member_rewards_json(null);
end $$;
revoke all on function member_rewards_admin_list() from public, anon;
grant execute on function member_rewards_admin_list() to authenticated;

-- The owner saves one reward (the admin list's shape); id null inserts a points reward. The birthday reward is edited
-- and switched on or off here, never added (its points stay 0, it has one item); no reward is deleted. The slots are
-- replaced. Points and caps at most 100000. A field of the wrong type (an id that is not a uuid, a number that is not
-- a whole number, categoryIds that is not an array, isActive that is not true/false) raises one plain sentence.
-- Returns the saved reward.
create or replace function member_rewards_save(p_reward jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_id    uuid;
  v_old   member_rewards;
  v_kind  text;
  v_name  text;
  v_cost  numeric;
  v_sort  integer;
  v_on    boolean;
  v_slots jsonb;
  v_nos   integer[];
  s       jsonb;
  v_cap   numeric;
  v_cats  uuid[];
  c_bad   constant text := 'That reward could not be saved. Check the fields and try again.';
begin
  perform member_require_owner();
  -- the shape first: a field of the wrong type is one plain sentence, never a raw cast error
  begin
    if jsonb_typeof(p_reward) is distinct from 'object' then raise exception using message = c_bad; end if;
    v_id := nullif(p_reward->>'id', '')::uuid;
    v_kind := p_reward->>'kind';
    v_name := btrim(coalesce(p_reward->>'name', ''));
    v_cost := (p_reward->>'pointsCost')::numeric;
    v_sort := (p_reward->>'sortOrder')::integer;
    if coalesce(jsonb_typeof(p_reward->'isActive'), 'null') not in ('boolean', 'null') then
      raise exception using message = c_bad;
    end if;
    v_on := (p_reward->>'isActive')::boolean;
    v_slots := coalesce(p_reward->'slots', '[]'::jsonb);
    if jsonb_typeof(v_slots) <> 'array' then raise exception using message = c_bad; end if;
    for s in select x from jsonb_array_elements(v_slots) x loop
      if jsonb_typeof(s) <> 'object' or jsonb_typeof(coalesce(s->'categoryIds', '[]'::jsonb)) <> 'array' then
        raise exception using message = c_bad;
      end if;
      perform (s->>'slotNo')::integer, (s->>'capSen')::numeric,
              array(select c::uuid from jsonb_array_elements_text(coalesce(s->'categoryIds', '[]'::jsonb)) c);
    end loop;
  exception when others then
    raise exception using message = c_bad;
  end;

  if v_id is not null then
    select * into v_old from member_rewards where id = v_id for update;
    if not found then raise exception 'Reward not found'; end if;
    if coalesce(v_kind, v_old.kind) <> v_old.kind then raise exception 'The kind of a reward cannot change.'; end if;
    v_kind := v_old.kind;
  else
    v_kind := coalesce(v_kind, 'points');
    if v_kind = 'birthday' then raise exception 'The birthday reward cannot be added.'; end if;
    if v_kind <> 'points' then raise exception using message = c_bad; end if;
  end if;
  if length(v_name) not between 1 and 40 then raise exception 'A reward needs a name of 1 to 40 characters.'; end if;
  if v_kind = 'birthday' then
    v_cost := 0;
  else
    if v_cost is not null and v_cost <> trunc(v_cost) then raise exception using message = c_bad; end if;
    if coalesce(v_cost, 0) <= 0 then raise exception 'Points must be more than 0.'; end if;
    if v_cost > 100000 then raise exception 'Enter a smaller number.'; end if;
  end if;
  v_sort := coalesce(v_sort, v_old.sort_order, 0);
  v_on := coalesce(v_on, v_old.is_active, true);
  v_nos := array(select (x->>'slotNo')::integer from jsonb_array_elements(v_slots) x order by 1);
  if v_nos is distinct from array[1] and v_nos is distinct from array[1, 2] then
    raise exception 'A reward has one or two parts, numbered 1 and 2.';
  end if;
  if v_kind = 'birthday' and cardinality(v_nos) <> 1 then raise exception 'The birthday dessert has one item.'; end if;
  for s in select x from jsonb_array_elements(v_slots) x loop
    if length(btrim(coalesce(s->>'label', ''))) not between 1 and 30 then
      raise exception 'Each part needs a label of 1 to 30 characters.';
    end if;
    v_cap := (s->>'capSen')::numeric;
    if v_cap is not null and v_cap <> trunc(v_cap) then raise exception using message = c_bad; end if;
    if coalesce(v_cap, 0) <= 0 then raise exception 'Up to RM must be more than 0.'; end if;
    if v_cap > 100000 then raise exception 'Enter a smaller number.'; end if;
    v_cats := array(select distinct c::uuid from jsonb_array_elements_text(coalesce(s->'categoryIds', '[]'::jsonb)) c);
    if cardinality(v_cats) = 0 then raise exception 'Choose at least one category for each part.'; end if;
    if exists (select 1 from unnest(v_cats) c where not exists (select 1 from menu_categories mc where mc.id = c)) then
      raise exception 'A category was not found.';
    end if;
  end loop;

  if v_id is null then
    insert into member_rewards(name, kind, points_cost, sort_order, is_active)
    values (v_name, 'points', v_cost::integer, v_sort, v_on) returning id into v_id;
  else
    update member_rewards set name = v_name, points_cost = v_cost::integer, sort_order = v_sort, is_active = v_on where id = v_id;
    delete from member_reward_slots where reward_id = v_id;
  end if;
  insert into member_reward_slots(reward_id, slot_no, label, cap_sen, category_ids)
  select v_id, (x->>'slotNo')::integer, btrim(x->>'label'), (x->>'capSen')::numeric::integer,
         array(select distinct c::uuid from jsonb_array_elements_text(x->'categoryIds') c)
    from jsonb_array_elements(v_slots) x;
  return member_rewards_json(v_id)->0;
end $$;
revoke all on function member_rewards_save(jsonb) from public, anon;
grant execute on function member_rewards_save(jsonb) to authenticated;

-- The owner's reward settings (null keeps a value). Returns member_settings_json().
create or replace function member_reward_settings_set(p_rewards_enabled boolean, p_welcome_points integer,
                                                      p_returning_points integer, p_expiry_months integer) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  perform member_require_owner();
  if p_welcome_points is not null and p_welcome_points not between 0 and 10000 then
    raise exception 'Welcome points must be between 0 and 10000.';
  end if;
  if p_returning_points is not null and p_returning_points not between 0 and 10000 then
    raise exception 'Returning member points must be between 0 and 10000.';
  end if;
  if p_expiry_months is not null and p_expiry_months not between 0 and 120 then
    raise exception 'Points expire after 0 to 120 months.';
  end if;
  update member_settings
     set rewards_enabled = coalesce(p_rewards_enabled, rewards_enabled),
         welcome_points = coalesce(p_welcome_points, welcome_points),
         returning_points = coalesce(p_returning_points, returning_points),
         expiry_months = coalesce(p_expiry_months, expiry_months),
         updated_at = now(), updated_by = auth.uid()
   where id;
  return member_settings_json();
end $$;
revoke all on function member_reward_settings_set(boolean, integer, integer, integer) from public, anon;
grant execute on function member_reward_settings_set(boolean, integer, integer, integer) to authenticated;

-- Re-created from its live text, adding rewardsEnabled, welcomePoints, returningPoints, expiryMonths; smsSentToday
-- counts today's WhatsApp reward codes too (the daily cap counts both: member_otp_request, member_redeem_code_set).
create or replace function member_settings_json() returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select jsonb_build_object('rate', s.rate, 'qrEnabled', s.qr_enabled, 'smsDailyCap', s.sms_daily_cap,
                            'smsSentToday', (select count(*) from member_otps o
                                              where o.created_at >= date_trunc('day', now() at time zone 'Asia/Kuala_Lumpur')
                                                                    at time zone 'Asia/Kuala_Lumpur')
                                          + (select count(*) from member_redemptions r
                                              where r.source = 'whatsapp' and r.code_hash is not null
                                                and r.created_at >= date_trunc('day', now() at time zone 'Asia/Kuala_Lumpur')
                                                                      at time zone 'Asia/Kuala_Lumpur'),
                            'rewardsEnabled', s.rewards_enabled, 'welcomePoints', s.welcome_points,
                            'returningPoints', s.returning_points, 'expiryMonths', s.expiry_months)
    from member_settings s where s.id
$$;
revoke all on function member_settings_json() from public, anon, authenticated;

-- Re-created from its live text, adding welcomePoints and rewardsEnabled (the QR page's join card).
create or replace function member_public_settings() returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select jsonb_build_object('qrEnabled', s.qr_enabled, 'rate', s.rate, 'welcomePoints', s.welcome_points,
                            'rewardsEnabled', s.rewards_enabled)
    from member_settings s where s.id
$$;
revoke all on function member_public_settings() from public;
grant execute on function member_public_settings() to anon, authenticated;

-- The returning list, loaded by the owner (a Feedme member export): each number through member_phone_normalise;
-- blank entries are skipped. {accepted (distinct valid numbers in this call), refused, total (the whole list),
-- joined (listed numbers that are live members)}.
create or replace function member_legacy_import(p_phones text[]) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_accepted integer;
  v_refused  integer;
begin
  perform member_require_owner();
  if coalesce(cardinality(p_phones), 0) > 5000 then raise exception 'At most 5,000 numbers at a time.'; end if;
  with x as (select member_phone_normalise(r) as phone from unnest(coalesce(p_phones, '{}')) r where nullif(btrim(r), '') is not null),
       ins as (insert into member_legacy_phones(phone) select distinct phone from x where phone is not null
               on conflict do nothing returning 1)
  select count(distinct phone), count(*) filter (where phone is null) into v_accepted, v_refused from x;
  return jsonb_build_object('accepted', v_accepted, 'refused', v_refused,
    'total', (select count(*) from member_legacy_phones),
    'joined', (select count(*) from member_legacy_phones l
                where exists (select 1 from members m where m.phone = l.phone and m.deleted_at is null)));
end $$;
revoke all on function member_legacy_import(text[]) from public, anon;
grant execute on function member_legacy_import(text[]) to authenticated;

-- The returning list in the back office: {total, joined}.
create or replace function member_legacy_stats() returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  perform member_require_back_office();
  return jsonb_build_object(
    'total', (select count(*) from member_legacy_phones),
    'joined', (select count(*) from member_legacy_phones l
                where exists (select 1 from members m where m.phone = l.phone and m.deleted_at is null)));
end $$;
revoke all on function member_legacy_stats() from public, anon;
grant execute on function member_legacy_stats() to authenticated;

-- Re-created from its live text (migration-2026-11-23-members.sql): each entry gains reason (the new kinds pass
-- through as they are: bonus, redeem, redeem_return, expire), and rewardsEnabled and expiryMonths (the sheet's footer;
-- a setting, nothing of the member's) are added. The reason is returned
-- only for bonus (welcome / returning) and redeem / redeem_return (the reward's name): an owner's adjust note stays
-- in the back office. A member signed in before rewards were switched on (welcome_at null) gets the welcome bonus
-- here, under the same never-fail protection as the token trigger, and not in a read-only transaction.
create or replace function member_me(p_token text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_m members;
begin
  v_m := member_by_token(p_token);
  if v_m.id is null then return null; end if;
  if v_m.welcome_at is null and not current_setting('transaction_read_only')::boolean
     and coalesce((select rewards_enabled from member_settings where id), false) then
    begin
      perform member_welcome(v_m.id);
      select * into v_m from members where id = v_m.id;
    exception when others then
      raise warning 'member_me: % (the welcome bonus waits for the next read)', sqlerrm;
    end;
  end if;
  return jsonb_build_object(
    'phoneMasked', member_phone_mask(v_m.phone),
    'points', v_m.points,
    'rate', (select rate from member_settings where id),
    'rewardsEnabled', coalesce((select rewards_enabled from member_settings where id), false),
    'expiryMonths', coalesce((select expiry_months from member_settings where id), 0),
    'entries', coalesce((
      select jsonb_agg(jsonb_build_object('at', x.created_at, 'branchName', x.branch_name,
                                          'points', x.points, 'kind', x.kind, 'reason', x.reason) order by x.created_at desc, x.id)
        from (select mp.id, mp.created_at, mp.points, mp.kind,
                     case when mp.kind in ('bonus', 'redeem', 'redeem_return') then mp.reason end as reason,
                     br.name as branch_name
                from member_points mp
                left join bills b on b.id = mp.bill_id
                left join branches br on br.id = b.branch_id
               where mp.member_id = v_m.id
               order by mp.created_at desc, mp.id limit 5) x), '[]'::jsonb));
end $$;
revoke all on function member_me(text) from public;
grant execute on function member_me(text) to anon, authenticated;

-- Re-created from its live text: a redeem / redeem_return row's reason is its redemption's reward_name, and the
-- member gains birthdayDay, birthdayMonth.
create or replace function member_ledger(p_member_id uuid) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  v_m members;
begin
  perform member_require_back_office();
  select * into v_m from members where id = p_member_id;
  if not found then return null; end if;
  return jsonb_build_object(
    'member', jsonb_build_object('id', v_m.id, 'phone', v_m.phone, 'points', v_m.points, 'joinedAt', v_m.joined_at,
                                 'lastVisitAt', v_m.last_visit_at, 'deletedAt', v_m.deleted_at,
                                 'birthdayDay', v_m.birthday_day, 'birthdayMonth', v_m.birthday_month),
    'entries', coalesce((
      select jsonb_agg(jsonb_build_object('id', x.id, 'at', x.created_at, 'kind', x.kind, 'points', x.points,
                                          'billId', x.bill_id, 'billNo', x.bill_no, 'branchName', x.branch_name,
                                          'reason', x.reason, 'staffName', x.staff_name)
                       order by x.created_at desc, x.id)
        from (select mp.id, mp.created_at, mp.kind, mp.points, mp.bill_id,
                     case when mp.kind in ('redeem', 'redeem_return') then coalesce(r.reward_name, mp.reason) else mp.reason end as reason,
                     b.bill_no, br.name as branch_name, s.name as staff_name
                from member_points mp
                left join member_redemptions r on r.id = mp.redemption_id
                left join bills b on b.id = mp.bill_id
                left join branches br on br.id = b.branch_id
                left join staff s on s.id = mp.staff_id
               where mp.member_id = v_m.id
               order by mp.created_at desc, mp.id limit 500) x), '[]'::jsonb));
end $$;
revoke all on function member_ledger(uuid) from public, anon;
grant execute on function member_ledger(uuid) to authenticated;

-- Re-created from its live text (pg_get_functiondef on dev, 2026-12-10) with one change: the daily cap counts today's
-- WhatsApp reward codes too, as member_redeem_code_set counts (one cap for both kinds of code, both ways).
create or replace function member_otp_request(p_phone text, p_ip text, p_code_hash text, p_dev_code text, p_table_token text)
 returns text
 language plpgsql
 security definer
 set search_path to 'public', 'pg_temp'
as $function$
declare
  v_phone text := member_phone_normalise(p_phone);
  v_set   member_settings;
  v_ip    text := nullif(left(btrim(coalesce(p_ip, '')), 64), '');
  v_dev   text := nullif(p_dev_code, '');
  v_table uuid;
begin
  if v_phone is null then raise exception 'Invalid phone number'; end if;
  if v_ip is null then raise exception 'Client IP required'; end if;
  if p_code_hash is null or p_code_hash !~ '^[0-9a-f]{64}$' then raise exception 'Invalid code hash'; end if;
  select * into v_set from member_settings where id;
  if v_dev is not null and not coalesce(v_set.dev_codes_allowed, false) then
    raise exception 'Dev codes are not allowed on this project';
  end if;
  if not coalesce(v_set.qr_enabled, false) then return 'disabled'; end if;
  -- as qr_cart_table and member_link_table refuse: the code is asked from a live QR table
  select id into v_table from dining_tables
   where qr_token = p_table_token and p_table_token is not null and is_active and not qr_paused;
  if v_table is null then return 'disabled'; end if;
  perform pg_advisory_xact_lock(hashtextextended('member_otp_request', 0));
  delete from member_otps where created_at < now() - interval '2 days';
  delete from member_verify_fails where at < now() - interval '2 days';
  if (select count(*) from member_otps where phone = v_phone and created_at > now() - interval '15 minutes') >= 3
     or (select count(*) from member_otps where phone = v_phone and created_at > now() - interval '24 hours') >= 10 then
    return 'rate_number';
  end if;
  if (select count(*) from member_otps where ip = v_ip and created_at > now() - interval '1 hour') >= 30
     or (select count(*) from member_otps where ip = v_ip and created_at > now() - interval '24 hours') >= 100 then
    return 'rate_ip';
  end if;
  if (select count(*) from member_otps where table_id = v_table and created_at > now() - interval '24 hours') >= 20 then
    return 'rate_table';
  end if;
  if (select count(*) from member_otps
       where created_at >= date_trunc('day', now() at time zone 'Asia/Kuala_Lumpur') at time zone 'Asia/Kuala_Lumpur')
     + (select count(*) from member_redemptions where source = 'whatsapp' and code_hash is not null
          and created_at >= date_trunc('day', now() at time zone 'Asia/Kuala_Lumpur') at time zone 'Asia/Kuala_Lumpur')
     >= v_set.sms_daily_cap then
    return 'cap';
  end if;
  insert into member_otps(phone, code_hash, expires_at, ip, dev_code, table_id)
  values (v_phone, p_code_hash, now() + interval '5 minutes', v_ip, v_dev, v_table);
  return 'ok';
end $function$;
revoke all on function member_otp_request(text, text, text, text, text) from public, anon, authenticated;
grant execute on function member_otp_request(text, text, text, text, text) to service_role;

-- Re-created from its live text (pg_get_functiondef on dev, 2026-12-10). A delete still refuses nothing new (a bill
-- holding a reward keeps its member: bills_reward_guard's sentence). Added: the number leaves the returning list
-- (before the phone is cleared), the member's pending codes are cancelled, and the birthday is cleared.
create or replace function member_delete(p_member_id uuid)
 returns void
 language plpgsql
 security definer
 set search_path to 'public', 'pg_temp'
as $function$
declare
  v_m members;
begin
  perform member_require_owner();
  -- the member's open bills first (by id), then the member: the order checkout takes them in
  perform 1 from bills where member_id = p_member_id and status = 'open' order by id for update;
  select * into v_m from members where id = p_member_id and deleted_at is null for update;
  if not found then raise exception 'Member not found'; end if;
  delete from member_tokens where member_id = v_m.id;
  delete from member_verify_fails where otp_id in (select id from member_otps where phone = v_m.phone);
  delete from member_otps where phone = v_m.phone;
  update bills set member_id = null, updated_at = now() where member_id = v_m.id and status = 'open';
  -- Craft Rewards: the returning list, pending codes, birthday
  delete from member_legacy_phones where phone = v_m.phone;
  update member_redemptions set status = 'cancelled' where member_id = v_m.id and status = 'pending';
  update members set phone = null, deleted_at = now(),
         birthday_day = null, birthday_month = null, birthday_set_at = null
   where id = v_m.id;
end $function$;
revoke all on function member_delete(uuid) from public, anon;
grant execute on function member_delete(uuid) to authenticated;

notify pgrst, 'reload schema';
select 'loyalty-rewards applied' as result;
