-- Self-check for Craft Rewards (Task 1: rewards, member codes, apply, return, guards; Task 2: bonus, birthday, expiry,
-- back office; Task 3: receipt and Z report). Run on craft-os-dev after migration-2026-12-09-loyalty-rewards.sql,
-- migration-2026-12-09-loyalty-rewards-cron.sql (B11 checks the cron job) AND migration-2026-12-09-loyalty-rewards-print.sql
-- (the P sections). Everything is rolled back. Success = a result row "VERIFY OK".
-- Task 3 (run right after FIXTURE, so the fixture's shift holds only their bills): P1 the receipt row of a rewarded
-- line; P2 points used on the receipt print job; P3 the Z report's rewards apart from item discounts; P4 a removed
-- reward, a bill the reward pays in full, security definer of the three re-created functions.
-- Sections (one DO block each, ids in the temp table fixture): FIXTURE; R1 apply; R2 cap below the price; R3 quantity 2;
-- R4 refused codes and balance; R5 refused lines; R6 one reward per bill; R7 remove; R8 void line / bill; R9 two slots;
-- R10 refund after payment; R11 guards; R12 part payments; R13 WhatsApp codes from the till; R14 the switch;
-- R15 roles; R16 security definer + search_path; R17 the bill vectors unchanged; R18 the guest functions;
-- R19 the birthday dessert and "any purchase".
-- Task 2: B1 welcome bonus; B2 returning bonus and the WhatsApp first confirmation; B3 setting the birthday; B4 birthday
-- due and used; B5 the birthday needs a paying line; B6 expiry; B7 pending codes expire; B8 the rewards back office;
-- B9 the returning list; B10 member_me, member_ledger and the settings JSON; B11 roles, security definer, the cron job.
-- Final review fixes (run last): F1 the seed re-run restores a missing birthday reward; F2 one daily code cap both ways;
-- F3 member_delete's clean-up. R4 also covers the right code typed for another reward.
-- Each section ends by ticking pg_temp.sections; the last DO block raises unless all 39 ticked, so an error that a
-- client skips over can never reach the final "VERIFY OK".
-- Outlet VERIFY RW: no service charge, not SST registered, 5 sen rounding. Drinks (kind 'drink'): Latte 14.00,
-- Big 25.00; cakes: Cake 8.00; food: Toast 9.00. Rewards made here (the seeded ones are switched off for the run):
-- VR Any drink (150, drink up to 18.00) and VR Drink + cake (300, drink and cake up to 18.00 each).
begin;

create function pg_temp.expect_error(p_sql text, p_message text, p_label text) returns void
language plpgsql as $$
begin
  execute p_sql;
  raise exception 'FAIL %: no error (expected "%")', p_label, p_message using errcode = 'assert_failure';
exception when raise_exception then
  if sqlerrm is distinct from p_message then
    raise exception 'FAIL %: got "%" (expected "%")', p_label, sqlerrm, p_message;
  end if;
end $$;
create function pg_temp.act(p_user uuid) returns void
language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
$$;
create function pg_temp.check(p_cond boolean, p_label text) returns void
language plpgsql as $$
begin
  if p_cond is not true then raise exception 'FAIL %', p_label; end if;
end $$;
create temp table fixture (k text primary key, v uuid);
create temp table sections (name text primary key);
create function pg_temp.done(p_name text) returns void
language sql as $$ insert into pg_temp.sections(name) values (p_name) $$;
create function pg_temp.put(p_k text, p_v uuid) returns void
language sql as $$ insert into pg_temp.fixture(k, v) values (p_k, p_v) on conflict (k) do update set v = excluded.v $$;
create function pg_temp.id(p_k text) returns uuid
language sql as $$ select v from pg_temp.fixture where k = p_k $$;
create function pg_temp.pay(p_method text, p_sen integer) returns jsonb
language sql as $$
  select jsonb_build_array(jsonb_build_object('methodId', pg_temp.id(p_method), 'amountSen', p_sen))
$$;
-- one counter order: p_table null = takeaway; returns the bill id
create function pg_temp.bill(p_table text, p_keys text[]) returns uuid
language plpgsql as $$
declare
  v_order uuid;
begin
  v_order := place_counter_order(
           pg_temp.id(p_table), case when p_table is null then 'takeaway' else 'dine_in' end, null,
           (select jsonb_agg(jsonb_build_object('productId', pg_temp.id(k), 'variantId', pg_temp.id(k || '_v'), 'qty', 1)
                             order by o)
              from unnest(p_keys) with ordinality as x(k, o)),
           gen_random_uuid());
  return (select bill_id from orders where id = v_order);
end $$;
-- pay a whole bill by card at its total
create function pg_temp.pay_bill(p_bill uuid) returns jsonb
language sql as $$
  select checkout_bill(p_bill, pg_temp.pay('card', (pos_bill_totals(p_bill)->>'totalSen')::integer), gen_random_uuid())
$$;
create function pg_temp.hash(p_text text) returns text
language sql as $$ select encode(extensions.digest(p_text, 'sha256'), 'hex') $$;
-- reward helpers
create function pg_temp.tok(p_key text) returns text
language sql as $$ select 'tok-' || p_key || '-verify-0001' $$;
-- a member with a token and a starting balance (an owner's adjust row)
create function pg_temp.member(p_key text, p_phone text, p_points integer) returns uuid
language plpgsql as $$
declare
  v uuid;
begin
  insert into members(phone) values (p_phone) returning id into v;
  if p_points > 0 then
    perform member_points_add(v, 'adjust', p_points, null, null, null, 'verify', pg_temp.id('owner'));
  end if;
  insert into member_tokens(member_id, token_hash, expires_at) values (v, pg_temp.hash(pg_temp.tok(p_key)), now() + interval '1 day');
  perform pg_temp.put(p_key, v);
  return v;
end $$;
create function pg_temp.attach(p_bill uuid, p_key text) returns void
language sql as $$ select pos_bill_set_member(p_bill, (select phone from members where id = pg_temp.id(p_key))) $$;
create function pg_temp.item(p_bill uuid, p_key text) returns uuid
language sql as $$ select id from order_items where bill_id = p_bill and product_id = pg_temp.id(p_key) order by id limit 1 $$;
create function pg_temp.bal(p_key text) returns integer
language sql as $$ select points from members where id = pg_temp.id(p_key) $$;
create function pg_temp.sum_ok(p_key text) returns boolean
language sql as $$
  select m.points = coalesce((select sum(points) from member_points where member_id = m.id), 0)
    from members m where m.id = pg_temp.id(p_key)
$$;
-- a code from the member sheet
create function pg_temp.code(p_key text, p_reward text) returns text
language plpgsql as $$
declare
  v jsonb := member_redeem_start(pg_temp.tok(p_key), pg_temp.id(p_reward));
begin
  if not coalesce((v->>'ok')::boolean, false) or v->>'code' !~ '^[0-9]{6}$' then
    raise exception 'FAIL code for % / %: %', p_key, p_reward, v;
  end if;
  return v->>'code';
end $$;
-- a six-digit code that is not p_code
create function pg_temp.other(p_code text) returns text
language sql as $$ select lpad(((p_code::integer + 1) % 1000000)::text, 6, '0') $$;
create function pg_temp.apply(p_bill uuid, p_reward text, p_items uuid[], p_code text) returns jsonb
language plpgsql as $$ begin return pos_reward_apply(p_bill, pg_temp.id(p_reward), p_items, p_code); end $$;
create function pg_temp.err(p_res jsonb, p_error text, p_label text) returns void
language plpgsql as $$
begin
  if p_res is distinct from jsonb_build_object('ok', false, 'error', p_error) then
    raise exception 'FAIL %: got % (expected error "%")', p_label, p_res, p_error;
  end if;
end $$;
-- nothing of a reward on the bill: no line holds one, no redemption is applied to it, no ledger row names it
create function pg_temp.clean(p_bill uuid) returns boolean
language plpgsql as $$
begin
  return not exists (select 1 from order_items where bill_id = p_bill and (reward_redemption_id is not null or discount_kind is not null))
     and not exists (select 1 from member_redemptions where bill_id = p_bill)
     and not exists (select 1 from member_points where bill_id = p_bill and kind in ('redeem', 'redeem_return'));
end $$;

-- ── FIXTURE ──
do $$
declare
  v_owner uuid := '76cbcf9f-905e-450d-9f5e-1c9e72a9373d';   -- dev test login (owner)
  v_cash  uuid := 'eeeeeeee-0000-0000-0000-0000000012c1';
  v_sup   uuid := 'eeeeeeee-0000-0000-0000-0000000012c2';
  v_dev   uuid := 'eeeeeeee-0000-0000-0000-0000000012c3';
  v_a uuid; v_t uuid; v_drink uuid; v_cake uuid; v_food uuid; v_catalog uuid; v_p uuid; v_v uuid; v_res jsonb; r record; i integer;
begin
  -- the role defaults decide (owner: every outlet and access_settings; staff: neither)
  update system_role_permissions set permissions = permissions - 'pos_login' - 'all_branches' - 'access_settings' - 'pos_supervise'
   where true;
  -- welcome and returning points 0: the R sections' members get no bonus from their token (B1 and B2 set them)
  update member_settings set rate = 1, qr_enabled = true, sms_daily_cap = 300, dev_codes_allowed = true, rewards_enabled = true,
                             welcome_points = 0, returning_points = 0, expiry_months = 12 where id;
  update member_rewards set is_active = false where is_active;   -- the seeded rewards stay out of the run
  insert into branches(name, address) values ('VERIFY RW', 'r') returning id into v_a;
  perform pg_temp.put('branch', v_a);
  for i in 1..3 loop
    insert into dining_tables(branch_id, label, sort_order) values (v_a, 'R' || i, i) returning id into v_t;
    perform pg_temp.put('r' || i, v_t);
  end loop;
  insert into branch_pos_settings(branch_id) values (v_a);
  insert into print_routes(branch_id, name, kind, address) values (v_a, 'RWReceipt', 'agent', '127.0.0.1:9100');
  insert into menu_categories(name, sort_order, kind) values ('VERIFY RW DRINKS', 913, 'drink') returning id into v_drink;
  insert into menu_categories(name, sort_order) values ('VERIFY RW CAKES', 914) returning id into v_cake;
  insert into menu_categories(name, sort_order, kind) values ('VERIFY RW FOOD', 915, 'food') returning id into v_food;
  insert into menu_catalogs(name, sort_order) values ('VERIFY RW MENU', 913) returning id into v_catalog;
  for r in select * from (values ('latte', 'Verify RW Latte', 1400, v_drink), ('big', 'Verify RW Big', 2500, v_drink),
                                 ('cake', 'Verify RW Cake', 800, v_cake), ('toast', 'Verify RW Toast', 900, v_food)) as x(k, name, sen, cat) loop
    insert into menu_products(name, category_id, sst_rate_bp) values (r.name, r.cat, 0) returning id into v_p;
    insert into menu_variants(product_id, feedme_variant_key, name, price_sen) values (v_p, '', 'Regular', r.sen) returning id into v_v;
    insert into catalog_products(catalog_id, product_id, availability) values (v_catalog, v_p, 'all');
    insert into catalog_variant_prices(catalog_id, variant_id, price_sen) values (v_catalog, v_v, r.sen);
    perform pg_temp.put(r.k, v_p); perform pg_temp.put(r.k || '_v', v_v);
  end loop;
  insert into branch_catalogs(branch_id, role, catalog_id) values (v_a, 'dine_in', v_catalog), (v_a, 'takeaway', v_catalog), (v_a, 'qr', v_catalog);
  insert into payment_methods(branch_id, name, kind, sort_order) values (v_a, 'RW Card', 'card', 1) returning id into v_t;
  perform pg_temp.put('card', v_t);
  -- the rewards of the run
  insert into member_rewards(name, points_cost, sort_order) values ('VR Any drink', 150, 91) returning id into v_p;
  insert into member_reward_slots values (v_p, 1, 'Drink', 1800, array[v_drink]);
  perform pg_temp.put('any', v_p);
  insert into member_rewards(name, points_cost, sort_order) values ('VR Drink + cake', 300, 92) returning id into v_p;
  insert into member_reward_slots values (v_p, 1, 'Drink', 1800, array[v_drink]), (v_p, 2, 'Cake', 1800, array[v_cake]);
  perform pg_temp.put('combo', v_p);
  perform pg_temp.put('cakes', v_cake);
  update staff set branch_id = v_a where id = v_owner;
  perform pg_temp.act(v_owner);
  insert into auth.users (id) values (v_cash), (v_sup), (v_dev);
  insert into staff (id, name, rank, onboarding_completed, joined_at, system_role, branch_id) values
    (v_cash, 'Verify RW Cashier',    'trainee', true, current_date, 'staff', v_a),
    (v_sup,  'Verify RW Supervisor', 'trainee', true, current_date, 'staff', v_a);
  update staff set system_role = 'supervisor' where id = v_sup;
  for r in select * from (values (v_cash, '1111'), (v_sup, '2222')) as x(id, pin) loop
    perform pg_temp.act(r.id);
    if not coalesce((set_my_pos_pin(r.pin, null)->>'ok')::boolean, false) then raise exception 'FAIL fixture: PIN of %', r.id; end if;
  end loop;
  insert into pos_devices(id, branch_id, kind, name, platform, prints, approved_by) values (v_dev, v_a, 'pos', 'RW Counter', 'ipad', true, v_owner);
  perform pg_temp.put('owner', v_owner); perform pg_temp.put('sup', v_sup); perform pg_temp.put('cashier', v_cash);
  perform pg_temp.put('dev', v_dev);
  perform pg_temp.act(v_dev);
  v_res := pos_start_session(v_cash, '1111');
  if not coalesce((v_res->>'ok')::boolean, false) then raise exception 'FAIL fixture: cashier sign-in: %', v_res; end if;
  v_res := open_shift(10000);
  if v_res->'shift'->>'id' is null then raise exception 'FAIL fixture: no shift: %', v_res; end if;
  perform pg_temp.put('shift', (v_res->'shift'->>'id')::uuid);
  perform pg_temp.done('FIXTURE');
end $$;

-- ── P1. Task 3 (migration-2026-12-09-loyalty-rewards-print.sql): the receipt row of a rewarded line ──
-- The P sections run first, so the fixture's shift holds only their bills when P3 reads its Z report.
do $$
declare
  v_b uuid; v_i uuid; v_res jsonb; v_r jsonb; v_lines jsonb;
begin
  perform pg_temp.member('PA', '+60129990091', 200);
  perform pg_temp.act(pg_temp.id('dev'));
  v_b := pg_temp.bill(null, array['latte', 'cake']);
  perform pg_temp.attach(v_b, 'PA');
  v_i := pg_temp.item(v_b, 'latte');
  v_res := pg_temp.apply(v_b, 'any', array[v_i], pg_temp.code('PA', 'any'));
  perform pg_temp.check(v_res = jsonb_build_object('ok', true, 'points', 50), 'P1 apply: ' || v_res::text);
  v_res := pg_temp.pay_bill(v_b);
  perform pg_temp.check((select status from bills where id = v_b) = 'paid', 'P1 paid: ' || v_res::text);
  perform pg_temp.put('pbill', v_b);
  v_r := pos_receipt_payload(v_b, false);
  v_lines := (select jsonb_object_agg(i->>'name', i->'discounts') from jsonb_array_elements(v_r->'items') i);
  perform pg_temp.check(v_lines->'Verify RW Latte' = jsonb_build_array(jsonb_build_object('label', 'Reward: VR Any drink', 'amountSen', 1400))
                        and v_lines->'Verify RW Cake' = '[]'::jsonb and (v_r->>'totalSen')::integer = 800,
                        'P1 the rewarded line''s discount row: ' || coalesce(v_lines::text, 'null'));
  perform pg_temp.done('P1');
end $$;

-- ── P2. The receipt print job: points used 150 beside points earned 8 ──
do $$
declare
  v_b uuid := pg_temp.id('pbill'); v_p jsonb;
begin
  perform pg_temp.act(pg_temp.id('dev'));
  insert into print_jobs(branch_id, route, kind, payload)
  values (pg_temp.id('branch'), 'RWReceipt', 'receipt', pos_receipt_payload(v_b, false));
  v_p := (select payload from print_jobs where branch_id = pg_temp.id('branch') and kind = 'receipt' order by seq desc limit 1);
  perform pg_temp.check(v_p->'member' = jsonb_build_object('last4', '0091', 'pointsEarned', 8, 'pointsUsed', 150),
                        'P2 member lines: ' || coalesce((v_p->'member')::text, 'none'));
  perform pg_temp.done('P2');
end $$;

-- ── P3. The Z report: rewards apart from item discounts ──
do $$
declare
  v_b uuid; v_i uuid; v_res jsonb; v_d jsonb;
begin
  perform pg_temp.act(pg_temp.id('dev'));
  -- another bill of the shift: a supervisor's RM 2.00 item discount
  v_b := pg_temp.bill(null, array['toast']);
  v_i := pg_temp.item(v_b, 'toast');
  v_res := set_item_discount(v_i, 'amount', 200, 'Regular', pg_temp.id('sup'), '2222');
  perform pg_temp.check((v_res->>'ok')::boolean, 'P3 item discount: ' || v_res::text);
  v_res := pg_temp.pay_bill(v_b);
  perform pg_temp.check((select status from bills where id = v_b) = 'paid', 'P3 paid: ' || v_res::text);
  v_res := pos_shift_report(pg_temp.id('shift'));
  v_d := v_res->'discounts';
  perform pg_temp.check((v_d->>'rewardsSen')::integer = 1400 and (v_d->>'rewardsCount')::integer = 1,
                        'P3 rewards: ' || coalesce(v_d::text, 'null'));
  perform pg_temp.check((v_d->>'itemSen')::integer = 200 and (v_d->>'itemCount')::integer = 1,
                        'P3 item discounts without the reward: ' || coalesce(v_d::text, 'null'));
  -- the totals still add up: the reward stays inside the discount total
  perform pg_temp.check((v_res->'sales'->>'discountSen')::integer = 1600 and (v_res->'summary'->>'billCount')::integer = 2,
                        'P3 sales: ' || coalesce((v_res->'sales')::text, 'null'));
  perform pg_temp.done('P3');
end $$;

-- ── P4. A removed reward prints no points used; a bill paid wholly by a reward still prints its member lines;
--        the three functions keep security definer, their search_path and no client grant ──
do $$
declare
  v_b uuid; v_i uuid; v_red uuid; v_res jsonb; v_p jsonb; r record; v_n integer := 0;
begin
  perform pg_temp.member('PB', '+60129990092', 400);
  perform pg_temp.act(pg_temp.id('dev'));
  -- applied, removed, paid: the redeem and redeem_return rows cancel out
  v_b := pg_temp.bill(null, array['latte', 'cake']);
  perform pg_temp.attach(v_b, 'PB');
  v_i := pg_temp.item(v_b, 'latte');
  perform pg_temp.check((pg_temp.apply(v_b, 'any', array[v_i], pg_temp.code('PB', 'any'))->>'ok')::boolean, 'P4 apply');
  v_red := (select reward_redemption_id from order_items where id = v_i);
  perform pg_temp.check((pos_reward_remove(v_b, v_red)->>'ok')::boolean, 'P4 remove');
  perform pg_temp.pay_bill(v_b);
  insert into print_jobs(branch_id, route, kind, payload)
  values (pg_temp.id('branch'), 'RWReceipt', 'receipt', pos_receipt_payload(v_b, false));
  v_p := (select payload from print_jobs where branch_id = pg_temp.id('branch') and kind = 'receipt' order by seq desc limit 1);
  perform pg_temp.check(v_p->'member' = jsonb_build_object('last4', '0092', 'pointsEarned', 22),
                        'P4 removed reward, no points used: ' || coalesce((v_p->'member')::text, 'none'));
  perform pg_temp.check(not exists (select 1 from jsonb_array_elements(v_p->'items') i, jsonb_array_elements(i->'discounts') d),
                        'P4 removed reward, no discount row');
  -- a bill the reward pays in full: nothing earned, the member lines still print
  v_b := pg_temp.bill(null, array['latte']);
  perform pg_temp.attach(v_b, 'PB');
  v_i := pg_temp.item(v_b, 'latte');
  v_res := pg_temp.apply(v_b, 'any', array[v_i], pg_temp.code('PB', 'any'));
  perform pg_temp.check((v_res->>'ok')::boolean, 'P4 apply on a one-line bill: ' || v_res::text);
  perform pg_temp.check((pos_bill_totals(v_b)->>'totalSen')::integer = 0, 'P4 the bill is free');
  v_res := checkout_bill(v_b, '[]'::jsonb, gen_random_uuid());            -- a free bill closes with no payment
  perform pg_temp.check((select status from bills where id = v_b) = 'paid'
                        and not exists (select 1 from member_points where bill_id = v_b and kind = 'earn'), 'P4 paid, nothing earned: ' || v_res::text);
  insert into print_jobs(branch_id, route, kind, payload)
  values (pg_temp.id('branch'), 'RWReceipt', 'receipt', pos_receipt_payload(v_b, false));
  v_p := (select payload from print_jobs where branch_id = pg_temp.id('branch') and kind = 'receipt' order by seq desc limit 1);
  perform pg_temp.check(v_p->'member' = jsonb_build_object('last4', '0092', 'pointsEarned', 0, 'pointsUsed', 150),
                        'P4 free bill member lines: ' || coalesce((v_p->'member')::text, 'none'));
  -- the re-created functions: definer, own search_path, clients cannot call them
  for r in select p.oid::regprocedure::text as f, p.prosecdef,
                  coalesce(p.proconfig, '{}') @> array['search_path=public, pg_temp'] as has_path
             from pg_proc p
            where p.pronamespace = 'public'::regnamespace
              and p.proname in ('pos_receipt_payload', 'pos_shift_report', 'print_jobs_member_line') loop
    v_n := v_n + 1;
    perform pg_temp.check(r.prosecdef and r.has_path, 'P4 security definer + search_path: ' || r.f);
    perform pg_temp.check(not has_function_privilege('anon', r.f, 'execute') and not has_function_privilege('authenticated', r.f, 'execute')
                          and not has_function_privilege('public', r.f, 'execute'), 'P4 no client grant: ' || r.f);
  end loop;
  perform pg_temp.check(v_n = 3, 'P4 the functions counted: ' || v_n);
  perform pg_temp.done('P4');
end $$;

-- ── R1. Apply: a 150-point reward on a RM 14.00 drink ──
do $$
declare
  v_b uuid; v_i uuid; v_t0 integer; v_t1 integer; v_start jsonb; v_res jsonb; v_red member_redemptions; v_pb jsonb; v_rw jsonb;
begin
  perform pg_temp.member('A', '+60129990001', 200);
  perform pg_temp.act(pg_temp.id('dev'));
  v_b := pg_temp.bill(null, array['latte', 'toast']);
  perform pg_temp.put('bill1', v_b);
  perform pg_temp.attach(v_b, 'A');
  v_i := pg_temp.item(v_b, 'latte');
  perform pg_temp.put('bill1_latte', v_i);
  v_t0 := (pos_bill_totals(v_b)->>'totalSen')::integer;
  -- the till's dialog before: the reward lists the latte only, at 14.00 off
  v_pb := pos_bill_rewards(v_b);
  v_rw := (select r from jsonb_array_elements(v_pb->'rewards') r where (r->>'id')::uuid = pg_temp.id('any'));
  perform pg_temp.check((v_pb->>'enabled')::boolean and (v_pb->'member'->>'memberId')::uuid = pg_temp.id('A')
                        and v_pb->'member'->>'phone' = '+60129990001' and (v_pb->'member'->>'points')::integer = 200
                        and v_pb->'applied' = '[]'::jsonb, 'R1 pos_bill_rewards before: ' || v_pb::text);
  perform pg_temp.check(v_rw->>'name' = 'VR Any drink' and v_rw->>'kind' = 'points' and (v_rw->>'pointsCost')::integer = 150
                        and (v_rw->>'ready')::boolean and (v_rw->>'missing')::integer = 0
                        and v_rw->'slots' = jsonb_build_array(jsonb_build_object('slotNo', 1, 'label', 'Drink', 'capSen', 1800,
                              'lines', jsonb_build_array(jsonb_build_object('itemId', v_i, 'name', 'Verify RW Latte', 'unitPriceSen', 1400, 'offSen', 1400)))),
                        'R1 the reward''s eligible lines: ' || coalesce(v_rw::text, 'null'));
  -- the member's code
  v_start := member_redeem_start(pg_temp.tok('A'), pg_temp.id('any'));
  perform pg_temp.check((v_start->>'ok')::boolean and v_start->>'code' ~ '^[0-9]{6}$' and v_start->>'rewardName' = 'VR Any drink'
                        and (v_start->>'pointsCost')::integer = 150 and (v_start->>'expiresAt')::timestamptz = now() + interval '5 minutes',
                        'R1 member_redeem_start: ' || v_start::text);
  select * into v_red from member_redemptions where member_id = pg_temp.id('A') and status = 'pending';
  perform pg_temp.check(v_red.source = 'sheet' and v_red.code_hash = member_code_hash(pg_temp.id('A'), v_start->>'code')
                        and v_red.dev_code is null and v_red.bill_id is null, 'R1 the pending code, hashed');
  perform pg_temp.check(pg_temp.bal('A') = 200, 'R1 no points move on a code');
  v_res := pg_temp.apply(v_b, 'any', array[v_i], v_start->>'code');
  perform pg_temp.check(v_res = jsonb_build_object('ok', true, 'points', 50), 'R1 apply: ' || v_res::text);
  perform pg_temp.check((select discount_kind = 'amount' and discount_value = 1400 and reward_redemption_id = v_red.id
                                and discount_approved_by is null and discount_by = pg_temp.id('cashier') and discount_at is not null
                                and discount_reason = 'Reward: VR Any drink'
                           from order_items where id = v_i), 'R1 the line holds the reward');
  perform pg_temp.check(pg_temp.bal('A') = 50 and pg_temp.sum_ok('A'), 'R1 balance 200 → 50');
  perform pg_temp.check((select count(*) from member_points where member_id = pg_temp.id('A') and kind = 'redeem') = 1
                        and (select points from member_points where redemption_id = v_red.id and kind = 'redeem') = -150
                        and (select bill_id from member_points where redemption_id = v_red.id and kind = 'redeem') = v_b,
                        'R1 one redeem row of -150');
  select * into v_red from member_redemptions where id = v_red.id;
  perform pg_temp.check(v_red.status = 'applied' and v_red.bill_id = v_b and v_red.branch_id = pg_temp.id('branch')
                        and v_red.applied_by = pg_temp.id('cashier') and v_red.applied_at is not null, 'R1 redemption applied');
  v_t1 := (pos_bill_totals(v_b)->>'totalSen')::integer;
  perform pg_temp.check(v_t1 = v_t0 - 1400 and (pos_bill_totals(v_b)->>'itemDiscountSen')::integer = 1400,
                        format('R1 the bill total dropped by the line: %s → %s', v_t0, v_t1));
  -- the till's dialog after: applied, with the amount
  v_pb := pos_bill_rewards(v_b);
  perform pg_temp.check(v_pb->'applied' = jsonb_build_array(jsonb_build_object('redemptionId', v_red.id, 'rewardId', pg_temp.id('any'),
                          'rewardName', 'VR Any drink', 'kind', 'points', 'pointsCost', 150, 'amountSen', 1400)),
                        'R1 pos_bill_rewards applied: ' || (v_pb->'applied')::text);
  perform pg_temp.check(not exists (select 1 from jsonb_array_elements(v_pb->'rewards') r, jsonb_array_elements(r->'slots') s,
                                         jsonb_array_elements(s->'lines') l where (l->>'itemId')::uuid = v_i),
                        'R1 a rewarded line is no longer eligible');
  perform pg_temp.put('red1', v_red.id);
  perform pg_temp.done('R1');
end $$;

-- ── R2. A cap below the price: RM 25.00 drink, cap 18.00 → 18.00 ──
do $$
declare
  v_b uuid; v_i uuid; v_res jsonb;
begin
  perform pg_temp.member('B', '+60129990002', 200);
  perform pg_temp.act(pg_temp.id('dev'));
  v_b := pg_temp.bill(null, array['big']);
  perform pg_temp.attach(v_b, 'B');
  v_i := pg_temp.item(v_b, 'big');
  v_res := pg_temp.apply(v_b, 'any', array[v_i], pg_temp.code('B', 'any'));
  perform pg_temp.check((v_res->>'ok')::boolean, 'R2 apply: ' || v_res::text);
  perform pg_temp.check((select discount_value from order_items where id = v_i) = 1800, 'R2 discount 1800');
  perform pg_temp.check((pos_bill_totals(v_b)->>'totalSen')::integer = 700, 'R2 the guest pays 7.00');
  perform pg_temp.done('R2');
end $$;

-- ── R3. Quantity 2 at RM 14.00 → one unit off ──
do $$
declare
  v_b uuid; v_i uuid; v_res jsonb;
begin
  perform pg_temp.member('B3', '+60129990003', 200);
  perform pg_temp.act(pg_temp.id('dev'));
  v_b := pg_temp.bill(null, array['latte']);
  perform pg_temp.attach(v_b, 'B3');
  v_i := pg_temp.item(v_b, 'latte');
  update order_items set qty = 2 where id = v_i;
  v_res := pg_temp.apply(v_b, 'any', array[v_i], pg_temp.code('B3', 'any'));
  perform pg_temp.check((v_res->>'ok')::boolean, 'R3 apply: ' || v_res::text);
  perform pg_temp.check((select discount_value from order_items where id = v_i) = 1400, 'R3 discount 1400');
  perform pg_temp.check((pos_bill_totals(v_b)->>'totalSen')::integer = 1400, 'R3 the guest pays one latte');
  perform pg_temp.done('R3');
end $$;

-- ── R4. Refused codes and balance: nothing written ──
do $$
declare
  v_b uuid; v_b2 uuid; v_i uuid; v_i2 uuid; v_code text; v_old text; v_new text; v_res jsonb; i integer;
begin
  perform pg_temp.member('C', '+60129990004', 200);
  perform pg_temp.act(pg_temp.id('dev'));
  v_b := pg_temp.bill(null, array['latte']);
  perform pg_temp.attach(v_b, 'C');
  v_i := pg_temp.item(v_b, 'latte');
  -- a wrong code
  v_code := pg_temp.code('C', 'any');
  perform pg_temp.err(pg_temp.apply(v_b, 'any', array[v_i], pg_temp.other(v_code)), 'That code is not right.', 'R4 wrong code');
  perform pg_temp.check(pg_temp.clean(v_b) and pg_temp.bal('C') = 200, 'R4 wrong code wrote nothing');
  perform pg_temp.check((select attempts from member_redemptions where member_id = pg_temp.id('C') and status = 'pending') = 1, 'R4 the try is counted');
  -- no code at all
  perform pg_temp.err(pg_temp.apply(v_b, 'any', array[v_i], null), 'That code is not right.', 'R4 no code');
  -- an expired code
  update member_redemptions set code_expires_at = now() - interval '1 second' where member_id = pg_temp.id('C') and status = 'pending';
  perform pg_temp.err(pg_temp.apply(v_b, 'any', array[v_i], v_code), 'That code has expired. Ask the member for a new code.', 'R4 expired');
  perform pg_temp.check(pg_temp.clean(v_b) and pg_temp.bal('C') = 200, 'R4 expired wrote nothing');
  -- an older code after a newer one (the newer start cancels the older)
  v_old := pg_temp.code('C', 'any');
  loop
    v_new := pg_temp.code('C', 'any');
    exit when v_new <> v_old;
  end loop;
  perform pg_temp.check((select count(*) from member_redemptions where member_id = pg_temp.id('C') and status = 'pending') = 1,
                        'R4 only the newest code is pending');
  perform pg_temp.err(pg_temp.apply(v_b, 'any', array[v_i], v_old), 'That code is not right.', 'R4 older code');
  perform pg_temp.check(pg_temp.clean(v_b) and pg_temp.bal('C') = 200, 'R4 older code wrote nothing');
  -- a code for another reward: the right code names its reward and counts no try; a wrong one counts a try on that
  -- code like any miss (five lock it); the right one once expired says only "not right"
  v_code := pg_temp.code('C', 'any');
  perform pg_temp.err(pg_temp.apply(v_b, 'combo', array[v_i, v_i], v_code), 'That code is for VR Any drink. Pick that reward.',
                      'R4 a code of another reward');
  perform pg_temp.check((select attempts from member_redemptions where member_id = pg_temp.id('C') and status = 'pending') = 0,
                        'R4 the right code for another reward counts no try');
  perform pg_temp.err(pg_temp.apply(v_b, 'combo', array[v_i, v_i], pg_temp.other(v_code)), 'That code is not right.',
                      'R4 a wrong code while the newest is for another reward');
  perform pg_temp.check((select attempts from member_redemptions where member_id = pg_temp.id('C') and status = 'pending') = 1,
                        'R4 a miss against another reward''s code counts a try');
  perform pg_temp.err(pg_temp.apply(v_b, 'combo', array[v_i, v_i], v_code), 'That code is for VR Any drink. Pick that reward.',
                      'R4 the right code after a miss');
  perform pg_temp.check((select attempts from member_redemptions where member_id = pg_temp.id('C') and status = 'pending') = 1,
                        'R4 the right code leaves the tries as they were');
  perform pg_temp.check(pg_temp.clean(v_b) and pg_temp.bal('C') = 200, 'R4 another reward wrote nothing');
  update member_redemptions set code_expires_at = now() - interval '1 second' where member_id = pg_temp.id('C') and status = 'pending';
  perform pg_temp.err(pg_temp.apply(v_b, 'combo', array[v_i, v_i], v_code), 'That code is not right.', 'R4 another reward, expired');
  perform pg_temp.check((select attempts from member_redemptions where member_id = pg_temp.id('C') and status = 'pending') = 1,
                        'R4 an expired code counts no try');
  -- five misses against another reward's code lock it: then even the right code is only "not right"
  v_code := pg_temp.code('C', 'any');
  for i in 1..4 loop
    perform pg_temp.err(pg_temp.apply(v_b, 'combo', array[v_i, v_i], pg_temp.other(v_code)), 'That code is not right.',
                        'R4 another reward, wrong try ' || i);
  end loop;
  perform pg_temp.err(pg_temp.apply(v_b, 'combo', array[v_i, v_i], pg_temp.other(v_code)), 'Ask the member for a new code.',
                      'R4 another reward, the fifth wrong try');
  perform pg_temp.check((select attempts from member_redemptions where member_id = pg_temp.id('C') and status = 'pending') = 5,
                        'R4 another reward, five tries counted');
  perform pg_temp.err(pg_temp.apply(v_b, 'combo', array[v_i, v_i], v_code), 'That code is not right.', 'R4 another reward, locked');
  perform pg_temp.err(pg_temp.apply(v_b, 'any', array[v_i], v_code), 'Ask the member for a new code.', 'R4 locked for its own reward too');
  perform pg_temp.check(pg_temp.clean(v_b) and pg_temp.bal('C') = 200, 'R4 another reward, locked, wrote nothing');
  -- five wrong tries, then the right code
  v_code := pg_temp.code('C', 'any');
  for i in 1..4 loop
    perform pg_temp.err(pg_temp.apply(v_b, 'any', array[v_i], pg_temp.other(v_code)), 'That code is not right.', 'R4 wrong try ' || i);
  end loop;
  perform pg_temp.err(pg_temp.apply(v_b, 'any', array[v_i], pg_temp.other(v_code)), 'Ask the member for a new code.', 'R4 the fifth wrong try');
  perform pg_temp.err(pg_temp.apply(v_b, 'any', array[v_i], v_code), 'Ask the member for a new code.', 'R4 the right code after five');
  perform pg_temp.check(pg_temp.clean(v_b) and pg_temp.bal('C') = 200, 'R4 five tries wrote nothing');
  -- a used code: applied on one bill, then tried on another
  v_code := pg_temp.code('C', 'any');
  v_res := pg_temp.apply(v_b, 'any', array[v_i], v_code);
  perform pg_temp.check((v_res->>'ok')::boolean, 'R4 the right code applies: ' || v_res::text);
  v_b2 := pg_temp.bill(null, array['latte']);
  perform pg_temp.attach(v_b2, 'C');
  v_i2 := pg_temp.item(v_b2, 'latte');
  perform pg_temp.err(pg_temp.apply(v_b2, 'any', array[v_i2], v_code), 'That code was already used.', 'R4 a used code');
  perform pg_temp.check(pg_temp.clean(v_b2) and pg_temp.bal('C') = 50, 'R4 a used code wrote nothing');
  -- the balance dropped between the code and the apply
  perform pg_temp.member('D', '+60129990005', 200);
  v_b := pg_temp.bill(null, array['latte']);
  perform pg_temp.attach(v_b, 'D');
  v_i := pg_temp.item(v_b, 'latte');
  v_code := pg_temp.code('D', 'any');
  perform member_points_add(pg_temp.id('D'), 'adjust', -100, null, null, null, 'verify', pg_temp.id('owner'));
  perform pg_temp.err(pg_temp.apply(v_b, 'any', array[v_i], v_code), 'Not enough points.', 'R4 balance too low');
  perform pg_temp.check(pg_temp.clean(v_b) and pg_temp.bal('D') = 100
                        and (select status from member_redemptions where member_id = pg_temp.id('D')) = 'pending', 'R4 balance too low wrote nothing');
  perform pg_temp.done('R4');
end $$;

-- ── R5. Refused lines ──
do $$
declare
  v_b uuid; v_o uuid; v_code text; v_l uuid[]; v_toast uuid; v_other uuid;
begin
  perform pg_temp.member('E', '+60129990006', 1000);
  perform pg_temp.act(pg_temp.id('dev'));
  v_b := pg_temp.bill(null, array['toast', 'latte', 'latte', 'latte']);
  perform pg_temp.attach(v_b, 'E');
  v_toast := pg_temp.item(v_b, 'toast');
  v_l := array(select id from order_items where bill_id = v_b and product_id = pg_temp.id('latte') order by id);
  update order_items set catalog_discount_bp = 5000 where id = v_l[1];                                    -- Staff Meal
  update order_items set discount_kind = 'amount', discount_value = 100, discount_reason = 'verify',
                         discount_approved_by = pg_temp.id('sup'), discount_by = pg_temp.id('cashier'), discount_at = now()
   where id = v_l[2];                                                                                     -- an item discount
  update order_items set voided_at = now(), void_reason = 'verify' where id = v_l[3];                     -- voided
  v_o := pg_temp.bill(null, array['latte']);
  v_other := pg_temp.item(v_o, 'latte');                                                                  -- another bill's line
  v_code := pg_temp.code('E', 'any');
  perform pg_temp.err(pg_temp.apply(v_b, 'any', array[v_toast], v_code), 'That item cannot take this reward.', 'R5 wrong category');
  perform pg_temp.err(pg_temp.apply(v_b, 'any', array[v_l[1]], v_code), 'That item cannot take this reward.', 'R5 a Staff Meal line');
  perform pg_temp.err(pg_temp.apply(v_b, 'any', array[v_l[2]], v_code), 'That item cannot take this reward.', 'R5 an item discount');
  perform pg_temp.err(pg_temp.apply(v_b, 'any', array[v_l[3]], v_code), 'That item cannot take this reward.', 'R5 a voided line');
  perform pg_temp.err(pg_temp.apply(v_b, 'any', array[v_other], v_code), 'That item cannot take this reward.', 'R5 a line of another bill');
  perform pg_temp.err(pg_temp.apply(v_b, 'any', array[]::uuid[], v_code), 'Choose an item for each part of the reward.', 'R5 no line');
  perform pg_temp.err(pg_temp.apply(v_b, 'combo', array[v_toast], pg_temp.code('E', 'combo')), 'Choose an item for each part of the reward.', 'R5 one line for two slots');
  perform pg_temp.check(not exists (select 1 from order_items where bill_id in (v_b, v_o) and reward_redemption_id is not null)
                        and pg_temp.bal('E') = 1000
                        and (select status = 'pending' and attempts = 0 from member_redemptions where member_id = pg_temp.id('E') and status = 'pending'),
                        'R5 refused lines wrote nothing and kept the code');
  perform pg_temp.done('R5');
end $$;

-- ── R6. One points reward per bill ──
do $$
begin
  perform pg_temp.act(pg_temp.id('dev'));
  perform pg_temp.err(pg_temp.apply(pg_temp.id('bill1'), 'any', array[pg_temp.item(pg_temp.id('bill1'), 'toast')], '000000'),
                      'This bill already has a reward.', 'R6 a second reward');
  perform pg_temp.err(pg_temp.apply(pg_temp.id('bill1'), 'combo', array[pg_temp.id('bill1_latte'), pg_temp.id('bill1_latte')], '000000'),
                      'This bill already has a reward.', 'R6 another points reward');
  perform pg_temp.done('R6');
end $$;

-- ── R7. Remove: everything back, once ──
do $$
declare
  v_b uuid := pg_temp.id('bill1'); v_red uuid := pg_temp.id('red1'); v_res jsonb;
begin
  perform pg_temp.act(pg_temp.id('dev'));
  update bills set updated_at = now() - interval '1 day' where id = v_b;
  v_res := pos_reward_remove(v_b, v_red);
  perform pg_temp.check(v_res = jsonb_build_object('ok', true, 'points', 200), 'R7 remove: ' || v_res::text);
  perform pg_temp.check((select discount_kind is null and discount_value is null and discount_reason is null and discount_approved_by is null
                                and discount_by is null and discount_at is null and reward_redemption_id is null
                           from order_items where id = pg_temp.id('bill1_latte')), 'R7 the line is clear');
  perform pg_temp.check((select count(*) from member_points where redemption_id = v_red and kind = 'redeem_return' and points = 150
                                and staff_id = pg_temp.id('cashier')) = 1, 'R7 one redeem_return +150');
  perform pg_temp.check((select status = 'returned' and returned_by = pg_temp.id('cashier') and returned_at is not null
                           from member_redemptions where id = v_red), 'R7 status returned');
  perform pg_temp.check((select updated_at from bills where id = v_b) = now(), 'R7 the bill is touched');
  perform pg_temp.check(pg_temp.bal('A') = 200 and pg_temp.sum_ok('A'), 'R7 balance back to 200');
  v_res := pos_reward_remove(v_b, v_red);
  perform pg_temp.check(v_res = jsonb_build_object('ok', true, 'points', 200)
                        and (select count(*) from member_points where redemption_id = v_red and kind = 'redeem_return') = 1, 'R7 a second remove: ' || v_res::text);
  -- the bill can take a reward again
  v_res := pg_temp.apply(v_b, 'any', array[pg_temp.id('bill1_latte')], pg_temp.code('A', 'any'));
  perform pg_temp.check((v_res->>'ok')::boolean and pg_temp.bal('A') = 50, 'R7 apply again after remove: ' || v_res::text);
  perform pg_temp.done('R7');
end $$;

-- ── R8. A voided line and a voided bill give the reward back, once ──
do $$
declare
  v_b uuid; v_i uuid; v_red uuid; v_res jsonb;
begin
  perform pg_temp.member('F', '+60129990007', 400);
  perform pg_temp.act(pg_temp.id('dev'));
  -- the line, voided by a direct update of voided_at
  v_b := pg_temp.bill(null, array['latte', 'toast']);
  perform pg_temp.attach(v_b, 'F');
  v_i := pg_temp.item(v_b, 'latte');
  perform pg_temp.check((pg_temp.apply(v_b, 'any', array[v_i], pg_temp.code('F', 'any'))->>'ok')::boolean, 'R8 apply 1');
  v_red := (select reward_redemption_id from order_items where id = v_i);
  update order_items set voided_at = now(), void_reason = 'verify' where id = v_i;
  perform pg_temp.check((select status from member_redemptions where id = v_red) = 'returned'
                        and (select count(*) from member_points where redemption_id = v_red and kind = 'redeem_return') = 1
                        and (select reward_redemption_id is null and discount_kind is null and voided_at is not null from order_items where id = v_i)
                        and pg_temp.bal('F') = 400, 'R8 a voided line returns once');
  update order_items set void_reason = 'verify again' where id = v_i;
  perform pg_temp.check((select count(*) from member_points where redemption_id = v_red and kind = 'redeem_return') = 1, 'R8 still once');
  -- the bill, voided by a direct update of status
  v_b := pg_temp.bill(null, array['latte']);
  perform pg_temp.attach(v_b, 'F');
  v_i := pg_temp.item(v_b, 'latte');
  perform pg_temp.check((pg_temp.apply(v_b, 'any', array[v_i], pg_temp.code('F', 'any'))->>'ok')::boolean, 'R8 apply 2');
  v_red := (select reward_redemption_id from order_items where id = v_i);
  update bills set status = 'voided' where id = v_b;
  perform pg_temp.check((select status from member_redemptions where id = v_red) = 'returned'
                        and (select count(*) from member_points where redemption_id = v_red and kind = 'redeem_return') = 1
                        and pg_temp.bal('F') = 400, 'R8 a voided bill returns once');
  -- the bill, voided by void_bill (lines first, then the bill)
  v_b := pg_temp.bill(null, array['latte']);
  perform pg_temp.attach(v_b, 'F');
  v_i := pg_temp.item(v_b, 'latte');
  perform pg_temp.check((pg_temp.apply(v_b, 'any', array[v_i], pg_temp.code('F', 'any'))->>'ok')::boolean, 'R8 apply 3');
  v_red := (select reward_redemption_id from order_items where id = v_i);
  v_res := void_bill(v_b, 'verify', pg_temp.id('sup'), '2222');
  perform pg_temp.check(coalesce((v_res->>'ok')::boolean, false), 'R8 void_bill: ' || v_res::text);
  perform pg_temp.check((select status from member_redemptions where id = v_red) = 'returned'
                        and (select count(*) from member_points where redemption_id = v_red and kind = 'redeem_return') = 1
                        and (select returned_by from member_redemptions where id = v_red) = pg_temp.id('cashier')
                        and pg_temp.bal('F') = 400 and pg_temp.sum_ok('F'), 'R8 void_bill returns once');
  perform pg_temp.done('R8');
end $$;

-- ── R9. A two-slot reward is all or nothing ──
do $$
declare
  v_b uuid; v_l uuid; v_c uuid; v_red uuid; v_res jsonb;
begin
  perform pg_temp.member('G', '+60129990008', 400);
  perform pg_temp.act(pg_temp.id('dev'));
  v_b := pg_temp.bill(null, array['latte', 'cake']);
  perform pg_temp.attach(v_b, 'G');
  v_l := pg_temp.item(v_b, 'latte'); v_c := pg_temp.item(v_b, 'cake');
  perform pg_temp.err(pg_temp.apply(v_b, 'combo', array[v_c, v_l], pg_temp.code('G', 'combo')), 'That item cannot take this reward.', 'R9 slots in the wrong order');
  v_res := pg_temp.apply(v_b, 'combo', array[v_l, v_c], pg_temp.code('G', 'combo'));
  perform pg_temp.check(v_res = jsonb_build_object('ok', true, 'points', 100), 'R9 apply: ' || v_res::text);
  v_red := (select reward_redemption_id from order_items where id = v_l);
  perform pg_temp.check((select discount_value from order_items where id = v_l) = 1400
                        and (select discount_value from order_items where id = v_c) = 800
                        and (select reward_redemption_id from order_items where id = v_c) = v_red, 'R9 both lines hold it');
  perform pg_temp.check((select (r->>'amountSen')::integer from jsonb_array_elements(pos_bill_rewards(v_b)->'applied') r) = 2200, 'R9 applied amount 2200');
  update order_items set voided_at = now(), void_reason = 'verify' where id = v_c;
  perform pg_temp.check(not exists (select 1 from order_items where bill_id = v_b and (reward_redemption_id is not null or discount_kind is not null)),
                        'R9 both lines cleared');
  perform pg_temp.check((select count(*) from member_points where redemption_id = v_red and kind = 'redeem_return') = 1
                        and pg_temp.bal('G') = 400 and pg_temp.sum_ok('G'), 'R9 one return row');
  perform pg_temp.done('R9');
end $$;

-- ── R10. A refund after payment returns money, never the points used ──
do $$
declare
  v_b uuid; v_red uuid; v_res jsonb;
begin
  perform pg_temp.member('H', '+60129990009', 200);
  perform pg_temp.act(pg_temp.id('dev'));
  v_b := pg_temp.bill(null, array['latte', 'cake']);
  perform pg_temp.attach(v_b, 'H');
  perform pg_temp.check((pg_temp.apply(v_b, 'any', array[pg_temp.item(v_b, 'latte')], pg_temp.code('H', 'any'))->>'ok')::boolean, 'R10 apply');
  v_red := (select reward_redemption_id from order_items where id = pg_temp.item(v_b, 'latte'));
  v_res := pg_temp.pay_bill(v_b);
  perform pg_temp.check((select status from bills where id = v_b) = 'paid', 'R10 paid: ' || v_res::text);
  perform pg_temp.check((select points from member_points where bill_id = v_b and kind = 'earn') = 8, 'R10 the 8.00 paid earns 8');
  perform pg_temp.check(pg_temp.bal('H') = 58, 'R10 balance 200 - 150 + 8');
  insert into refunds(id, bill_id, branch_id, amount_sen, method_name, approved_by, created_by)
  values (gen_random_uuid(), v_b, pg_temp.id('branch'), 800, 'RW Card', pg_temp.id('sup'), pg_temp.id('cashier'));
  perform pg_temp.check(not exists (select 1 from member_points where redemption_id = v_red and kind = 'redeem_return')
                        and (select status from member_redemptions where id = v_red) = 'applied', 'R10 no redeem_return after a refund');
  perform pg_temp.check((select points from member_points where bill_id = v_b and kind = 'refund') = -8
                        and pg_temp.bal('H') = 50 and pg_temp.sum_ok('H'), 'R10 the refund takes back what the bill earned, nothing of the reward');
  perform pg_temp.put('bill10', v_b);
  perform pg_temp.done('R10');
end $$;

-- R10 (receipt): a paid bill that earned 8 and used a reward prints pointsEarned 8 (a fresh bill, no refund)
do $$
declare
  v_b uuid; v_p jsonb;
begin
  perform pg_temp.member('H2', '+60129990017', 200);
  perform pg_temp.act(pg_temp.id('dev'));
  v_b := pg_temp.bill(null, array['latte', 'cake']);
  perform pg_temp.attach(v_b, 'H2');
  perform pg_temp.check((pg_temp.apply(v_b, 'any', array[pg_temp.item(v_b, 'latte')], pg_temp.code('H2', 'any'))->>'ok')::boolean, 'R10 receipt apply');
  perform pg_temp.pay_bill(v_b);
  insert into print_jobs(branch_id, route, kind, payload)
  values (pg_temp.id('branch'), 'RWReceipt', 'receipt', jsonb_build_object('kind', 'receipt', 'billNo', (select bill_no from bills where id = v_b)));
  v_p := (select payload from print_jobs where branch_id = pg_temp.id('branch') and kind = 'receipt' order by seq desc limit 1);
  perform pg_temp.check((v_p->'member'->>'pointsEarned')::integer = 8 and v_p->'member'->>'last4' = '0017',
                        'R10 the receipt prints what the bill earned: ' || coalesce(v_p::text, 'null'));
  -- a paid bill set to voided by hand gives nothing back (only an open bill returns)
  update bills set status = 'voided' where id = v_b;
  perform pg_temp.check(not exists (select 1 from member_points where bill_id = v_b and kind = 'redeem_return')
                        and pg_temp.bal('H2') = 58, 'R10 a paid bill voided returns nothing');
  perform pg_temp.done('R10b');
end $$;

-- ── R11. Guards ──
do $$
declare
  v_b uuid; v_o uuid; v_i uuid; v_t uuid; v_red uuid;
begin
  perform pg_temp.member('I', '+60129990010', 400);
  perform pg_temp.act(pg_temp.id('dev'));
  v_b := pg_temp.bill(null, array['latte', 'toast']);
  perform pg_temp.attach(v_b, 'I');
  v_i := pg_temp.item(v_b, 'latte'); v_t := pg_temp.item(v_b, 'toast');
  perform pg_temp.check((pg_temp.apply(v_b, 'any', array[v_i], pg_temp.code('I', 'any'))->>'ok')::boolean, 'R11 apply');
  v_red := (select reward_redemption_id from order_items where id = v_i);
  v_o := pg_temp.bill(null, array['toast']);
  perform pg_temp.expect_error(format('update order_items set discount_kind = %L, discount_value = 1000 where id = %L', 'percent', v_i),
    'This item has a reward. Remove the reward first.', 'R11 discount_kind of a rewarded line');
  perform pg_temp.expect_error(format('update order_items set discount_value = 100 where id = %L', v_i),
    'This item has a reward. Remove the reward first.', 'R11 discount_value of a rewarded line');
  perform pg_temp.expect_error(format('update order_items set bill_id = %L where id = %L', v_o, v_i),
    'This item has a reward. Remove the reward first.', 'R11 bill_id of a rewarded line');
  perform pg_temp.expect_error(format('update order_items set reward_redemption_id = null where id = %L', v_i),
    'This item has a reward. Remove the reward first.', 'R11 the reward id of a rewarded line');
  perform pg_temp.expect_error(format('update order_items set reward_redemption_id = %L where id = %L', v_red, v_t),
    'A reward is set by pos_reward_apply only', 'R11 a reward id set by hand');
  perform pg_temp.expect_error(format('update bills set member_id = null where id = %L', v_b),
    'Remove the reward first.', 'R11 bills.member_id');
  perform pg_temp.expect_error(format('update bills set status = %L where id = %L', 'merged', v_b),
    'Remove the reward before merging', 'R11 status merged');
  perform pg_temp.expect_error(format('insert into bills(branch_id, bill_no, order_type, status, split_from) values (%L, %L, %L, %L, %L)',
                                      pg_temp.id('branch'), 'RW-SPLIT', 'takeaway', 'paid', v_b),
    'Remove the reward before splitting', 'R11 a split part');
  -- the same guards behind the real functions
  perform pg_temp.expect_error(format('select set_item_discount(%L, %L, 500, %L, %L, %L)', v_i, 'amount', 'Regular', pg_temp.id('sup'), '2222'),
    'This item has a reward. Remove the reward first.', 'R11 set_item_discount');
  perform pg_temp.expect_error(format('select clear_item_discount(%L)', v_i),
    'This item has a reward. Remove the reward first.', 'R11 clear_item_discount');
  perform pg_temp.expect_error(format('select pos_bill_clear_member(%L)', v_b), 'Remove the reward first.', 'R11 pos_bill_clear_member');
  perform pg_temp.expect_error(format('select pos_bill_set_member(%L, %L)', v_b, '0129990099'), 'Remove the reward first.', 'R11 pos_bill_set_member');
  perform pg_temp.expect_error(format('select merge_bills(%L, %L)', v_b, v_o),
    'Remove the reward before merging', 'R11 merge_bills');
  perform pg_temp.expect_error(format('select checkout_items(%L, %L, %L, %L)', v_b,
                                      jsonb_build_array(jsonb_build_object('itemId', v_t, 'qty', 1)), pg_temp.pay('card', 900), gen_random_uuid()),
    'Remove the reward before splitting', 'R11 checkout_items');
  -- part of a rewarded line moved to another bill
  update order_items set qty = 2 where id = v_i;
  perform pg_temp.expect_error(format('select pos_move_units(%L, %L)', jsonb_build_array(jsonb_build_object('itemId', v_i, 'qty', 1)), v_o),
    'This item has a reward. Remove the reward first.', 'R11 part of a rewarded line moved');
  -- other bills can still be merged into it
  perform merge_bills(v_o, v_b);
  perform pg_temp.check((select status from bills where id = v_o) = 'merged'
                        and (select reward_redemption_id from order_items where id = v_i) = v_red
                        and (select status from member_redemptions where id = v_red) = 'applied', 'R11 a bill merged into the rewarded one');
  perform pg_temp.done('R11');
end $$;

-- ── R12. A bill with a part paid takes no reward ──
do $$
declare
  v_b uuid;
begin
  perform pg_temp.member('L', '+60129990011', 200);
  perform pg_temp.act(pg_temp.id('dev'));
  v_b := pg_temp.bill(null, array['latte']);
  perform pg_temp.attach(v_b, 'L');
  insert into bill_parts(id, bill_id, branch_id, part_no, amount_sen, shift_id)
  values (gen_random_uuid(), v_b, pg_temp.id('branch'), 1, 100, pg_temp.id('shift'));
  perform pg_temp.expect_error(format('select pos_reward_apply(%L, %L, %L, %L)', v_b, pg_temp.id('any'),
                                      array[pg_temp.item(v_b, 'latte')], pg_temp.code('L', 'any')),
    'This bill has a part payment. Pay the rest first.', 'R12 pos_no_parts');
  perform pg_temp.done('R12');
end $$;

-- ── R13. Codes sent to WhatsApp from the till ──
do $$
declare
  v_b uuid; v_res jsonb; v_ids uuid[] := '{}'; i integer; v_k uuid; v_otps integer; v_wa integer;
  v_day timestamptz := date_trunc('day', now() at time zone 'Asia/Kuala_Lumpur') at time zone 'Asia/Kuala_Lumpur';
begin
  perform pg_temp.member('J', '+60129990012', 200);
  perform pg_temp.member('K', '+60129990013', 200);
  perform pg_temp.act(pg_temp.id('dev'));
  v_b := pg_temp.bill(null, array['latte']);
  perform pg_temp.check(pos_reward_send(v_b, pg_temp.id('any')) = jsonb_build_object('ok', false, 'error', 'Add the member first.'), 'R13 no member');
  perform pg_temp.attach(v_b, 'J');
  for i in 1..3 loop
    v_res := pos_reward_send(v_b, pg_temp.id('any'));
    perform pg_temp.check((v_res->>'ok')::boolean and v_res->>'redemptionId' is not null, 'R13 send ' || i || ': ' || v_res::text);
    v_ids := v_ids || (v_res->>'redemptionId')::uuid;
  end loop;
  perform pg_temp.check(pos_reward_send(v_b, pg_temp.id('any')) = jsonb_build_object('ok', false, 'error', 'Too many codes. Try again in a few minutes.'),
                        'R13 the fourth in 15 minutes');
  perform pg_temp.check((select array_agg(status order by created_at, id) from member_redemptions where id = any (v_ids)) is not null
                        and (select count(*) from member_redemptions where id = any (v_ids) and status = 'pending') = 1
                        and (select status from member_redemptions where id = v_ids[3]) = 'pending'
                        and (select source = 'whatsapp' and code_hash is null from member_redemptions where id = v_ids[3]), 'R13 only the newest is pending, no code yet');
  -- the Edge Function sets the code (service role)
  v_res := member_redeem_code_set(v_ids[3], '123456', true);
  perform pg_temp.check(v_res = jsonb_build_object('status', 'ok', 'phone', '+60129990012'), 'R13 code set: ' || v_res::text);
  perform pg_temp.check((select code_hash = member_code_hash(pg_temp.id('J'), '123456') and dev_code = '123456'
                                and code_expires_at = now() + interval '5 minutes' from member_redemptions where id = v_ids[3]), 'R13 the code is stored');
  perform pg_temp.check(member_redeem_code_set(v_ids[3], '654321', true)->>'status' = 'gone', 'R13 a second set → gone');
  perform pg_temp.check(member_redeem_code_set(v_ids[1], '654321', true)->>'status' = 'gone', 'R13 a cancelled one → gone');
  -- the WhatsApp code applies like a sheet code
  v_res := pg_temp.apply(v_b, 'any', array[pg_temp.item(v_b, 'latte')], '123456');
  perform pg_temp.check(v_res = jsonb_build_object('ok', true, 'points', 50), 'R13 apply a WhatsApp code: ' || v_res::text);
  -- older than 2 minutes → gone; a void cancels; the daily cap
  v_b := pg_temp.bill(null, array['latte']);
  perform pg_temp.attach(v_b, 'K');
  v_k := (pos_reward_send(v_b, pg_temp.id('any'))->>'redemptionId')::uuid;
  update member_redemptions set created_at = now() - interval '3 minutes' where id = v_k;
  perform pg_temp.check(member_redeem_code_set(v_k, '111111', false)->>'status' = 'gone', 'R13 older than 2 minutes → gone');
  v_k := (pos_reward_send(v_b, pg_temp.id('any'))->>'redemptionId')::uuid;
  perform member_redeem_code_void(v_k);
  perform pg_temp.check((select status from member_redemptions where id = v_k) = 'cancelled', 'R13 void cancels');
  v_k := (pos_reward_send(v_b, pg_temp.id('any'))->>'redemptionId')::uuid;
  -- the daily cap counts today's sign-in codes and WhatsApp redemption codes, not the row being set:
  -- cap = sign-in codes + 1 → refused (J's WhatsApp code counts); cap = both + 1 → this one ok; the next → cap
  v_otps := (select count(*) from member_otps where created_at >= v_day);
  v_wa := (select count(*) from member_redemptions where source = 'whatsapp' and code_hash is not null and created_at >= v_day);
  perform pg_temp.check(v_wa >= 1, 'R13 a WhatsApp code today');
  update member_settings set sms_daily_cap = v_otps + 1 where id;
  perform pg_temp.check(member_redeem_code_set(v_k, '111111', false)->>'status' = 'cap', 'R13 WhatsApp codes count toward the cap');
  perform pg_temp.check((select code_hash is null from member_redemptions where id = v_k), 'R13 the cap stores no code');
  update member_settings set sms_daily_cap = v_otps + v_wa + 1 where id;
  perform pg_temp.check(member_redeem_code_set(v_k, '111111', false)->>'status' = 'ok', 'R13 the row being set does not count itself');
  perform pg_temp.member('K2', '+60129990018', 200);
  v_b := pg_temp.bill(null, array['latte']);
  perform pg_temp.attach(v_b, 'K2');
  v_k := (pos_reward_send(v_b, pg_temp.id('any'))->>'redemptionId')::uuid;
  perform pg_temp.check(member_redeem_code_set(v_k, '111111', false)->>'status' = 'cap', 'R13 the next one → cap');
  update member_settings set sms_daily_cap = 300 where id;
  -- no dev code where dev codes are not allowed
  update member_settings set dev_codes_allowed = false where id;
  perform pg_temp.check(member_redeem_code_set(v_k, '222222', true)->>'status' = 'ok'
                        and (select dev_code is null from member_redemptions where id = v_k), 'R13 no dev code when not allowed');
  update member_settings set dev_codes_allowed = true where id;
  perform pg_temp.done('R13');
end $$;

-- ── R14. Rewards switched off: nothing new, removing still works ──
do $$
declare
  v_b uuid; v_b2 uuid; v_red uuid; v_code text; v_res jsonb;
begin
  perform pg_temp.member('M', '+60129990014', 400);
  perform pg_temp.act(pg_temp.id('dev'));
  v_b := pg_temp.bill(null, array['latte']);
  perform pg_temp.attach(v_b, 'M');
  perform pg_temp.check((pg_temp.apply(v_b, 'any', array[pg_temp.item(v_b, 'latte')], pg_temp.code('M', 'any'))->>'ok')::boolean, 'R14 apply');
  v_red := (select reward_redemption_id from order_items where id = pg_temp.item(v_b, 'latte'));
  v_b2 := pg_temp.bill(null, array['latte']);
  perform pg_temp.attach(v_b2, 'M');
  v_code := pg_temp.code('M', 'any');
  update member_settings set rewards_enabled = false where id;
  perform pg_temp.check((member_rewards_list(pg_temp.tok('M'))->>'enabled')::boolean = false, 'R14 list enabled false');
  perform pg_temp.check(member_redeem_start(pg_temp.tok('M'), pg_temp.id('any')) = jsonb_build_object('ok', false, 'reason', 'off'), 'R14 start off');
  perform pg_temp.err(pg_temp.apply(v_b2, 'any', array[pg_temp.item(v_b2, 'latte')], v_code), 'Rewards are switched off.', 'R14 apply off');
  perform pg_temp.check(pos_reward_send(v_b2, pg_temp.id('any')) = jsonb_build_object('ok', false, 'error', 'Rewards are switched off.'), 'R14 send off');
  perform pg_temp.check((pos_bill_rewards(v_b)->>'enabled')::boolean = false, 'R14 pos_bill_rewards enabled false');
  v_res := pos_reward_remove(v_b, v_red);
  perform pg_temp.check(v_res = jsonb_build_object('ok', true, 'points', 400) and (select status from member_redemptions where id = v_red) = 'returned',
                        'R14 remove still works: ' || v_res::text);
  update member_settings set rewards_enabled = true where id;
  perform pg_temp.done('R14');
end $$;

-- ── R15. Roles: the new tables stay shut; who may call what ──
do $$
declare
  t      text;
  v_errs text[] := '{}';
  v_list jsonb;
  v_dev  uuid := pg_temp.id('dev');
  v_ma   uuid := pg_temp.id('A');
  v_tok  text := pg_temp.tok('A');
  v_guest constant text[] := array['member_rewards_list(text)', 'member_redeem_start(text,uuid)', 'member_redeem_cancel(text)'];
  v_till  constant text[] := array['pos_bill_rewards(uuid)', 'pos_reward_send(uuid,uuid)', 'pos_reward_apply(uuid,uuid,uuid[],text)',
                                   'pos_reward_remove(uuid,uuid)'];
  v_svc   constant text[] := array['member_redeem_code_set(uuid,text,boolean)', 'member_redeem_code_void(uuid)'];
  v_int   constant text[] := array['member_code_hash(uuid,text)', 'member_points_add_r(uuid,text,integer,uuid,text,uuid,uuid)',
                                   'member_reward_return(uuid,uuid)', 'member_welcome(uuid)',
                                   'member_slot_off(order_items,member_reward_slots)', 'member_birthday_due(members)', 'member_line_pays(order_items)', 'order_items_reward_guard()',
                                   'orders_reward_guard()', 'print_jobs_member_line()',
                                   'order_items_reward_void()', 'bills_reward_guard()', 'bills_reward_void()'];
begin
  foreach t in array array['member_rewards', 'member_reward_slots', 'member_redemptions', 'member_legacy_phones'] loop
    perform pg_temp.check((select relrowsecurity from pg_class where oid = t::regclass), 'R15 RLS on ' || t);
    perform pg_temp.check(not exists (select 1 from pg_policies where tablename = t), 'R15 no policy on ' || t);
    perform pg_temp.check(not has_table_privilege('anon', t, 'select') and not has_table_privilege('authenticated', t, 'select')
                          and not has_table_privilege('anon', t, 'insert') and not has_table_privilege('authenticated', t, 'update'),
                          'R15 no table rights on ' || t);
  end loop;
  foreach t in array v_guest loop
    perform pg_temp.check(has_function_privilege('anon', t, 'execute') and has_function_privilege('authenticated', t, 'execute'), 'R15 guests run ' || t);
  end loop;
  foreach t in array v_till loop
    perform pg_temp.check(not has_function_privilege('anon', t, 'execute') and has_function_privilege('authenticated', t, 'execute'), 'R15 tills run ' || t);
  end loop;
  foreach t in array v_svc loop
    perform pg_temp.check(not has_function_privilege('anon', t, 'execute') and not has_function_privilege('authenticated', t, 'execute')
                          and has_function_privilege('service_role', t, 'execute'), 'R15 service role only ' || t);
  end loop;
  foreach t in array v_int loop
    perform pg_temp.check(not has_function_privilege('anon', t, 'execute') and not has_function_privilege('authenticated', t, 'execute'),
                          'R15 internal ' || t);
  end loop;
  -- real callers: anon
  set local role anon;
  perform set_config('request.jwt.claims', '', true);
  v_list := member_rewards_list(v_tok);
  foreach t in array array['select 1 from member_rewards', 'select 1 from member_reward_slots', 'select 1 from member_redemptions',
                           'select 1 from member_legacy_phones', 'select pos_bill_rewards(gen_random_uuid())',
                           'select member_redeem_code_set(gen_random_uuid(), ''123456'', false)',
                           'select member_reward_return(gen_random_uuid(), null)'] loop
    begin
      execute t;
      v_errs := v_errs || ('anon ran: ' || t);
    exception when insufficient_privilege then
      null;
    end;
  end loop;
  reset role;
  perform pg_temp.check(v_list ? 'points', 'R15 anon runs member_rewards_list: ' || coalesce(v_list::text, 'null'));
  -- real callers: authenticated (the till's claims)
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', v_dev, 'role', 'authenticated')::text, true);
  foreach t in array array['select 1 from member_rewards', 'select 1 from member_redemptions',
                           'select member_redeem_code_set(gen_random_uuid(), ''123456'', false)',
                           format('select member_points_add_r(%L, ''redeem'', -1, null, null, null, gen_random_uuid())', v_ma),
                           'select member_reward_return(gen_random_uuid(), null)', 'select member_redeem_code_void(gen_random_uuid())'] loop
    begin
      execute t;
      v_errs := v_errs || ('authenticated ran: ' || t);
    exception when insufficient_privilege then
      null;
    end;
  end loop;
  reset role;
  perform pg_temp.check(cardinality(v_errs) = 0, 'R15 ' || array_to_string(v_errs, '; '));
  perform pg_temp.check(current_user not in ('anon', 'authenticated'), 'R15 the role is back');
  perform pg_temp.done('R15');
end $$;

-- ── R16. Every function of this migration: security definer with its own search_path; the seed ──
do $$
declare
  r   record;
  v_n integer := 0;
begin
  for r in select p.oid::regprocedure::text as f, p.prosecdef,
                  exists (select 1 from unnest(coalesce(p.proconfig, '{}')) c where c like 'search_path=%') as has_path
             from pg_proc p
            where p.pronamespace = 'public'::regnamespace
              and p.proname in ('member_code_hash', 'member_points_add_r', 'member_welcome', 'member_slot_off', 'pos_reward_apply',
                                'member_reward_return', 'pos_reward_remove', 'member_redeem_start', 'member_redeem_cancel',
                                'member_rewards_list', 'pos_bill_rewards', 'pos_reward_send', 'member_redeem_code_set',
                                'member_redeem_code_void', 'order_items_reward_guard', 'order_items_reward_void',
                                'bills_reward_guard', 'bills_reward_void', 'refunds_member_points', 'member_birthday_due',
                                'member_line_pays', 'orders_reward_guard', 'print_jobs_member_line') loop
    v_n := v_n + 1;
    perform pg_temp.check(r.prosecdef, 'R16 security definer: ' || r.f);
    perform pg_temp.check(r.has_path, 'R16 search_path set: ' || r.f);
  end loop;
  perform pg_temp.check(v_n = 23, 'R16 the functions counted: ' || v_n);
  perform pg_temp.check((select count(*) from pg_trigger where not tgisinternal and tgname in
                          ('order_items_reward_guard', 'order_items_reward_void', 'bills_reward_guard_ins', 'bills_reward_guard_upd', 'bills_reward_void',
                           'orders_reward_guard')) = 6,
                        'R16 the six triggers');
  -- the seed (switched off for this run by the FIXTURE)
  perform pg_temp.check(exists (select 1 from member_rewards where name = 'RM 3 off a drink' and points_cost = 50)
                        and exists (select 1 from member_rewards where name = 'Any drink' and points_cost = 150)
                        and exists (select 1 from member_rewards w join member_reward_slots s on s.reward_id = w.id
                                     where w.name = 'Drink + cake' and w.points_cost = 300 and s.slot_no = 2)
                        and exists (select 1 from member_rewards where kind = 'birthday' and points_cost = 0), 'R16 the seeded rewards');
  perform pg_temp.check((select column_default = 'false' and is_nullable = 'NO' from information_schema.columns
                          where table_schema = 'public' and table_name = 'member_settings' and column_name = 'rewards_enabled'),
                        'R16 the switch starts off on a new project');
  perform pg_temp.done('R16');
end $$;

-- ── R17. The shared bill vectors still pass unchanged (a copy of migration-2026-10-30-pos-discounts-verify.sql B) ──
do $$
declare
  v_vectors jsonb := $vectors$
[
  {"name": "receipt #87846: dine-in, 10% service charge, 6% SST", "input": {"orderType": "dine_in", "tableId": "t-7", "sstRegistered": true, "cashRounding": "nearest_5_sen", "rules": [{"rateBp": 1000, "orderTypes": ["dine_in"], "tableIds": null, "productIds": null}], "lines": [{"productId": "p-a", "unitPriceSen": 2400, "qty": 1, "sstRateBp": 600, "takeawayFeeSen": 0, "voided": false}, {"productId": "p-b", "unitPriceSen": 2500, "qty": 1, "sstRateBp": 600, "takeawayFeeSen": 0, "voided": false}, {"productId": "p-c", "unitPriceSen": 1800, "qty": 1, "sstRateBp": 600, "takeawayFeeSen": 0, "voided": false}, {"productId": "p-d", "unitPriceSen": 1300, "qty": 1, "sstRateBp": 600, "takeawayFeeSen": 0, "voided": false}]}, "expected": {"subtotalSen": 8000, "serviceChargeSen": 800, "sstSen": 480, "takeawayFeeSen": 0, "beforeRoundingSen": 9280, "roundingSen": 0, "totalSen": 9280, "sstGroups": [{"rateBp": 600, "baseSen": 8000, "amountSen": 480}], "serviceChargeGroups": [{"rateBp": 1000, "baseSen": 8000, "amountSen": 800}], "grossSen": 8000, "catalogDiscountSen": 0, "itemDiscountSen": 0, "billDiscountSen": 0, "lines": [{"id": null, "catalogDiscountSen": 0, "itemDiscountSen": 0, "billShareSen": 0, "netSen": 2400}, {"id": null, "catalogDiscountSen": 0, "itemDiscountSen": 0, "billShareSen": 0, "netSen": 2500}, {"id": null, "catalogDiscountSen": 0, "itemDiscountSen": 0, "billShareSen": 0, "netSen": 1800}, {"id": null, "catalogDiscountSen": 0, "itemDiscountSen": 0, "billShareSen": 0, "netSen": 1300}]}},
  {"name": "takeaway: packaging fee per unit carries SST, no service charge, rounds 4399 up to 4400", "input": {"orderType": "takeaway", "tableId": null, "sstRegistered": true, "cashRounding": "nearest_5_sen", "rules": [{"rateBp": 1000, "orderTypes": ["dine_in"], "tableIds": null, "productIds": null}], "lines": [{"productId": "p-latte", "unitPriceSen": 1300, "qty": 2, "sstRateBp": 600, "takeawayFeeSen": 100, "voided": false}, {"productId": "p-cake", "unitPriceSen": 1250, "qty": 1, "sstRateBp": 600, "takeawayFeeSen": 100, "voided": false}]}, "expected": {"subtotalSen": 3850, "serviceChargeSen": 0, "sstSen": 249, "takeawayFeeSen": 300, "beforeRoundingSen": 4399, "roundingSen": 1, "totalSen": 4400, "sstGroups": [{"rateBp": 600, "baseSen": 4150, "amountSen": 249}], "serviceChargeGroups": [], "grossSen": 3850, "catalogDiscountSen": 0, "itemDiscountSen": 0, "billDiscountSen": 0, "lines": [{"id": null, "catalogDiscountSen": 0, "itemDiscountSen": 0, "billShareSen": 0, "netSen": 2600}, {"id": null, "catalogDiscountSen": 0, "itemDiscountSen": 0, "billShareSen": 0, "netSen": 1250}]}},
  {"name": "0% SST item pays service charge but no SST", "input": {"orderType": "dine_in", "tableId": "t-1", "sstRegistered": true, "cashRounding": "nearest_5_sen", "rules": [{"rateBp": 1000, "orderTypes": ["dine_in"], "tableIds": null, "productIds": null}], "lines": [{"productId": "p-a", "unitPriceSen": 2400, "qty": 1, "sstRateBp": 600, "takeawayFeeSen": 0, "voided": false}, {"productId": "p-keychain", "unitPriceSen": 3500, "qty": 1, "sstRateBp": 0, "takeawayFeeSen": 0, "voided": false}]}, "expected": {"subtotalSen": 5900, "serviceChargeSen": 590, "sstSen": 144, "takeawayFeeSen": 0, "beforeRoundingSen": 6634, "roundingSen": 1, "totalSen": 6635, "sstGroups": [{"rateBp": 600, "baseSen": 2400, "amountSen": 144}], "serviceChargeGroups": [{"rateBp": 1000, "baseSen": 5900, "amountSen": 590}], "grossSen": 5900, "catalogDiscountSen": 0, "itemDiscountSen": 0, "billDiscountSen": 0, "lines": [{"id": null, "catalogDiscountSen": 0, "itemDiscountSen": 0, "billShareSen": 0, "netSen": 2400}, {"id": null, "catalogDiscountSen": 0, "itemDiscountSen": 0, "billShareSen": 0, "netSen": 3500}]}},
  {"name": "rounding: 1001 sen -> 1000 sen", "input": {"orderType": "dine_in", "tableId": "t-1", "sstRegistered": true, "cashRounding": "nearest_5_sen", "rules": [], "lines": [{"productId": "p-x", "unitPriceSen": 1001, "qty": 1, "sstRateBp": 0, "takeawayFeeSen": 0, "voided": false}]}, "expected": {"subtotalSen": 1001, "serviceChargeSen": 0, "sstSen": 0, "takeawayFeeSen": 0, "beforeRoundingSen": 1001, "roundingSen": -1, "totalSen": 1000, "sstGroups": [], "serviceChargeGroups": [], "grossSen": 1001, "catalogDiscountSen": 0, "itemDiscountSen": 0, "billDiscountSen": 0, "lines": [{"id": null, "catalogDiscountSen": 0, "itemDiscountSen": 0, "billShareSen": 0, "netSen": 1001}]}},
  {"name": "rounding: 1002 sen -> 1000 sen", "input": {"orderType": "dine_in", "tableId": "t-1", "sstRegistered": true, "cashRounding": "nearest_5_sen", "rules": [], "lines": [{"productId": "p-x", "unitPriceSen": 1002, "qty": 1, "sstRateBp": 0, "takeawayFeeSen": 0, "voided": false}]}, "expected": {"subtotalSen": 1002, "serviceChargeSen": 0, "sstSen": 0, "takeawayFeeSen": 0, "beforeRoundingSen": 1002, "roundingSen": -2, "totalSen": 1000, "sstGroups": [], "serviceChargeGroups": [], "grossSen": 1002, "catalogDiscountSen": 0, "itemDiscountSen": 0, "billDiscountSen": 0, "lines": [{"id": null, "catalogDiscountSen": 0, "itemDiscountSen": 0, "billShareSen": 0, "netSen": 1002}]}},
  {"name": "rounding: 1003 sen -> 1005 sen", "input": {"orderType": "dine_in", "tableId": "t-1", "sstRegistered": true, "cashRounding": "nearest_5_sen", "rules": [], "lines": [{"productId": "p-x", "unitPriceSen": 1003, "qty": 1, "sstRateBp": 0, "takeawayFeeSen": 0, "voided": false}]}, "expected": {"subtotalSen": 1003, "serviceChargeSen": 0, "sstSen": 0, "takeawayFeeSen": 0, "beforeRoundingSen": 1003, "roundingSen": 2, "totalSen": 1005, "sstGroups": [], "serviceChargeGroups": [], "grossSen": 1003, "catalogDiscountSen": 0, "itemDiscountSen": 0, "billDiscountSen": 0, "lines": [{"id": null, "catalogDiscountSen": 0, "itemDiscountSen": 0, "billShareSen": 0, "netSen": 1003}]}},
  {"name": "rounding: 1004 sen -> 1005 sen", "input": {"orderType": "dine_in", "tableId": "t-1", "sstRegistered": true, "cashRounding": "nearest_5_sen", "rules": [], "lines": [{"productId": "p-x", "unitPriceSen": 1004, "qty": 1, "sstRateBp": 0, "takeawayFeeSen": 0, "voided": false}]}, "expected": {"subtotalSen": 1004, "serviceChargeSen": 0, "sstSen": 0, "takeawayFeeSen": 0, "beforeRoundingSen": 1004, "roundingSen": 1, "totalSen": 1005, "sstGroups": [], "serviceChargeGroups": [], "grossSen": 1004, "catalogDiscountSen": 0, "itemDiscountSen": 0, "billDiscountSen": 0, "lines": [{"id": null, "catalogDiscountSen": 0, "itemDiscountSen": 0, "billShareSen": 0, "netSen": 1004}]}},
  {"name": "rounding: 1005 sen -> 1005 sen", "input": {"orderType": "dine_in", "tableId": "t-1", "sstRegistered": true, "cashRounding": "nearest_5_sen", "rules": [], "lines": [{"productId": "p-x", "unitPriceSen": 1005, "qty": 1, "sstRateBp": 0, "takeawayFeeSen": 0, "voided": false}]}, "expected": {"subtotalSen": 1005, "serviceChargeSen": 0, "sstSen": 0, "takeawayFeeSen": 0, "beforeRoundingSen": 1005, "roundingSen": 0, "totalSen": 1005, "sstGroups": [], "serviceChargeGroups": [], "grossSen": 1005, "catalogDiscountSen": 0, "itemDiscountSen": 0, "billDiscountSen": 0, "lines": [{"id": null, "catalogDiscountSen": 0, "itemDiscountSen": 0, "billShareSen": 0, "netSen": 1005}]}},
  {"name": "rounding: 1006 sen -> 1005 sen", "input": {"orderType": "dine_in", "tableId": "t-1", "sstRegistered": true, "cashRounding": "nearest_5_sen", "rules": [], "lines": [{"productId": "p-x", "unitPriceSen": 1006, "qty": 1, "sstRateBp": 0, "takeawayFeeSen": 0, "voided": false}]}, "expected": {"subtotalSen": 1006, "serviceChargeSen": 0, "sstSen": 0, "takeawayFeeSen": 0, "beforeRoundingSen": 1006, "roundingSen": -1, "totalSen": 1005, "sstGroups": [], "serviceChargeGroups": [], "grossSen": 1006, "catalogDiscountSen": 0, "itemDiscountSen": 0, "billDiscountSen": 0, "lines": [{"id": null, "catalogDiscountSen": 0, "itemDiscountSen": 0, "billShareSen": 0, "netSen": 1006}]}},
  {"name": "rounding: 1007 sen -> 1005 sen", "input": {"orderType": "dine_in", "tableId": "t-1", "sstRegistered": true, "cashRounding": "nearest_5_sen", "rules": [], "lines": [{"productId": "p-x", "unitPriceSen": 1007, "qty": 1, "sstRateBp": 0, "takeawayFeeSen": 0, "voided": false}]}, "expected": {"subtotalSen": 1007, "serviceChargeSen": 0, "sstSen": 0, "takeawayFeeSen": 0, "beforeRoundingSen": 1007, "roundingSen": -2, "totalSen": 1005, "sstGroups": [], "serviceChargeGroups": [], "grossSen": 1007, "catalogDiscountSen": 0, "itemDiscountSen": 0, "billDiscountSen": 0, "lines": [{"id": null, "catalogDiscountSen": 0, "itemDiscountSen": 0, "billShareSen": 0, "netSen": 1007}]}},
  {"name": "rounding: 1008 sen -> 1010 sen", "input": {"orderType": "dine_in", "tableId": "t-1", "sstRegistered": true, "cashRounding": "nearest_5_sen", "rules": [], "lines": [{"productId": "p-x", "unitPriceSen": 1008, "qty": 1, "sstRateBp": 0, "takeawayFeeSen": 0, "voided": false}]}, "expected": {"subtotalSen": 1008, "serviceChargeSen": 0, "sstSen": 0, "takeawayFeeSen": 0, "beforeRoundingSen": 1008, "roundingSen": 2, "totalSen": 1010, "sstGroups": [], "serviceChargeGroups": [], "grossSen": 1008, "catalogDiscountSen": 0, "itemDiscountSen": 0, "billDiscountSen": 0, "lines": [{"id": null, "catalogDiscountSen": 0, "itemDiscountSen": 0, "billShareSen": 0, "netSen": 1008}]}},
  {"name": "rounding: 1009 sen -> 1010 sen", "input": {"orderType": "dine_in", "tableId": "t-1", "sstRegistered": true, "cashRounding": "nearest_5_sen", "rules": [], "lines": [{"productId": "p-x", "unitPriceSen": 1009, "qty": 1, "sstRateBp": 0, "takeawayFeeSen": 0, "voided": false}]}, "expected": {"subtotalSen": 1009, "serviceChargeSen": 0, "sstSen": 0, "takeawayFeeSen": 0, "beforeRoundingSen": 1009, "roundingSen": 1, "totalSen": 1010, "sstGroups": [], "serviceChargeGroups": [], "grossSen": 1009, "catalogDiscountSen": 0, "itemDiscountSen": 0, "billDiscountSen": 0, "lines": [{"id": null, "catalogDiscountSen": 0, "itemDiscountSen": 0, "billShareSen": 0, "netSen": 1009}]}},
  {"name": "rounding off: 1003 sen stays 1003", "input": {"orderType": "dine_in", "tableId": "t-1", "sstRegistered": true, "cashRounding": "none", "rules": [], "lines": [{"productId": "p-x", "unitPriceSen": 1003, "qty": 1, "sstRateBp": 0, "takeawayFeeSen": 0, "voided": false}]}, "expected": {"subtotalSen": 1003, "serviceChargeSen": 0, "sstSen": 0, "takeawayFeeSen": 0, "beforeRoundingSen": 1003, "roundingSen": 0, "totalSen": 1003, "sstGroups": [], "serviceChargeGroups": [], "grossSen": 1003, "catalogDiscountSen": 0, "itemDiscountSen": 0, "billDiscountSen": 0, "lines": [{"id": null, "catalogDiscountSen": 0, "itemDiscountSen": 0, "billShareSen": 0, "netSen": 1003}]}},
  {"name": "voided line is excluded", "input": {"orderType": "dine_in", "tableId": "t-1", "sstRegistered": true, "cashRounding": "nearest_5_sen", "rules": [{"rateBp": 1000, "orderTypes": ["dine_in"], "tableIds": null, "productIds": null}], "lines": [{"productId": "p-a", "unitPriceSen": 2400, "qty": 1, "sstRateBp": 600, "takeawayFeeSen": 0, "voided": true}, {"productId": "p-b", "unitPriceSen": 1300, "qty": 1, "sstRateBp": 600, "takeawayFeeSen": 0, "voided": false}]}, "expected": {"subtotalSen": 1300, "serviceChargeSen": 130, "sstSen": 78, "takeawayFeeSen": 0, "beforeRoundingSen": 1508, "roundingSen": 2, "totalSen": 1510, "sstGroups": [{"rateBp": 600, "baseSen": 1300, "amountSen": 78}], "serviceChargeGroups": [{"rateBp": 1000, "baseSen": 1300, "amountSen": 130}], "grossSen": 1300, "catalogDiscountSen": 0, "itemDiscountSen": 0, "billDiscountSen": 0, "lines": [{"id": null, "catalogDiscountSen": 0, "itemDiscountSen": 0, "billShareSen": 0, "netSen": 1300}]}},
  {"name": "service-charge rules: table rule matches first on the VIP table", "input": {"orderType": "dine_in", "tableId": "t-vip", "sstRegistered": true, "cashRounding": "nearest_5_sen", "rules": [{"rateBp": 1000, "orderTypes": ["dine_in"], "tableIds": ["t-vip"], "productIds": null}, {"rateBp": 500, "orderTypes": ["dine_in"], "tableIds": null, "productIds": ["p-cake"]}], "lines": [{"productId": "p-latte", "unitPriceSen": 1300, "qty": 1, "sstRateBp": 600, "takeawayFeeSen": 0, "voided": false}, {"productId": "p-cake", "unitPriceSen": 1500, "qty": 1, "sstRateBp": 600, "takeawayFeeSen": 0, "voided": false}]}, "expected": {"subtotalSen": 2800, "serviceChargeSen": 280, "sstSen": 168, "takeawayFeeSen": 0, "beforeRoundingSen": 3248, "roundingSen": 2, "totalSen": 3250, "sstGroups": [{"rateBp": 600, "baseSen": 2800, "amountSen": 168}], "serviceChargeGroups": [{"rateBp": 1000, "baseSen": 2800, "amountSen": 280}], "grossSen": 2800, "catalogDiscountSen": 0, "itemDiscountSen": 0, "billDiscountSen": 0, "lines": [{"id": null, "catalogDiscountSen": 0, "itemDiscountSen": 0, "billShareSen": 0, "netSen": 1300}, {"id": null, "catalogDiscountSen": 0, "itemDiscountSen": 0, "billShareSen": 0, "netSen": 1500}]}},
  {"name": "service-charge rules: elsewhere only the cake rule matches", "input": {"orderType": "dine_in", "tableId": "t-2", "sstRegistered": true, "cashRounding": "nearest_5_sen", "rules": [{"rateBp": 1000, "orderTypes": ["dine_in"], "tableIds": ["t-vip"], "productIds": null}, {"rateBp": 500, "orderTypes": ["dine_in"], "tableIds": null, "productIds": ["p-cake"]}], "lines": [{"productId": "p-latte", "unitPriceSen": 1300, "qty": 1, "sstRateBp": 600, "takeawayFeeSen": 0, "voided": false}, {"productId": "p-cake", "unitPriceSen": 1500, "qty": 1, "sstRateBp": 600, "takeawayFeeSen": 0, "voided": false}]}, "expected": {"subtotalSen": 2800, "serviceChargeSen": 75, "sstSen": 168, "takeawayFeeSen": 0, "beforeRoundingSen": 3043, "roundingSen": 2, "totalSen": 3045, "sstGroups": [{"rateBp": 600, "baseSen": 2800, "amountSen": 168}], "serviceChargeGroups": [{"rateBp": 500, "baseSen": 1500, "amountSen": 75}], "grossSen": 2800, "catalogDiscountSen": 0, "itemDiscountSen": 0, "billDiscountSen": 0, "lines": [{"id": null, "catalogDiscountSen": 0, "itemDiscountSen": 0, "billShareSen": 0, "netSen": 1300}, {"id": null, "catalogDiscountSen": 0, "itemDiscountSen": 0, "billShareSen": 0, "netSen": 1500}]}},
  {"name": "SST per rate group, not per line: 2 x 11.55 at 6% is 1.39 (per line would be 1.38)", "input": {"orderType": "dine_in", "tableId": "t-1", "sstRegistered": true, "cashRounding": "nearest_5_sen", "rules": [{"rateBp": 1000, "orderTypes": ["dine_in"], "tableIds": null, "productIds": null}], "lines": [{"productId": "p-a", "unitPriceSen": 1155, "qty": 1, "sstRateBp": 600, "takeawayFeeSen": 0, "voided": false}, {"productId": "p-b", "unitPriceSen": 1155, "qty": 1, "sstRateBp": 600, "takeawayFeeSen": 0, "voided": false}, {"productId": "p-c", "unitPriceSen": 990, "qty": 1, "sstRateBp": 800, "takeawayFeeSen": 0, "voided": false}]}, "expected": {"subtotalSen": 3300, "serviceChargeSen": 330, "sstSen": 218, "takeawayFeeSen": 0, "beforeRoundingSen": 3848, "roundingSen": 2, "totalSen": 3850, "sstGroups": [{"rateBp": 600, "baseSen": 2310, "amountSen": 139}, {"rateBp": 800, "baseSen": 990, "amountSen": 79}], "serviceChargeGroups": [{"rateBp": 1000, "baseSen": 3300, "amountSen": 330}], "grossSen": 3300, "catalogDiscountSen": 0, "itemDiscountSen": 0, "billDiscountSen": 0, "lines": [{"id": null, "catalogDiscountSen": 0, "itemDiscountSen": 0, "billShareSen": 0, "netSen": 1155}, {"id": null, "catalogDiscountSen": 0, "itemDiscountSen": 0, "billShareSen": 0, "netSen": 1155}, {"id": null, "catalogDiscountSen": 0, "itemDiscountSen": 0, "billShareSen": 0, "netSen": 990}]}},
  {"name": "half a sen rounds up: 24.75 x 6% = 1.485 -> 1.49", "input": {"orderType": "dine_in", "tableId": "t-1", "sstRegistered": true, "cashRounding": "nearest_5_sen", "rules": [], "lines": [{"productId": "p-a", "unitPriceSen": 2475, "qty": 1, "sstRateBp": 600, "takeawayFeeSen": 0, "voided": false}]}, "expected": {"subtotalSen": 2475, "serviceChargeSen": 0, "sstSen": 149, "takeawayFeeSen": 0, "beforeRoundingSen": 2624, "roundingSen": 1, "totalSen": 2625, "sstGroups": [{"rateBp": 600, "baseSen": 2475, "amountSen": 149}], "serviceChargeGroups": [], "grossSen": 2475, "catalogDiscountSen": 0, "itemDiscountSen": 0, "billDiscountSen": 0, "lines": [{"id": null, "catalogDiscountSen": 0, "itemDiscountSen": 0, "billShareSen": 0, "netSen": 2475}]}},
  {"name": "branch not SST-registered: no SST", "input": {"orderType": "dine_in", "tableId": "t-1", "sstRegistered": false, "cashRounding": "nearest_5_sen", "rules": [{"rateBp": 1000, "orderTypes": ["dine_in"], "tableIds": null, "productIds": null}], "lines": [{"productId": "p-a", "unitPriceSen": 2400, "qty": 1, "sstRateBp": 600, "takeawayFeeSen": 0, "voided": false}]}, "expected": {"subtotalSen": 2400, "serviceChargeSen": 240, "sstSen": 0, "takeawayFeeSen": 0, "beforeRoundingSen": 2640, "roundingSen": 0, "totalSen": 2640, "sstGroups": [], "serviceChargeGroups": [{"rateBp": 1000, "baseSen": 2400, "amountSen": 240}], "grossSen": 2400, "catalogDiscountSen": 0, "itemDiscountSen": 0, "billDiscountSen": 0, "lines": [{"id": null, "catalogDiscountSen": 0, "itemDiscountSen": 0, "billShareSen": 0, "netSen": 2400}]}},
  {"name": "takeaway rule: service charge on the item only, SST on item + fee", "input": {"orderType": "takeaway", "tableId": null, "sstRegistered": true, "cashRounding": "nearest_5_sen", "rules": [{"rateBp": 1000, "orderTypes": ["dine_in", "takeaway"], "tableIds": null, "productIds": null}], "lines": [{"productId": "p-a", "unitPriceSen": 1000, "qty": 1, "sstRateBp": 600, "takeawayFeeSen": 100, "voided": false}]}, "expected": {"subtotalSen": 1000, "serviceChargeSen": 100, "sstSen": 66, "takeawayFeeSen": 100, "beforeRoundingSen": 1266, "roundingSen": -1, "totalSen": 1265, "sstGroups": [{"rateBp": 600, "baseSen": 1100, "amountSen": 66}], "serviceChargeGroups": [{"rateBp": 1000, "baseSen": 1000, "amountSen": 100}], "grossSen": 1000, "catalogDiscountSen": 0, "itemDiscountSen": 0, "billDiscountSen": 0, "lines": [{"id": null, "catalogDiscountSen": 0, "itemDiscountSen": 0, "billShareSen": 0, "netSen": 1000}]}},
  {"name": "takeaway: the fee of a 0% SST item is untaxed", "input": {"orderType": "takeaway", "tableId": null, "sstRegistered": true, "cashRounding": "nearest_5_sen", "rules": [{"rateBp": 1000, "orderTypes": ["dine_in"], "tableIds": null, "productIds": null}], "lines": [{"productId": "p-a", "unitPriceSen": 1000, "qty": 1, "sstRateBp": 600, "takeawayFeeSen": 100, "voided": false}, {"productId": "p-keychain", "unitPriceSen": 2000, "qty": 1, "sstRateBp": 0, "takeawayFeeSen": 50, "voided": false}]}, "expected": {"subtotalSen": 3000, "serviceChargeSen": 0, "sstSen": 66, "takeawayFeeSen": 150, "beforeRoundingSen": 3216, "roundingSen": -1, "totalSen": 3215, "sstGroups": [{"rateBp": 600, "baseSen": 1100, "amountSen": 66}], "serviceChargeGroups": [], "grossSen": 3000, "catalogDiscountSen": 0, "itemDiscountSen": 0, "billDiscountSen": 0, "lines": [{"id": null, "catalogDiscountSen": 0, "itemDiscountSen": 0, "billShareSen": 0, "netSen": 1000}, {"id": null, "catalogDiscountSen": 0, "itemDiscountSen": 0, "billShareSen": 0, "netSen": 2000}]}},
  {"name": "packaging fee is ignored on a dine-in bill", "input": {"orderType": "dine_in", "tableId": "t-1", "sstRegistered": true, "cashRounding": "nearest_5_sen", "rules": [], "lines": [{"productId": "p-a", "unitPriceSen": 1000, "qty": 2, "sstRateBp": 0, "takeawayFeeSen": 100, "voided": false}]}, "expected": {"subtotalSen": 2000, "serviceChargeSen": 0, "sstSen": 0, "takeawayFeeSen": 0, "beforeRoundingSen": 2000, "roundingSen": 0, "totalSen": 2000, "sstGroups": [], "serviceChargeGroups": [], "grossSen": 2000, "catalogDiscountSen": 0, "itemDiscountSen": 0, "billDiscountSen": 0, "lines": [{"id": null, "catalogDiscountSen": 0, "itemDiscountSen": 0, "billShareSen": 0, "netSen": 2000}]}},
  {"name": "merge: a takeaway merged into table t-1 keeps its packaging fee, the fee's SST and its own service-charge rule", "input": {"orderType": "dine_in", "tableId": "t-1", "sstRegistered": true, "cashRounding": "nearest_5_sen", "rules": [{"rateBp": 1000, "orderTypes": ["dine_in", "takeaway"], "tableIds": ["t-1"], "productIds": null}, {"rateBp": 500, "orderTypes": ["takeaway"], "tableIds": null, "productIds": null}], "lines": [{"productId": "p-a", "unitPriceSen": 1200, "qty": 1, "sstRateBp": 600, "takeawayFeeSen": 0, "voided": false}, {"productId": "p-b", "unitPriceSen": 1000, "qty": 2, "sstRateBp": 600, "takeawayFeeSen": 100, "voided": false, "orderType": "takeaway"}, {"productId": "p-c", "unitPriceSen": 500, "qty": 1, "sstRateBp": 0, "takeawayFeeSen": 50, "voided": false, "orderType": "takeaway"}]}, "expected": {"subtotalSen": 3700, "serviceChargeSen": 245, "sstSen": 204, "takeawayFeeSen": 250, "beforeRoundingSen": 4399, "roundingSen": 1, "totalSen": 4400, "sstGroups": [{"rateBp": 600, "baseSen": 3400, "amountSen": 204}], "serviceChargeGroups": [{"rateBp": 500, "baseSen": 2500, "amountSen": 125}, {"rateBp": 1000, "baseSen": 1200, "amountSen": 120}], "grossSen": 3700, "catalogDiscountSen": 0, "itemDiscountSen": 0, "billDiscountSen": 0, "lines": [{"id": null, "catalogDiscountSen": 0, "itemDiscountSen": 0, "billShareSen": 0, "netSen": 1200}, {"id": null, "catalogDiscountSen": 0, "itemDiscountSen": 0, "billShareSen": 0, "netSen": 2000}, {"id": null, "catalogDiscountSen": 0, "itemDiscountSen": 0, "billShareSen": 0, "netSen": 500}]}},
  {"name": "staff meal: a 50% catalog discount halves each line before service charge and SST", "input": {"orderType": "dine_in", "tableId": "t-1", "sstRegistered": true, "cashRounding": "nearest_5_sen", "rules": [{"rateBp": 1000, "orderTypes": ["dine_in"], "tableIds": null, "productIds": null}], "lines": [{"id": "i-1", "productId": "p-i-1", "unitPriceSen": 4300, "qty": 1, "sstRateBp": 600, "takeawayFeeSen": 0, "voided": false, "catalogDiscountBp": 5000}, {"id": "i-2", "productId": "p-i-2", "unitPriceSen": 1300, "qty": 2, "sstRateBp": 600, "takeawayFeeSen": 0, "voided": false, "catalogDiscountBp": 5000}]}, "expected": {"subtotalSen": 3450, "serviceChargeSen": 345, "sstSen": 207, "takeawayFeeSen": 0, "beforeRoundingSen": 4002, "roundingSen": -2, "totalSen": 4000, "sstGroups": [{"rateBp": 600, "baseSen": 3450, "amountSen": 207}], "serviceChargeGroups": [{"rateBp": 1000, "baseSen": 3450, "amountSen": 345}], "grossSen": 6900, "catalogDiscountSen": 3450, "itemDiscountSen": 0, "billDiscountSen": 0, "lines": [{"id": "i-1", "catalogDiscountSen": 2150, "itemDiscountSen": 0, "billShareSen": 0, "netSen": 2150}, {"id": "i-2", "catalogDiscountSen": 1300, "itemDiscountSen": 0, "billShareSen": 0, "netSen": 1300}]}},
  {"name": "item amount and item percent, then a 10% bill discount shared pro rata", "input": {"orderType": "dine_in", "tableId": "t-2", "sstRegistered": true, "cashRounding": "nearest_5_sen", "rules": [{"rateBp": 1000, "orderTypes": ["dine_in"], "tableIds": null, "productIds": null}], "lines": [{"id": "i-1", "productId": "p-i-1", "unitPriceSen": 2000, "qty": 1, "sstRateBp": 600, "takeawayFeeSen": 0, "voided": false, "discount": {"kind": "amount", "value": 500}}, {"id": "i-2", "productId": "p-i-2", "unitPriceSen": 1500, "qty": 2, "sstRateBp": 600, "takeawayFeeSen": 0, "voided": false, "discount": {"kind": "percent", "value": 1000}}, {"id": "i-3", "productId": "p-i-3", "unitPriceSen": 800, "qty": 1, "sstRateBp": 600, "takeawayFeeSen": 0, "voided": false}], "billDiscount": {"kind": "percent", "value": 1000}}, "expected": {"subtotalSen": 5000, "serviceChargeSen": 450, "sstSen": 270, "takeawayFeeSen": 0, "beforeRoundingSen": 5220, "roundingSen": 0, "totalSen": 5220, "sstGroups": [{"rateBp": 600, "baseSen": 4500, "amountSen": 270}], "serviceChargeGroups": [{"rateBp": 1000, "baseSen": 4500, "amountSen": 450}], "grossSen": 5800, "catalogDiscountSen": 0, "itemDiscountSen": 800, "billDiscountSen": 500, "lines": [{"id": "i-1", "catalogDiscountSen": 0, "itemDiscountSen": 500, "billShareSen": 150, "netSen": 1350}, {"id": "i-2", "catalogDiscountSen": 0, "itemDiscountSen": 300, "billShareSen": 270, "netSen": 2430}, {"id": "i-3", "catalogDiscountSen": 0, "itemDiscountSen": 0, "billShareSen": 80, "netSen": 720}]}},
  {"name": "a bill discount over two SST rates: each rate is taxed on its shared-down base", "input": {"orderType": "takeaway", "tableId": null, "sstRegistered": true, "cashRounding": "nearest_5_sen", "rules": [{"rateBp": 1000, "orderTypes": ["dine_in"], "tableIds": null, "productIds": null}], "lines": [{"id": "i-1", "productId": "p-i-1", "unitPriceSen": 3000, "qty": 1, "sstRateBp": 600, "takeawayFeeSen": 0, "voided": false}, {"id": "i-2", "productId": "p-i-2", "unitPriceSen": 1000, "qty": 1, "sstRateBp": 800, "takeawayFeeSen": 0, "voided": false}, {"id": "i-3", "productId": "p-i-3", "unitPriceSen": 500, "qty": 1, "sstRateBp": 0, "takeawayFeeSen": 0, "voided": false}], "billDiscount": {"kind": "amount", "value": 1000}}, "expected": {"subtotalSen": 4500, "serviceChargeSen": 0, "sstSen": 202, "takeawayFeeSen": 0, "beforeRoundingSen": 3702, "roundingSen": -2, "totalSen": 3700, "sstGroups": [{"rateBp": 600, "baseSen": 2333, "amountSen": 140}, {"rateBp": 800, "baseSen": 778, "amountSen": 62}], "serviceChargeGroups": [], "grossSen": 4500, "catalogDiscountSen": 0, "itemDiscountSen": 0, "billDiscountSen": 1000, "lines": [{"id": "i-1", "catalogDiscountSen": 0, "itemDiscountSen": 0, "billShareSen": 667, "netSen": 2333}, {"id": "i-2", "catalogDiscountSen": 0, "itemDiscountSen": 0, "billShareSen": 222, "netSen": 778}, {"id": "i-3", "catalogDiscountSen": 0, "itemDiscountSen": 0, "billShareSen": 111, "netSen": 389}]}},
  {"name": "an amount bill discount is capped at what is left after an item is voided", "input": {"orderType": "dine_in", "tableId": "t-3", "sstRegistered": true, "cashRounding": "nearest_5_sen", "rules": [], "lines": [{"id": "i-1", "productId": "p-i-1", "unitPriceSen": 1000, "qty": 1, "sstRateBp": 0, "takeawayFeeSen": 0, "voided": true}, {"id": "i-2", "productId": "p-i-2", "unitPriceSen": 600, "qty": 1, "sstRateBp": 0, "takeawayFeeSen": 0, "voided": false}], "billDiscount": {"kind": "amount", "value": 1000}}, "expected": {"subtotalSen": 600, "serviceChargeSen": 0, "sstSen": 0, "takeawayFeeSen": 0, "beforeRoundingSen": 0, "roundingSen": 0, "totalSen": 0, "sstGroups": [], "serviceChargeGroups": [], "grossSen": 600, "catalogDiscountSen": 0, "itemDiscountSen": 0, "billDiscountSen": 600, "lines": [{"id": "i-2", "catalogDiscountSen": 0, "itemDiscountSen": 0, "billShareSen": 600, "netSen": 0}]}},
  {"name": "an item amount discount larger than the line stops at the line", "input": {"orderType": "dine_in", "tableId": "t-4", "sstRegistered": true, "cashRounding": "nearest_5_sen", "rules": [], "lines": [{"id": "i-1", "productId": "p-i-1", "unitPriceSen": 900, "qty": 1, "sstRateBp": 600, "takeawayFeeSen": 0, "voided": false, "discount": {"kind": "amount", "value": 1500}}, {"id": "i-2", "productId": "p-i-2", "unitPriceSen": 1100, "qty": 1, "sstRateBp": 600, "takeawayFeeSen": 0, "voided": false}]}, "expected": {"subtotalSen": 1100, "serviceChargeSen": 0, "sstSen": 66, "takeawayFeeSen": 0, "beforeRoundingSen": 1166, "roundingSen": -1, "totalSen": 1165, "sstGroups": [{"rateBp": 600, "baseSen": 1100, "amountSen": 66}], "serviceChargeGroups": [], "grossSen": 2000, "catalogDiscountSen": 0, "itemDiscountSen": 900, "billDiscountSen": 0, "lines": [{"id": "i-1", "catalogDiscountSen": 0, "itemDiscountSen": 900, "billShareSen": 0, "netSen": 0}, {"id": "i-2", "catalogDiscountSen": 0, "itemDiscountSen": 0, "billShareSen": 0, "netSen": 1100}]}},
  {"name": "takeaway: the packaging fee is never discounted", "input": {"orderType": "takeaway", "tableId": null, "sstRegistered": true, "cashRounding": "nearest_5_sen", "rules": [{"rateBp": 500, "orderTypes": ["takeaway"], "tableIds": null, "productIds": null}], "lines": [{"id": "i-1", "productId": "p-i-1", "unitPriceSen": 1300, "qty": 2, "sstRateBp": 600, "takeawayFeeSen": 100, "voided": false}], "billDiscount": {"kind": "percent", "value": 5000}}, "expected": {"subtotalSen": 2600, "serviceChargeSen": 65, "sstSen": 90, "takeawayFeeSen": 200, "beforeRoundingSen": 1655, "roundingSen": 0, "totalSen": 1655, "sstGroups": [{"rateBp": 600, "baseSen": 1500, "amountSen": 90}], "serviceChargeGroups": [{"rateBp": 500, "baseSen": 1300, "amountSen": 65}], "grossSen": 2600, "catalogDiscountSen": 0, "itemDiscountSen": 0, "billDiscountSen": 1300, "lines": [{"id": "i-1", "catalogDiscountSen": 0, "itemDiscountSen": 0, "billShareSen": 1300, "netSen": 1300}]}},
  {"name": "leftover sen of a bill discount: a tie goes to the earlier line", "input": {"orderType": "dine_in", "tableId": "t-5", "sstRegistered": true, "cashRounding": "nearest_5_sen", "rules": [], "lines": [{"id": "i-1", "productId": "p-i-1", "unitPriceSen": 100, "qty": 1, "sstRateBp": 0, "takeawayFeeSen": 0, "voided": false}, {"id": "i-2", "productId": "p-i-2", "unitPriceSen": 100, "qty": 1, "sstRateBp": 0, "takeawayFeeSen": 0, "voided": false}, {"id": "i-3", "productId": "p-i-3", "unitPriceSen": 100, "qty": 1, "sstRateBp": 0, "takeawayFeeSen": 0, "voided": false}], "billDiscount": {"kind": "amount", "value": 100}}, "expected": {"subtotalSen": 300, "serviceChargeSen": 0, "sstSen": 0, "takeawayFeeSen": 0, "beforeRoundingSen": 200, "roundingSen": 0, "totalSen": 200, "sstGroups": [], "serviceChargeGroups": [], "grossSen": 300, "catalogDiscountSen": 0, "itemDiscountSen": 0, "billDiscountSen": 100, "lines": [{"id": "i-1", "catalogDiscountSen": 0, "itemDiscountSen": 0, "billShareSen": 34, "netSen": 66}, {"id": "i-2", "catalogDiscountSen": 0, "itemDiscountSen": 0, "billShareSen": 33, "netSen": 67}, {"id": "i-3", "catalogDiscountSen": 0, "itemDiscountSen": 0, "billShareSen": 33, "netSen": 67}]}},
  {"name": "leftover sen on a tiny bill: the largest line runs out of room and the next takes the rest", "input": {"orderType": "dine_in", "tableId": "t-6", "sstRegistered": true, "cashRounding": "none", "rules": [], "lines": [{"id": "i-1", "productId": "p-i-1", "unitPriceSen": 1, "qty": 1, "sstRateBp": 0, "takeawayFeeSen": 0, "voided": false}, {"id": "i-2", "productId": "p-i-2", "unitPriceSen": 1, "qty": 1, "sstRateBp": 0, "takeawayFeeSen": 0, "voided": false}, {"id": "i-3", "productId": "p-i-3", "unitPriceSen": 1, "qty": 1, "sstRateBp": 0, "takeawayFeeSen": 0, "voided": false}], "billDiscount": {"kind": "amount", "value": 2}}, "expected": {"subtotalSen": 3, "serviceChargeSen": 0, "sstSen": 0, "takeawayFeeSen": 0, "beforeRoundingSen": 1, "roundingSen": 0, "totalSen": 1, "sstGroups": [], "serviceChargeGroups": [], "grossSen": 3, "catalogDiscountSen": 0, "itemDiscountSen": 0, "billDiscountSen": 2, "lines": [{"id": "i-1", "catalogDiscountSen": 0, "itemDiscountSen": 0, "billShareSen": 1, "netSen": 0}, {"id": "i-2", "catalogDiscountSen": 0, "itemDiscountSen": 0, "billShareSen": 1, "netSen": 0}, {"id": "i-3", "catalogDiscountSen": 0, "itemDiscountSen": 0, "billShareSen": 0, "netSen": 1}]}},
  {"name": "staff meal 50%, a 10% item discount and an amount bill discount, rounded up", "input": {"orderType": "dine_in", "tableId": "t-7", "sstRegistered": true, "cashRounding": "nearest_5_sen", "rules": [{"rateBp": 1000, "orderTypes": ["dine_in"], "tableIds": null, "productIds": null}], "lines": [{"id": "i-1", "productId": "p-i-1", "unitPriceSen": 2500, "qty": 1, "sstRateBp": 600, "takeawayFeeSen": 0, "voided": false, "catalogDiscountBp": 5000, "discount": {"kind": "percent", "value": 1000}}, {"id": "i-2", "productId": "p-i-2", "unitPriceSen": 1890, "qty": 1, "sstRateBp": 600, "takeawayFeeSen": 0, "voided": false, "catalogDiscountBp": 5000}], "billDiscount": {"kind": "amount", "value": 300}}, "expected": {"subtotalSen": 2070, "serviceChargeSen": 177, "sstSen": 106, "takeawayFeeSen": 0, "beforeRoundingSen": 2053, "roundingSen": 2, "totalSen": 2055, "sstGroups": [{"rateBp": 600, "baseSen": 1770, "amountSen": 106}], "serviceChargeGroups": [{"rateBp": 1000, "baseSen": 1770, "amountSen": 177}], "grossSen": 4390, "catalogDiscountSen": 2195, "itemDiscountSen": 125, "billDiscountSen": 300, "lines": [{"id": "i-1", "catalogDiscountSen": 1250, "itemDiscountSen": 125, "billShareSen": 164, "netSen": 961}, {"id": "i-2", "catalogDiscountSen": 945, "itemDiscountSen": 0, "billShareSen": 136, "netSen": 809}]}}
]
$vectors$;
  r record;
begin
  if jsonb_array_length(v_vectors) <> 32 then raise exception 'FAIL vectors: expected 32, got %', jsonb_array_length(v_vectors); end if;
  for r in select v from jsonb_array_elements(v_vectors) v loop
    if pos_compute_bill(r.v->'input') <> r.v->'expected' then
      raise exception 'FAIL vector "%": got %', r.v->>'name', pos_compute_bill(r.v->'input');
    end if;
  end loop;
  perform pg_temp.done('R17');
end $$;

-- ── R18. The guest functions: the list, starting and cancelling a code, the birthday state ──
do $$
declare
  v_list jsonb;
  v_bday uuid := (select id from member_rewards where kind = 'birthday');
  v_month integer := extract(month from now() at time zone 'Asia/Kuala_Lumpur');
begin
  perform set_config('request.jwt.claims', '', true);
  perform pg_temp.member('N', '+60129990015', 120);
  v_list := member_rewards_list(pg_temp.tok('N'));
  perform pg_temp.check((v_list->>'enabled')::boolean and (v_list->>'points')::integer = 120, 'R18 list head: ' || v_list::text);
  perform pg_temp.check(v_list->'rewards' = jsonb_build_array(
      jsonb_build_object('id', pg_temp.id('any'), 'name', 'VR Any drink', 'kind', 'points', 'pointsCost', 150, 'ready', false, 'missing', 30,
                         'slots', jsonb_build_array(jsonb_build_object('slotNo', 1, 'label', 'Drink', 'capSen', 1800))),
      jsonb_build_object('id', pg_temp.id('combo'), 'name', 'VR Drink + cake', 'kind', 'points', 'pointsCost', 300, 'ready', false, 'missing', 180,
                         'slots', jsonb_build_array(jsonb_build_object('slotNo', 1, 'label', 'Drink', 'capSen', 1800),
                                                    jsonb_build_object('slotNo', 2, 'label', 'Cake', 'capSen', 1800)))),
    'R18 list rewards: ' || (v_list->'rewards')::text);
  perform pg_temp.check(v_list->'birthday' = jsonb_build_object('set', false, 'day', null, 'month', null, 'due', false, 'used', false),
                        'R18 birthday not set: ' || (v_list->'birthday')::text);
  perform pg_temp.check(v_list->'next' = jsonb_build_object('name', 'VR Any drink', 'missing', 30), 'R18 next: ' || (v_list->'next')::text);
  -- starting refused
  perform pg_temp.check(member_redeem_start(pg_temp.tok('N'), pg_temp.id('any')) = jsonb_build_object('ok', false, 'reason', 'not_enough'), 'R18 not_enough');
  perform pg_temp.check(member_redeem_start(pg_temp.tok('N'), gen_random_uuid()) = jsonb_build_object('ok', false, 'reason', 'unknown_reward'), 'R18 unknown reward');
  perform pg_temp.check(member_redeem_start(pg_temp.tok('N'), (select id from member_rewards where name = 'Any drink' and not is_active limit 1))
                          = jsonb_build_object('ok', false, 'reason', 'unknown_reward'), 'R18 a switched-off reward');
  perform pg_temp.check(not exists (select 1 from member_redemptions where member_id = pg_temp.id('N')), 'R18 refused starts store nothing');
  -- the birthday dessert: not due without a birthday; due in the birthday month; not when set in that month this year
  update member_rewards set is_active = true where id = v_bday;
  perform pg_temp.check(member_redeem_start(pg_temp.tok('N'), v_bday) = jsonb_build_object('ok', false, 'reason', 'not_due'), 'R18 birthday not set → not_due');
  update members set birthday_day = 1, birthday_month = v_month, birthday_set_at = now() - interval '2 years' where id = pg_temp.id('N');
  v_list := member_rewards_list(pg_temp.tok('N'));
  perform pg_temp.check(v_list->'birthday' = jsonb_build_object('set', true, 'day', 1, 'month', v_month, 'due', true, 'used', false)
                        and v_list->'rewards'->0->>'kind' = 'birthday' and (v_list->'rewards'->0->>'ready')::boolean,
                        'R18 birthday due: ' || v_list::text);
  perform pg_temp.check((member_redeem_start(pg_temp.tok('N'), v_bday)->>'ok')::boolean, 'R18 birthday code');
  update members set birthday_set_at = now() where id = pg_temp.id('N');
  v_list := member_rewards_list(pg_temp.tok('N'));
  perform pg_temp.check((v_list->'birthday'->>'due')::boolean = false
                        and not exists (select 1 from jsonb_array_elements(v_list->'rewards') r where r->>'kind' = 'birthday'),
                        'R18 a birthday set in its own month waits a year: ' || v_list::text);
  perform pg_temp.check(member_redeem_start(pg_temp.tok('N'), v_bday) = jsonb_build_object('ok', false, 'reason', 'not_due'), 'R18 not_due this year');
  update member_rewards set is_active = false where id = v_bday;
  -- cancel: the pending code goes
  perform pg_temp.member('O', '+60129990016', 400);
  perform pg_temp.code('O', 'any');
  perform member_redeem_cancel(pg_temp.tok('O'));
  perform pg_temp.check(not exists (select 1 from member_redemptions where member_id = pg_temp.id('O') and status = 'pending')
                        and exists (select 1 from member_redemptions where member_id = pg_temp.id('O') and status = 'cancelled'), 'R18 cancel');
  perform pg_temp.check(pg_temp.bal('O') = 400, 'R18 no points move on a code or a cancel');
  -- every reward affordable → no next
  v_list := member_rewards_list(pg_temp.tok('O'));
  perform pg_temp.check(v_list->'next' = 'null'::jsonb and (v_list->'rewards'->1->>'ready')::boolean, 'R18 nothing next: ' || v_list::text);
  -- a dead token
  perform pg_temp.check(member_rewards_list('no-such-token-0000') is null and member_redeem_start('no-such-token-0000', pg_temp.id('any')) is null,
                        'R18 a dead token → null');
  perform member_redeem_cancel('no-such-token-0000');
  perform pg_temp.done('R18');
end $$;

-- ── R19. The birthday dessert through pos_reward_apply; "any purchase" = another line with something to pay ──
do $$
declare
  v_bday uuid := (select id from member_rewards where kind = 'birthday');
  v_month integer := extract(month from now() at time zone 'Asia/Kuala_Lumpur');
  v_year integer := extract(year from now() at time zone 'Asia/Kuala_Lumpur');
  v_b uuid; v_c uuid; v_l uuid; v_t uuid; v_code text; v_res jsonb; v_red uuid; v_k uuid;
begin
  perform pg_temp.put('bday', v_bday);
  update member_rewards set is_active = true where id = v_bday;
  update member_reward_slots set category_ids = array[pg_temp.id('cakes')] where reward_id = v_bday;
  perform pg_temp.member('P', '+60129990019', 400);
  update members set birthday_day = 1, birthday_month = v_month, birthday_set_at = now() - interval '2 years' where id = pg_temp.id('P');
  perform pg_temp.act(pg_temp.id('dev'));
  v_b := pg_temp.bill(null, array['cake', 'latte', 'toast']);
  perform pg_temp.attach(v_b, 'P');
  v_c := pg_temp.item(v_b, 'cake'); v_l := pg_temp.item(v_b, 'latte'); v_t := pg_temp.item(v_b, 'toast');
  v_code := pg_temp.code('P', 'bday');
  -- the wrong month
  update members set birthday_month = v_month % 12 + 1 where id = pg_temp.id('P');
  perform pg_temp.err(pg_temp.apply(v_b, 'bday', array[v_c], v_code), 'The birthday dessert is not due.', 'R19 wrong month');
  -- set during its own month this year
  update members set birthday_month = v_month, birthday_set_at = now() where id = pg_temp.id('P');
  perform pg_temp.err(pg_temp.apply(v_b, 'bday', array[v_c], v_code), 'The birthday dessert is not due.', 'R19 set in its own month');
  update members set birthday_set_at = now() - interval '2 years' where id = pg_temp.id('P');
  -- no other line with something to pay: toast voided, latte 100% off, then the latte's whole amount off
  update order_items set voided_at = now(), void_reason = 'verify' where id = v_t;
  update order_items set discount_kind = 'percent', discount_value = 10000, discount_reason = 'verify',
                         discount_approved_by = pg_temp.id('sup'), discount_by = pg_temp.id('cashier'), discount_at = now()
   where id = v_l;
  perform pg_temp.err(pg_temp.apply(v_b, 'bday', array[v_c], v_code), 'The birthday dessert comes with any purchase.', 'R19 a 100% line');
  update order_items set discount_kind = 'amount', discount_value = 1400 where id = v_l;
  perform pg_temp.err(pg_temp.apply(v_b, 'bday', array[v_c], v_code), 'The birthday dessert comes with any purchase.', 'R19 a line taken whole');
  update order_items set catalog_discount_bp = 10000, discount_kind = null, discount_value = null, discount_reason = null,
                         discount_approved_by = null, discount_by = null, discount_at = null
   where id = v_l;
  perform pg_temp.err(pg_temp.apply(v_b, 'bday', array[v_c], v_code), 'The birthday dessert comes with any purchase.', 'R19 a 100% Staff Meal line');
  perform pg_temp.check(pg_temp.clean(v_b), 'R19 the refusals wrote nothing');
  -- a paying line: a 13.00 amount off leaves 1.00 → applied, 0 points, no ledger row, the year set
  update order_items set catalog_discount_bp = 0, discount_kind = 'amount', discount_value = 1300, discount_reason = 'verify',
                         discount_approved_by = pg_temp.id('sup'), discount_by = pg_temp.id('cashier'), discount_at = now()
   where id = v_l;
  v_res := pg_temp.apply(v_b, 'bday', array[v_c], v_code);
  perform pg_temp.check(v_res = jsonb_build_object('ok', true, 'points', 400), 'R19 birthday applied: ' || v_res::text);
  v_red := (select reward_redemption_id from order_items where id = v_c);
  perform pg_temp.check((select discount_value from order_items where id = v_c) = 800
                        and (select status = 'applied' and birthday_year = v_year and points_cost = 0 from member_redemptions where id = v_red)
                        and not exists (select 1 from member_points where redemption_id = v_red)
                        and pg_temp.bal('P') = 400, 'R19 0 points moved, no ledger row, birthday_year set');
  perform pg_temp.err(pg_temp.apply(v_b, 'bday', array[v_c], '000000'), 'This bill already has the birthday dessert.', 'R19 twice on a bill');
  -- a second use this year, on another bill (a WhatsApp code: the sheet will not start one)
  perform pg_temp.check(member_redeem_start(pg_temp.tok('P'), v_bday) = jsonb_build_object('ok', false, 'reason', 'not_due'), 'R19 the sheet: used');
  v_b := pg_temp.bill(null, array['cake', 'toast']);
  perform pg_temp.attach(v_b, 'P');
  v_k := (pos_reward_send(v_b, v_bday)->>'redemptionId')::uuid;
  perform pg_temp.check(member_redeem_code_set(v_k, '333333', false)->>'status' = 'ok', 'R19 code set');
  perform pg_temp.err(pg_temp.apply(v_b, 'bday', array[pg_temp.item(v_b, 'cake')], '333333'),
                      'The birthday dessert was already used this year.', 'R19 second use this year');
  -- remove gives it back (nothing in the ledger); a re-apply is not blocked by the once-a-year index
  v_b := (select bill_id from member_redemptions where id = v_red);
  v_res := pos_reward_remove(v_b, v_red);
  perform pg_temp.check(v_res = jsonb_build_object('ok', true, 'points', 400) and (select status from member_redemptions where id = v_red) = 'returned'
                        and not exists (select 1 from member_points where redemption_id = v_red), 'R19 remove: ' || v_res::text);
  v_res := pg_temp.apply(v_b, 'bday', array[v_c], pg_temp.code('P', 'bday'));
  perform pg_temp.check(v_res = jsonb_build_object('ok', true, 'points', 400), 'R19 re-apply after remove: ' || v_res::text);
  -- the reverse order. A points reward first, then the dessert: no paying line left → refused
  perform pg_temp.member('Q', '+60129990020', 400);
  update members set birthday_day = 2, birthday_month = v_month, birthday_set_at = now() - interval '2 years' where id = pg_temp.id('Q');
  v_b := pg_temp.bill('r2', array['latte', 'cake']);
  perform pg_temp.attach(v_b, 'Q');
  perform pg_temp.check((pg_temp.apply(v_b, 'any', array[pg_temp.item(v_b, 'latte')], pg_temp.code('Q', 'any'))->>'ok')::boolean, 'R19 Q any drink');
  perform pg_temp.err(pg_temp.apply(v_b, 'bday', array[pg_temp.item(v_b, 'cake')], pg_temp.code('Q', 'bday')),
                      'The birthday dessert comes with any purchase.', 'R19 dessert after a reward that leaves nothing to pay');
  -- the dessert first, then a points reward on the only paying line → refused; with another paying line → ok
  v_b := pg_temp.bill('r1', array['latte', 'cake']);
  perform pg_temp.attach(v_b, 'Q');
  perform pg_temp.check((pg_temp.apply(v_b, 'bday', array[pg_temp.item(v_b, 'cake')], pg_temp.code('Q', 'bday'))->>'ok')::boolean, 'R19 Q dessert');
  v_code := pg_temp.code('Q', 'any');
  perform pg_temp.err(pg_temp.apply(v_b, 'any', array[pg_temp.item(v_b, 'latte')], v_code),
                      'The birthday dessert comes with any purchase.', 'R19 a reward that leaves the dessert alone');
  perform pg_temp.check(pg_temp.bill('r1', array['toast']) = v_b, 'R19 a second order on the table''s bill');
  v_res := pg_temp.apply(v_b, 'any', array[pg_temp.item(v_b, 'latte')], v_code);
  perform pg_temp.check((v_res->>'ok')::boolean and (select count(*) from member_redemptions where bill_id = v_b and status = 'applied') = 2,
                        'R19 dessert + a reward with the toast to pay: ' || v_res::text);
  update member_rewards set is_active = false where id = v_bday;
  perform pg_temp.done('R19');
end $$;

-- ── B1. Welcome bonus: the first token (a confirmed sign-in) gives 30, once; switched off gives nothing ──
do $$
declare
  v_m uuid; v_o uuid;
begin
  update member_settings set welcome_points = 30, returning_points = 50 where id;
  insert into members(phone) values ('+60129990101') returning id into v_m;
  perform pg_temp.put('W', v_m);
  insert into member_tokens(member_id, token_hash, expires_at) values (v_m, pg_temp.hash(pg_temp.tok('W')), now() + interval '1 day');
  perform pg_temp.check((select count(*) from member_points where member_id = v_m) = 1
                        and (select kind = 'bonus' and points = 30 and reason = 'welcome' and bill_id is null
                               from member_points where member_id = v_m),
                        'B1 one bonus row +30 welcome');
  perform pg_temp.check((select welcome_at = now() and points = 30 from members where id = v_m) and pg_temp.sum_ok('W'),
                        'B1 welcome_at set, balance 30');
  insert into member_tokens(member_id, token_hash, expires_at) values (v_m, pg_temp.hash('tok-W2-verify-0001'), now() + interval '1 day');
  perform pg_temp.check((select count(*) from member_points where member_id = v_m) = 1 and pg_temp.bal('W') = 30, 'B1 a second token: no second row');
  -- switched off: nothing, and the bonus waits
  update member_settings set rewards_enabled = false where id;
  insert into members(phone) values ('+60129990102') returning id into v_o;
  insert into member_tokens(member_id, token_hash, expires_at) values (v_o, pg_temp.hash('tok-W3-verify-0001'), now() + interval '1 day');
  perform pg_temp.check(not exists (select 1 from member_points where member_id = v_o)
                        and (select welcome_at is null and points = 0 from members where id = v_o), 'B1 switched off: no row, welcome_at null');
  update member_settings set rewards_enabled = true where id;
  -- welcome points 0: welcome_at is set, no row
  update member_settings set welcome_points = 0 where id;
  insert into member_tokens(member_id, token_hash, expires_at) values (v_o, pg_temp.hash('tok-W4-verify-0001'), now() + interval '1 day');
  perform pg_temp.check(not exists (select 1 from member_points where member_id = v_o)
                        and (select welcome_at is not null from members where id = v_o), 'B1 welcome points 0: welcome_at set, no row');
  update member_settings set welcome_points = 30 where id;
  -- a member signed in before rewards were on (old token, welcome_at null) gets the bonus on the next member_me, once
  update member_settings set rewards_enabled = false where id;
  insert into members(phone) values ('+60129990112') returning id into v_m;
  insert into member_tokens(member_id, token_hash, expires_at) values (v_m, pg_temp.hash(pg_temp.tok('MW')), now() + interval '1 day');
  perform set_config('request.jwt.claims', '', true);
  perform pg_temp.check((member_me(pg_temp.tok('MW'))->>'points')::integer = 0
                        and not exists (select 1 from member_points where member_id = v_m)
                        and (select welcome_at is null from members where id = v_m), 'B1 member_me while switched off: nothing');
  update member_settings set rewards_enabled = true where id;
  perform pg_temp.check((member_me(pg_temp.tok('MW'))->>'points')::integer = 30, 'B1 member_me gives the welcome bonus');
  perform pg_temp.check((member_me(pg_temp.tok('MW'))->>'points')::integer = 30
                        and (select count(*) from member_points where member_id = v_m and kind = 'bonus' and reason = 'welcome') = 1
                        and (select count(*) from member_points where member_id = v_m) = 1, 'B1 two member_me calls: exactly one bonus');
  perform pg_temp.done('B1');
end $$;

-- ── B2. Returning bonus for a listed number; a WhatsApp code is a first confirmation, before the balance check ──
do $$
declare
  v_m uuid; v_b uuid; v_k uuid; v_res jsonb;
begin
  insert into member_legacy_phones(phone) values ('+60129990103') on conflict do nothing;
  insert into members(phone) values ('+60129990103') returning id into v_m;
  insert into member_tokens(member_id, token_hash, expires_at) values (v_m, pg_temp.hash('tok-RT-verify-0001'), now() + interval '1 day');
  perform pg_temp.check((select count(*) from member_points where member_id = v_m) = 1
                        and (select kind = 'bonus' and points = 50 and reason = 'returning' from member_points where member_id = v_m)
                        and (select points from members where id = v_m) = 50, 'B2 returning +50');
  -- a member added at the till by number, 130 points, never confirmed: a WhatsApp code adds 30 first, then 150 is used
  insert into members(phone) values ('+60129990104') returning id into v_m;
  perform pg_temp.put('WA', v_m);
  perform member_points_add(v_m, 'adjust', 130, null, null, null, 'verify', pg_temp.id('owner'));
  perform pg_temp.act(pg_temp.id('dev'));
  v_b := pg_temp.bill(null, array['latte']);
  perform pg_temp.attach(v_b, 'WA');
  v_k := (pos_reward_send(v_b, pg_temp.id('any'))->>'redemptionId')::uuid;
  perform pg_temp.check(member_redeem_code_set(v_k, '444444', false)->>'status' = 'ok', 'B2 code set');
  v_res := pg_temp.apply(v_b, 'any', array[pg_temp.item(v_b, 'latte')], '444444');
  perform pg_temp.check(v_res = jsonb_build_object('ok', true, 'points', 10), 'B2 apply after the welcome: ' || v_res::text);
  perform pg_temp.check((select count(*) from member_points where member_id = v_m and kind = 'bonus' and reason = 'welcome' and points = 30) = 1
                        and (select welcome_at is not null from members where id = v_m) and pg_temp.sum_ok('WA'), 'B2 the welcome row came with the code');
  update member_settings set welcome_points = 0, returning_points = 0 where id;   -- later members start at their own balance
  perform pg_temp.done('B2');
end $$;

-- ── B3. The member sets the birthday once; the owner can change or clear it ──
do $$
declare
  v_m uuid;
begin
  perform set_config('request.jwt.claims', '', true);
  v_m := pg_temp.member('BD', '+60129990105', 0);
  perform pg_temp.check(member_set_birthday(pg_temp.tok('BD'), 31, 2) = jsonb_build_object('ok', false, 'reason', 'invalid'), 'B3 31 Feb invalid');
  perform pg_temp.check(member_set_birthday(pg_temp.tok('BD'), 0, 5) = jsonb_build_object('ok', false, 'reason', 'invalid'), 'B3 day 0 invalid');
  perform pg_temp.check(member_set_birthday(pg_temp.tok('BD'), 5, 13) = jsonb_build_object('ok', false, 'reason', 'invalid'), 'B3 month 13 invalid');
  perform pg_temp.check(member_set_birthday(pg_temp.tok('BD'), null, 5) = jsonb_build_object('ok', false, 'reason', 'invalid'), 'B3 null invalid');
  perform pg_temp.check((select birthday_set_at is null from members where id = v_m), 'B3 invalid stores nothing');
  perform pg_temp.check(member_set_birthday(pg_temp.tok('BD'), 29, 2) = jsonb_build_object('ok', true), 'B3 29 Feb ok');
  perform pg_temp.check((select birthday_day = 29 and birthday_month = 2 and birthday_set_at = now() from members where id = v_m), 'B3 stored');
  perform pg_temp.check(member_set_birthday(pg_temp.tok('BD'), 1, 3) = jsonb_build_object('ok', false, 'reason', 'already_set'), 'B3 already_set');
  perform pg_temp.check((select birthday_day = 29 and birthday_month = 2 from members where id = v_m), 'B3 already_set changes nothing');
  perform pg_temp.check(member_set_birthday('no-such-token-0000', 1, 3) is null, 'B3 a dead token → null');
  -- the owner
  perform pg_temp.act(pg_temp.id('owner'));
  perform member_birthday_set(v_m, 15, 7);
  perform pg_temp.check((select birthday_day = 15 and birthday_month = 7 and birthday_set_at = now() - interval '1 year' from members where id = v_m),
                        'B3 the owner changes it, usable this year');
  perform pg_temp.expect_error(format('select member_birthday_set(%L, 31, 4)', v_m), 'That birthday is not a real date.', 'B3 owner 31 Apr');
  perform pg_temp.expect_error(format('select member_birthday_set(%L, 1, null)', v_m), 'That birthday is not a real date.', 'B3 owner half a date');
  perform pg_temp.expect_error(format('select member_birthday_set(%L, 1, 1)', gen_random_uuid()), 'Member not found', 'B3 owner unknown member');
  perform member_birthday_set(v_m, null, null);
  perform pg_temp.check((select birthday_day is null and birthday_month is null and birthday_set_at is null from members where id = v_m),
                        'B3 the owner clears it');
  perform pg_temp.check(member_set_birthday(pg_temp.tok('BD'), 1, 3) = jsonb_build_object('ok', true), 'B3 after a clear the member sets it again');
  -- a cashier is not the owner
  perform pg_temp.act(pg_temp.id('cashier'));
  perform pg_temp.expect_error(format('select member_birthday_set(%L, 1, 1)', v_m), 'Only the owner can do this.', 'B3 a cashier');
  perform pg_temp.done('B3');
end $$;

-- ── B4. Birthday due: in the birthday month, not when set during it this year, and once a year ──
do $$
declare
  v_month integer := extract(month from now() at time zone 'Asia/Kuala_Lumpur');
  v_year integer := extract(year from now() at time zone 'Asia/Kuala_Lumpur');
  v_m uuid; v_list jsonb;
  v_bday uuid := (select id from member_rewards where kind = 'birthday');
begin
  perform set_config('request.jwt.claims', '', true);
  update member_rewards set is_active = true where id = v_bday;
  v_m := pg_temp.member('BD4', '+60129990106', 0);
  update members set birthday_day = 1, birthday_month = v_month, birthday_set_at = now() - interval '40 days' where id = v_m;
  v_list := member_rewards_list(pg_temp.tok('BD4'));
  perform pg_temp.check((v_list->'birthday'->>'due')::boolean and not (v_list->'birthday'->>'used')::boolean
                        and exists (select 1 from jsonb_array_elements(v_list->'rewards') r where r->>'kind' = 'birthday'),
                        'B4 set 40 days ago: due: ' || v_list::text);
  update members set birthday_set_at = now() where id = v_m;
  v_list := member_rewards_list(pg_temp.tok('BD4'));
  perform pg_temp.check(not (v_list->'birthday'->>'due')::boolean, 'B4 set this month: not due');
  update members set birthday_set_at = now() - interval '40 days' where id = v_m;
  insert into member_redemptions(member_id, reward_id, reward_name, points_cost, source, status, birthday_year, applied_at)
  values (v_m, v_bday, 'Birthday dessert', 0, 'sheet', 'applied', v_year, now());
  v_list := member_rewards_list(pg_temp.tok('BD4'));
  perform pg_temp.check((v_list->'birthday'->>'used')::boolean
                        and not exists (select 1 from jsonb_array_elements(v_list->'rewards') r where r->>'kind' = 'birthday'),
                        'B4 used this year: ' || v_list::text);
  update member_rewards set is_active = false where id = v_bday;
  perform pg_temp.done('B4');
end $$;

-- ── B5. The birthday dessert needs a paying line: the dessert alone is refused; with a drink it applies for 0 points ──
do $$
declare
  v_month integer := extract(month from now() at time zone 'Asia/Kuala_Lumpur');
  v_bday uuid := (select id from member_rewards where kind = 'birthday');
  v_b uuid; v_code text; v_res jsonb; v_red uuid;
begin
  update member_rewards set is_active = true where id = v_bday;
  update member_reward_slots set category_ids = array[pg_temp.id('cakes')] where reward_id = v_bday;
  perform pg_temp.member('BD5', '+60129990107', 0);
  update members set birthday_day = 3, birthday_month = v_month, birthday_set_at = now() - interval '2 years' where id = pg_temp.id('BD5');
  perform pg_temp.act(pg_temp.id('dev'));
  v_b := pg_temp.bill('r3', array['cake']);
  perform pg_temp.attach(v_b, 'BD5');
  v_code := pg_temp.code('BD5', 'bday');
  perform pg_temp.err(pg_temp.apply(v_b, 'bday', array[pg_temp.item(v_b, 'cake')], v_code),
                      'The birthday dessert comes with any purchase.', 'B5 the dessert alone');
  perform pg_temp.check(pg_temp.clean(v_b), 'B5 refused wrote nothing');
  perform pg_temp.check(pg_temp.bill('r3', array['latte']) = v_b, 'B5 a drink on the same bill');
  v_res := pg_temp.apply(v_b, 'bday', array[pg_temp.item(v_b, 'cake')], v_code);
  perform pg_temp.check(v_res = jsonb_build_object('ok', true, 'points', 0), 'B5 applied with a drink: ' || v_res::text);
  v_red := (select reward_redemption_id from order_items where id = pg_temp.item(v_b, 'cake'));
  perform pg_temp.check(v_red is not null and not exists (select 1 from member_points where redemption_id = v_red)
                        and not exists (select 1 from member_points where member_id = pg_temp.id('BD5')) and pg_temp.bal('BD5') = 0,
                        'B5 0 points moved, no ledger row');
  update member_rewards set is_active = false where id = v_bday;
  perform pg_temp.done('B5');
end $$;

-- ── B6. Expiry: more than expiry_months since the latest credit (a ledger row with points > 0; joining, if none) ──
-- a member's credit rows dated p_age ago
create function pg_temp.age(p_key text, p_age interval) returns void
language sql as $$
  update member_points set created_at = now() - p_age where member_id = pg_temp.id(p_key) and points > 0;
  update members set last_visit_at = now() - p_age, joined_at = now() - p_age - interval '1 month' where id = pg_temp.id(p_key);
$$;
create function pg_temp.expired(p_key text) returns boolean
language sql as $$ select exists (select 1 from member_points where member_id = pg_temp.id(p_key) and kind = 'expire') $$;
do $$
declare
  v_n integer; v_x3 uuid;
begin
  perform pg_temp.member('X1', '+60129990108', 64);  perform pg_temp.age('X1', '13 months');
  perform pg_temp.member('X2', '+60129990109', 64);  perform pg_temp.age('X2', '11 months');
  -- no credit row at all: joining is the clock
  v_x3 := pg_temp.member('X3', '+60129990110', 0);
  update members set points = 40, last_visit_at = null, joined_at = now() - interval '13 months' where id = v_x3;
  -- 13 months since the last visit, then a credit today: a bonus, a positive adjust; a negative adjust is no credit
  perform pg_temp.member('X5', '+60129990113', 64);  perform pg_temp.age('X5', '13 months');
  perform member_points_add_r(pg_temp.id('X5'), 'bonus', 30, null, 'welcome', null, null);
  perform pg_temp.member('X6', '+60129990114', 64);  perform pg_temp.age('X6', '13 months');
  perform member_points_add(pg_temp.id('X6'), 'adjust', 5, null, null, null, 'verify', pg_temp.id('owner'));
  perform pg_temp.member('X7', '+60129990115', 64);  perform pg_temp.age('X7', '13 months');
  perform member_points_add(pg_temp.id('X7'), 'adjust', -4, null, null, null, 'verify', pg_temp.id('owner'));
  -- the boundary: just under and just over 12 months
  perform pg_temp.member('X8', '+60129990116', 64);  perform pg_temp.age('X8', interval '12 months' - interval '1 second');
  perform pg_temp.member('X9', '+60129990117', 64);  perform pg_temp.age('X9', interval '12 months' + interval '1 second');
  -- rewards switched off: nobody expires
  update member_settings set rewards_enabled = false where id;
  perform pg_temp.check(member_expire_points() = 0, 'B6 switched off returns 0');
  perform pg_temp.check(not pg_temp.expired('X1') and not pg_temp.expired('X3') and pg_temp.bal('X1') = 64 and pg_temp.bal('X3') = 40,
                        'B6 switched off: a 13-month-old member keeps the points');
  update member_settings set rewards_enabled = true where id;
  -- 0 = never
  update member_settings set expiry_months = 0 where id;
  perform pg_temp.check(member_expire_points() = 0, 'B6 expiry_months 0 returns 0');
  perform pg_temp.check(not pg_temp.expired('X1') and not pg_temp.expired('X9'), 'B6 expiry_months 0: nobody');
  update member_settings set expiry_months = 12 where id;
  v_n := member_expire_points();
  perform pg_temp.check(v_n >= 4, 'B6 at least X1, X3, X7, X9: ' || v_n);
  perform pg_temp.check((select count(*) from member_points where member_id = pg_temp.id('X1') and kind = 'expire') = 1
                        and (select points from member_points where member_id = pg_temp.id('X1') and kind = 'expire') = -64
                        and pg_temp.bal('X1') = 0 and pg_temp.sum_ok('X1'), 'B6 13 months: one expire row -64, balance 0');
  perform pg_temp.check(not pg_temp.expired('X2') and pg_temp.bal('X2') = 64, 'B6 11 months: untouched');
  perform pg_temp.check((select points from member_points where member_id = v_x3 and kind = 'expire') = -40 and pg_temp.bal('X3') = 0,
                        'B6 no credit, joined 13 months ago: expired');
  perform pg_temp.check(not pg_temp.expired('X5') and pg_temp.bal('X5') = 94, 'B6 a bonus today restarts the clock');
  perform pg_temp.check(not pg_temp.expired('X6') and pg_temp.bal('X6') = 69, 'B6 a positive adjust today restarts the clock');
  perform pg_temp.check((select points from member_points where member_id = pg_temp.id('X7') and kind = 'expire') = -60
                        and pg_temp.bal('X7') = 0, 'B6 a negative adjust today does not restart the clock');
  perform pg_temp.check(not pg_temp.expired('X8') and pg_temp.bal('X8') = 64, 'B6 just under 12 months: untouched');
  perform pg_temp.check(pg_temp.expired('X9') and pg_temp.bal('X9') = 0, 'B6 just over 12 months: expired');
  perform member_expire_points();
  perform pg_temp.check((select count(*) from member_points where member_id in (pg_temp.id('X1'), v_x3, pg_temp.id('X7'), pg_temp.id('X9'))
                           and kind = 'expire') = 4, 'B6 a second run: no second row');
  perform pg_temp.done('B6');
end $$;

-- ── B7. The nightly run also expires pending codes past their time ──
do $$
declare
  v_m uuid; v_old uuid; v_wa uuid; v_new uuid;
begin
  v_m := pg_temp.member('X4', '+60129990111', 400);
  insert into member_redemptions(member_id, reward_id, reward_name, points_cost, source, code_hash, code_expires_at)
  values (v_m, pg_temp.id('any'), 'VR Any drink', 150, 'sheet', member_code_hash(v_m, '000001'), now() - interval '1 second') returning id into v_old;
  insert into member_redemptions(member_id, reward_id, reward_name, points_cost, source, created_at)
  values (v_m, pg_temp.id('any'), 'VR Any drink', 150, 'whatsapp', now() - interval '3 minutes') returning id into v_wa;
  insert into member_redemptions(member_id, reward_id, reward_name, points_cost, source, code_hash, code_expires_at)
  values (v_m, pg_temp.id('any'), 'VR Any drink', 150, 'sheet', member_code_hash(v_m, '000002'), now() + interval '4 minutes') returning id into v_new;
  perform member_expire_points();
  perform pg_temp.check((select status from member_redemptions where id = v_old) = 'expired', 'B7 a code past its time → expired');
  perform pg_temp.check((select status from member_redemptions where id = v_wa) = 'expired', 'B7 a WhatsApp row never given a code → expired');
  perform pg_temp.check((select status from member_redemptions where id = v_new) = 'pending', 'B7 a live code stays pending');
  -- switched off: stale codes still expire
  update member_settings set rewards_enabled = false where id;
  update member_redemptions set code_expires_at = now() - interval '1 second' where id = v_new;
  perform pg_temp.check(member_expire_points() = 0, 'B7 switched off returns 0');
  perform pg_temp.check((select status from member_redemptions where id = v_new) = 'expired', 'B7 switched off: a stale code still expires');
  update member_settings set rewards_enabled = true where id;
  perform pg_temp.check(pg_temp.bal('X4') = 400, 'B7 no points move');
  perform pg_temp.done('B7');
end $$;

-- ── B8. The rewards back office: list (back office), save (owner) ──
do $$
declare
  v_mgr  uuid := 'eeeeeeee-0000-0000-0000-0000000012c4';
  v_bday uuid := (select id from member_rewards where kind = 'birthday');
  v_list jsonb; v_rw jsonb; v_res jsonb; v_id uuid; v_cats jsonb;
begin
  perform pg_temp.act(pg_temp.id('owner'));
  insert into auth.users (id) values (v_mgr);
  insert into staff (id, name, rank, onboarding_completed, joined_at, system_role, branch_id)
  values (v_mgr, 'Verify RW Manager', 'trainee', true, current_date, 'manager', pg_temp.id('branch'));
  v_cats := jsonb_build_array(pg_temp.id('cakes'));
  -- the list
  v_list := member_rewards_admin_list();
  v_rw := (select r from jsonb_array_elements(v_list) r where (r->>'id')::uuid = pg_temp.id('combo'));
  perform pg_temp.check(v_rw = jsonb_build_object('id', pg_temp.id('combo'), 'name', 'VR Drink + cake', 'kind', 'points', 'pointsCost', 300,
                          'sortOrder', 92, 'isActive', true, 'slots', jsonb_build_array(
                            jsonb_build_object('slotNo', 1, 'label', 'Drink', 'capSen', 1800,
                                               'categoryIds', (select to_jsonb(category_ids) from member_reward_slots where reward_id = pg_temp.id('combo') and slot_no = 1)),
                            jsonb_build_object('slotNo', 2, 'label', 'Cake', 'capSen', 1800, 'categoryIds', v_cats))),
                        'B8 admin list shape: ' || coalesce(v_rw::text, 'null'));
  perform pg_temp.check(exists (select 1 from jsonb_array_elements(v_list) r where r->>'kind' = 'birthday' and not (r->>'isActive')::boolean),
                        'B8 the list holds inactive rewards too');
  -- edit cap and points
  v_rw := (select r from jsonb_array_elements(v_list) r where (r->>'id')::uuid = pg_temp.id('any'));
  v_rw := jsonb_set(jsonb_set(v_rw, '{pointsCost}', '120'), '{slots,0,capSen}', '1500');
  v_res := member_rewards_save(v_rw);
  perform pg_temp.check(v_res = v_rw, 'B8 save returns the saved row: ' || v_res::text);
  perform pg_temp.check((select points_cost from member_rewards where id = pg_temp.id('any')) = 120
                        and (select cap_sen from member_reward_slots where reward_id = pg_temp.id('any') and slot_no = 1) = 1500, 'B8 cap and points stored');
  -- a second slot
  v_rw := jsonb_set(v_rw, '{slots}', (v_rw->'slots') || jsonb_build_array(jsonb_build_object('slotNo', 2, 'label', 'Cake', 'capSen', 600, 'categoryIds', v_cats)));
  v_res := member_rewards_save(v_rw);
  perform pg_temp.check(jsonb_array_length(v_res->'slots') = 2 and (select count(*) from member_reward_slots where reward_id = pg_temp.id('any')) = 2,
                        'B8 a second slot: ' || v_res::text);
  -- back to one slot
  v_rw := jsonb_set(v_rw, '{slots}', jsonb_build_array(v_rw->'slots'->0));
  perform member_rewards_save(v_rw);
  perform pg_temp.check((select count(*) from member_reward_slots where reward_id = pg_temp.id('any')) = 1, 'B8 the slots are replaced');
  -- insert a new points reward
  v_res := member_rewards_save(jsonb_build_object('id', null, 'name', ' VR Cake ', 'kind', 'points', 'pointsCost', 80, 'sortOrder', 95,
                                'isActive', true, 'slots', jsonb_build_array(jsonb_build_object('slotNo', 1, 'label', 'Cake', 'capSen', 800, 'categoryIds', v_cats))));
  v_id := (v_res->>'id')::uuid;
  perform pg_temp.check(v_id is not null and v_res->>'name' = 'VR Cake' and (v_res->>'pointsCost')::integer = 80
                        and exists (select 1 from member_rewards where id = v_id and kind = 'points'), 'B8 insert: ' || v_res::text);
  -- refused
  perform pg_temp.expect_error(format('select member_rewards_save(%L)', jsonb_build_object('id', null, 'name', 'Another birthday', 'kind', 'birthday',
                                 'pointsCost', 0, 'slots', jsonb_build_array(jsonb_build_object('slotNo', 1, 'label', 'Cake', 'capSen', 800, 'categoryIds', v_cats)))),
                               'The birthday reward cannot be added.', 'B8 insert a birthday reward');
  perform pg_temp.expect_error(format('select member_rewards_save(%L)', jsonb_set(v_res, '{kind}', '"birthday"')),
                               'The kind of a reward cannot change.', 'B8 change the kind');
  perform pg_temp.expect_error(format('select member_rewards_save(%L)', jsonb_set(v_res, '{name}', '""')),
                               'A reward needs a name of 1 to 40 characters.', 'B8 empty name');
  perform pg_temp.expect_error(format('select member_rewards_save(%L)', jsonb_set(v_res, '{name}', to_jsonb(repeat('x', 41)))),
                               'A reward needs a name of 1 to 40 characters.', 'B8 long name');
  perform pg_temp.expect_error(format('select member_rewards_save(%L)', jsonb_set(v_res, '{pointsCost}', '0')),
                               'Points must be more than 0.', 'B8 points 0');
  perform pg_temp.expect_error(format('select member_rewards_save(%L)', jsonb_set(v_res, '{slots}', '[]')),
                               'A reward has one or two parts, numbered 1 and 2.', 'B8 no slot');
  perform pg_temp.expect_error(format('select member_rewards_save(%L)', jsonb_set(v_res, '{slots,0,slotNo}', '2')),
                               'A reward has one or two parts, numbered 1 and 2.', 'B8 slot numbered 2 alone');
  perform pg_temp.expect_error(format('select member_rewards_save(%L)', jsonb_set(v_res, '{slots,0,capSen}', '0')),
                               'Up to RM must be more than 0.', 'B8 cap 0');
  perform pg_temp.expect_error(format('select member_rewards_save(%L)', jsonb_set(v_res, '{slots,0,label}', '""')),
                               'Each part needs a label of 1 to 30 characters.', 'B8 empty label');
  perform pg_temp.expect_error(format('select member_rewards_save(%L)', jsonb_set(v_res, '{slots,0,categoryIds}', '[]')),
                               'Choose at least one category for each part.', 'B8 no category');
  perform pg_temp.expect_error(format('select member_rewards_save(%L)', jsonb_set(v_res, '{slots,0,categoryIds}', jsonb_build_array(gen_random_uuid()))),
                               'A category was not found.', 'B8 unknown category');
  perform pg_temp.expect_error(format('select member_rewards_save(%L)', jsonb_set(v_res, '{id}', to_jsonb(gen_random_uuid()))),
                               'Reward not found', 'B8 unknown id');
  -- limits
  perform pg_temp.expect_error(format('select member_rewards_save(%L)', jsonb_set(v_res, '{pointsCost}', '100001')),
                               'Enter a smaller number.', 'B8 points 100001');
  perform pg_temp.expect_error(format('select member_rewards_save(%L)', jsonb_set(v_res, '{slots,0,capSen}', '100001')),
                               'Enter a smaller number.', 'B8 cap 100001');
  perform pg_temp.expect_error(format('select member_rewards_save(%L)', jsonb_set(v_res, '{pointsCost}', '99999999999999')),
                               'Enter a smaller number.', 'B8 points beyond an integer');
  perform pg_temp.check((member_rewards_save(jsonb_set(jsonb_set(v_res, '{pointsCost}', '100000'), '{slots,0,capSen}', '100000'))->>'pointsCost')::integer = 100000,
                        'B8 100000 is allowed');
  -- malformed fields: one plain sentence
  perform pg_temp.expect_error(format('select member_rewards_save(%L)', t), 'That reward could not be saved. Check the fields and try again.', 'B8 malformed ' || t)
     from unnest(array[
       jsonb_set(v_res, '{id}', '"abc"')::text,
       jsonb_set(v_res, '{pointsCost}', '"abc"')::text,
       jsonb_set(v_res, '{pointsCost}', '1.5')::text,
       jsonb_set(v_res, '{sortOrder}', '"x"')::text,
       jsonb_set(v_res, '{isActive}', '"yes"')::text,
       jsonb_set(v_res, '{isActive}', '1')::text,
       jsonb_set(v_res, '{slots}', '"x"')::text,
       jsonb_set(v_res, '{slots,0}', '5')::text,
       jsonb_set(v_res, '{slots,0,slotNo}', '"one"')::text,
       jsonb_set(v_res, '{slots,0,capSen}', '"x"')::text,
       jsonb_set(v_res, '{slots,0,capSen}', '12.5')::text,
       jsonb_set(v_res, '{slots,0,categoryIds}', '"x"')::text,
       jsonb_set(v_res, '{slots,0,categoryIds}', '{"a": 1}')::text,
       jsonb_set(v_res, '{slots,0,categoryIds}', '[5]')::text,
       jsonb_set(jsonb_set(v_res, '{id}', 'null'), '{kind}', '"other"')::text,
       '[]', '"x"']) t;
  -- the birthday row: edited and switched off, its points stay 0
  v_rw := (select r from jsonb_array_elements(member_rewards_admin_list()) r where (r->>'id')::uuid = v_bday);
  v_res := member_rewards_save(jsonb_set(jsonb_set(jsonb_set(v_rw, '{name}', '"Birthday cake"'), '{isActive}', 'false'), '{pointsCost}', '50'));
  perform pg_temp.check(v_res->>'name' = 'Birthday cake' and not (v_res->>'isActive')::boolean and (v_res->>'pointsCost')::integer = 0
                        and (select kind = 'birthday' and points_cost = 0 from member_rewards where id = v_bday), 'B8 birthday edited: ' || v_res::text);
  perform pg_temp.expect_error(format('select member_rewards_save(%L)', jsonb_set(v_res, '{slots}', (v_res->'slots') || jsonb_build_array(
                                 jsonb_build_object('slotNo', 2, 'label', 'Drink', 'capSen', 800, 'categoryIds', v_cats)))),
                               'The birthday dessert has one item.', 'B8 birthday with two items');
  -- a manager (back office, not owner) reads, cannot save; a cashier cannot read
  perform pg_temp.act(v_mgr);
  perform pg_temp.check(jsonb_array_length(member_rewards_admin_list()) >= 3, 'B8 a manager reads the list');
  perform pg_temp.expect_error(format('select member_rewards_save(%L)', v_rw), 'Only the owner can do this.', 'B8 a manager saves');
  perform pg_temp.expect_error('select member_reward_settings_set(true, 30, 50, 12)', 'Only the owner can do this.', 'B8 a manager changes the reward settings');
  perform pg_temp.act(pg_temp.id('cashier'));
  perform pg_temp.expect_error('select member_rewards_admin_list()', 'You cannot see members.', 'B8 a cashier reads the list');
  -- the reward settings (owner)
  perform pg_temp.act(pg_temp.id('owner'));
  v_res := member_reward_settings_set(true, 40, 60, 6);
  perform pg_temp.check((v_res->>'rewardsEnabled')::boolean and (v_res->>'welcomePoints')::integer = 40 and (v_res->>'returningPoints')::integer = 60
                        and (v_res->>'expiryMonths')::integer = 6 and v_res ? 'rate' and v_res ? 'smsDailyCap', 'B8 reward settings: ' || v_res::text);
  v_res := member_reward_settings_set(null, null, null, 0);
  perform pg_temp.check((v_res->>'rewardsEnabled')::boolean and (v_res->>'welcomePoints')::integer = 40 and (v_res->>'expiryMonths')::integer = 0,
                        'B8 null keeps, 0 months = never: ' || v_res::text);
  perform pg_temp.expect_error('select member_reward_settings_set(null, -1, null, null)', 'Welcome points must be between 0 and 10000.', 'B8 welcome -1');
  perform pg_temp.expect_error('select member_reward_settings_set(null, null, 10001, null)', 'Returning member points must be between 0 and 10000.', 'B8 returning 10001');
  perform pg_temp.expect_error('select member_reward_settings_set(null, null, null, 121)', 'Points expire after 0 to 120 months.', 'B8 expiry 121');
  perform member_reward_settings_set(true, 30, 50, 12);
  perform pg_temp.done('B8');
end $$;

-- ── B9. The returning list: import (owner), stats (back office) ──
do $$
declare
  v_res jsonb;
begin
  perform pg_temp.act(pg_temp.id('owner'));
  delete from member_legacy_phones where true;
  v_res := member_legacy_import(array['012-345 6789', '0123', '+60123456789']);
  perform pg_temp.check(v_res = jsonb_build_object('accepted', 1, 'refused', 1, 'total', 1, 'joined', 0), 'B9 import: ' || v_res::text);
  perform pg_temp.check(exists (select 1 from member_legacy_phones where phone = '+60123456789'), 'B9 stored normalised');
  -- a listed number that is a live member counts as joined; blank lines are skipped
  v_res := member_legacy_import(array['0129990001', '', '  ', null, '0129990108']);
  perform pg_temp.check(v_res = jsonb_build_object('accepted', 2, 'refused', 0, 'total', 3, 'joined', 2), 'B9 import joined: ' || v_res::text);
  perform pg_temp.check(member_legacy_stats() = jsonb_build_object('total', 3, 'joined', 2), 'B9 stats: ' || member_legacy_stats()::text);
  perform pg_temp.expect_error(format('select member_legacy_import(%L::text[])', array(select '0123456789' from generate_series(1, 5001))),
                               'At most 5,000 numbers at a time.', 'B9 too many');
  perform pg_temp.act('eeeeeeee-0000-0000-0000-0000000012c4');
  perform pg_temp.check(member_legacy_stats() = jsonb_build_object('total', 3, 'joined', 2), 'B9 a manager reads the stats');
  perform pg_temp.expect_error('select member_legacy_import(array[''0123456789''])', 'Only the owner can do this.', 'B9 a manager imports');
  perform pg_temp.done('B9');
end $$;

-- ── B10. member_me, member_ledger, the settings JSON ──
do $$
declare
  v_me jsonb; v_led jsonb; v_e jsonb; v_pub jsonb;
begin
  perform set_config('request.jwt.claims', '', true);
  v_me := member_me(pg_temp.tok('W'));
  perform pg_temp.check((v_me->>'rewardsEnabled')::boolean, 'B10 member_me rewardsEnabled: ' || v_me::text);
  perform pg_temp.check(v_me->'expiryMonths' = '12'::jsonb, 'B10 member_me expiryMonths: ' || v_me::text);
  perform pg_temp.check(exists (select 1 from jsonb_array_elements(v_me->'entries') e where e->>'kind' = 'bonus' and e->>'reason' = 'welcome'
                                   and (e->>'points')::integer = 30), 'B10 member_me bonus welcome: ' || v_me::text);
  perform pg_temp.check(not exists (select 1 from jsonb_array_elements(v_me->'entries') e where not e ? 'reason'), 'B10 every entry has reason');
  -- an owner's adjust note stays in the back office: member_me returns its reason null
  perform member_points_add(pg_temp.id('W'), 'adjust', 5, null, null, null, 'owner note: verify', pg_temp.id('owner'));
  v_me := member_me(pg_temp.tok('W'));
  perform pg_temp.check(exists (select 1 from jsonb_array_elements(v_me->'entries') e where e->>'kind' = 'adjust' and (e->>'points')::integer = 5
                                   and e->'reason' = 'null'::jsonb),
                        'B10 member_me adjust reason null: ' || v_me::text);
  v_me := member_me(pg_temp.tok('A'));
  perform pg_temp.check(exists (select 1 from jsonb_array_elements(v_me->'entries') e where e->>'kind' = 'redeem' and e->>'reason' = 'VR Any drink'),
                        'B10 member_me redeem with the reward''s name: ' || v_me::text);
  v_pub := member_public_settings();
  perform pg_temp.check(v_pub = jsonb_build_object('qrEnabled', true, 'rate', 1, 'welcomePoints', 30, 'rewardsEnabled', true),
                        'B10 member_public_settings: ' || v_pub::text);
  perform pg_temp.act(pg_temp.id('owner'));
  update members set birthday_day = 9, birthday_month = 10 where id = pg_temp.id('A');
  v_led := member_ledger(pg_temp.id('A'));
  perform pg_temp.check((v_led->'member'->>'birthdayDay')::integer = 9 and (v_led->'member'->>'birthdayMonth')::integer = 10,
                        'B10 member_ledger birthday: ' || (v_led->'member')::text);
  v_e := (select e from jsonb_array_elements(v_led->'entries') e where e->>'kind' = 'redeem' limit 1);
  perform pg_temp.check(v_e->>'reason' = 'VR Any drink' and v_e->>'billNo' is not null, 'B10 member_ledger redeem reason: ' || coalesce(v_e::text, 'null'));
  perform pg_temp.check(exists (select 1 from jsonb_array_elements(v_led->'entries') e where e->>'kind' = 'redeem_return' and e->>'reason' = 'VR Any drink'),
                        'B10 member_ledger redeem_return reason');
  perform pg_temp.check(member_settings_get() ?& array['rate', 'qrEnabled', 'smsDailyCap', 'smsSentToday', 'rewardsEnabled', 'welcomePoints',
                                                       'returningPoints', 'expiryMonths'], 'B10 member_settings_get keys: ' || member_settings_get()::text);
  perform pg_temp.done('B10');
end $$;

-- ── B11. Roles, security definer and search_path of Task 2's functions; the trigger and the cron job ──
do $$
declare
  t text; r record; v_n integer := 0;
  v_anon  constant text[] := array['member_set_birthday(text,integer,integer)', 'member_public_settings()', 'member_me(text)'];
  v_staff constant text[] := array['member_birthday_set(uuid,integer,integer)', 'member_rewards_admin_list()', 'member_rewards_save(jsonb)',
                                   'member_reward_settings_set(boolean,integer,integer,integer)', 'member_legacy_import(text[])',
                                   'member_legacy_stats()', 'member_ledger(uuid)'];
  v_int   constant text[] := array['member_welcome(uuid)', 'member_tokens_welcome()', 'member_settings_json()', 'member_rewards_json(uuid)'];
begin
  foreach t in array v_anon loop
    perform pg_temp.check(has_function_privilege('anon', t, 'execute') and has_function_privilege('authenticated', t, 'execute'), 'B11 guests run ' || t);
  end loop;
  foreach t in array v_staff loop
    perform pg_temp.check(not has_function_privilege('anon', t, 'execute') and has_function_privilege('authenticated', t, 'execute'), 'B11 staff run ' || t);
  end loop;
  foreach t in array v_int loop
    perform pg_temp.check(not has_function_privilege('anon', t, 'execute') and not has_function_privilege('authenticated', t, 'execute')
                          and not has_function_privilege('public', t, 'execute'), 'B11 internal ' || t);
  end loop;
  perform pg_temp.check(not has_function_privilege('anon', 'member_expire_points()', 'execute')
                        and not has_function_privilege('authenticated', 'member_expire_points()', 'execute')
                        and has_function_privilege('service_role', 'member_expire_points()', 'execute'), 'B11 member_expire_points: service role only');
  for r in select p.oid::regprocedure::text as f, p.prosecdef,
                  exists (select 1 from unnest(coalesce(p.proconfig, '{}')) c where c like 'search_path=%') as has_path
             from pg_proc p
            where p.pronamespace = 'public'::regnamespace
              and p.proname in ('member_welcome', 'member_tokens_welcome', 'member_expire_points', 'member_set_birthday', 'member_birthday_set',
                                'member_rewards_json', 'member_rewards_admin_list', 'member_rewards_save', 'member_reward_settings_set',
                                'member_settings_json', 'member_legacy_import', 'member_legacy_stats', 'member_me', 'member_ledger',
                                'member_public_settings') loop
    v_n := v_n + 1;
    perform pg_temp.check(r.prosecdef, 'B11 security definer: ' || r.f);
    perform pg_temp.check(r.has_path, 'B11 search_path set: ' || r.f);
  end loop;
  perform pg_temp.check(v_n = 15, 'B11 the functions counted: ' || v_n);
  perform pg_temp.check(exists (select 1 from pg_trigger where not tgisinternal and tgname = 'member_tokens_welcome'
                                   and tgrelid = 'member_tokens'::regclass), 'B11 the welcome trigger');
  perform pg_temp.check(exists (select 1 from cron.job where jobname = 'member-expire-daily' and schedule = '0 20 * * *'
                                   and command like '%member_expire_points()%'), 'B11 the cron job member-expire-daily at 20:00 UTC');
  perform pg_temp.done('B11');
end $$;

-- ── F1. The seed re-run: a missing birthday reward comes back; the points rewards are not seeded again ──
-- (the last sections: the row made here would otherwise be the birthday reward of the R and B sections)
do $$
declare
  v_points integer := (select count(*) from member_rewards where kind = 'points');
  v_id uuid;
begin
  perform pg_temp.check(exists (select 1 from member_rewards where kind = 'birthday'), 'F1 a birthday reward before');
  -- no reward of kind 'birthday' (the old row stays for its redemptions, as a points reward)
  update member_rewards set kind = 'points', points_cost = 1 where kind = 'birthday';
  v_points := v_points + 1;
  perform member_rewards_seed();
  v_id := (select id from member_rewards where kind = 'birthday');
  perform pg_temp.check(v_id is not null and (select name = 'Birthday dessert' and points_cost = 0 from member_rewards where id = v_id),
                        'F1 the re-run seeds the birthday reward');
  perform pg_temp.check((select count(*) = 1 from member_reward_slots s where s.reward_id = v_id and s.slot_no = 1 and s.label = 'Dessert'
                           and s.cap_sen = 1800
                           and s.category_ids @> (select array_agg(id) from menu_categories where name in ('DESSERT', 'French Tart') and is_active)),
                        'F1 its slot: DESSERT and French Tart up to 18.00');
  perform pg_temp.check((select count(*) from member_rewards where kind = 'points') = v_points, 'F1 no points reward seeded again');
  perform member_rewards_seed();
  perform pg_temp.check((select count(*) from member_rewards where kind = 'birthday') = 1
                        and (select count(*) from member_rewards where kind = 'points') = v_points, 'F1 a second re-run adds nothing');
  perform pg_temp.check(not has_function_privilege('anon', 'member_rewards_seed()', 'execute')
                        and not has_function_privilege('authenticated', 'member_rewards_seed()', 'execute')
                        and (select prosecdef from pg_proc where oid = 'member_rewards_seed()'::regprocedure), 'F1 the seed is internal');
  perform pg_temp.done('F1');
end $$;

-- ── F2. One daily cap, both ways: today's WhatsApp reward codes stop a sign-in code too; the back office counts both ──
do $$
declare
  v_day  timestamptz := date_trunc('day', now() at time zone 'Asia/Kuala_Lumpur') at time zone 'Asia/Kuala_Lumpur';
  v_otps integer := (select count(*) from member_otps where created_at >= v_day);
  v_wa   integer := (select count(*) from member_redemptions where source = 'whatsapp' and code_hash is not null and created_at >= v_day);
  v_tok  text := (select qr_token from dining_tables where id = pg_temp.id('r1'));
begin
  perform pg_temp.check(v_wa >= 1 and v_tok is not null, 'F2 WhatsApp codes today (R13) and a QR table');
  perform pg_temp.act(pg_temp.id('owner'));
  perform pg_temp.check((member_settings_get()->>'smsSentToday')::integer = v_otps + v_wa, 'F2 Codes sent today counts both: '
                        || (member_settings_get()->>'smsSentToday') || ' vs ' || (v_otps + v_wa));
  update member_settings set sms_daily_cap = v_otps + v_wa where id;
  perform pg_temp.check(member_otp_request('0129990191', '10.9.9.1', pg_temp.hash('f2'), null, v_tok) = 'cap',
                        'F2 a sign-in code at the cap made of WhatsApp codes → cap');
  perform pg_temp.check((select count(*) from member_otps where created_at >= v_day) = v_otps, 'F2 the cap stores no code');
  update member_settings set sms_daily_cap = v_otps + v_wa + 1 where id;
  perform pg_temp.check(member_otp_request('0129990191', '10.9.9.1', pg_temp.hash('f2'), null, v_tok) = 'ok', 'F2 below the cap → ok');
  perform pg_temp.check((member_settings_get()->>'smsSentToday')::integer = v_otps + v_wa + 1, 'F2 the count moves with a sign-in code');
  update member_settings set sms_daily_cap = 300 where id;
  perform pg_temp.check(not has_function_privilege('anon', 'member_otp_request(text,text,text,text,text)', 'execute')
                        and not has_function_privilege('authenticated', 'member_otp_request(text,text,text,text,text)', 'execute')
                        and has_function_privilege('service_role', 'member_otp_request(text,text,text,text,text)', 'execute'),
                        'F2 member_otp_request: service role only');
  perform pg_temp.done('F2');
end $$;

-- ── F3. Deleting a member: the returning list, pending codes and birthday go; a bill holding a reward still refuses ──
do $$
declare
  v_m uuid; v_b uuid; v_code text; v_res jsonb;
begin
  -- refused while an open bill holds a reward (nothing changes)
  perform pg_temp.member('DX', '+60129990192', 200);
  perform pg_temp.act(pg_temp.id('dev'));
  v_b := pg_temp.bill(null, array['latte']);
  perform pg_temp.attach(v_b, 'DX');
  v_code := pg_temp.code('DX', 'any');
  v_res := pg_temp.apply(v_b, 'any', array[pg_temp.item(v_b, 'latte')], v_code);
  perform pg_temp.check((v_res->>'ok')::boolean, 'F3 a reward on an open bill: ' || v_res::text);
  perform pg_temp.act(pg_temp.id('owner'));
  perform pg_temp.expect_error(format('select member_delete(%L)', pg_temp.id('DX')), 'Remove the reward first.', 'F3 a bill holds a reward');
  perform pg_temp.check((select deleted_at is null and phone is not null from members where id = pg_temp.id('DX')), 'F3 refused: kept');
  -- the clean-up
  v_m := pg_temp.member('DL', '+60129990193', 200);
  insert into member_legacy_phones(phone) values ('+60129990193') on conflict do nothing;
  update members set birthday_day = 3, birthday_month = 4, birthday_set_at = now() where id = v_m;
  perform pg_temp.code('DL', 'any');
  perform pg_temp.check((select count(*) from member_redemptions where member_id = v_m and status = 'pending') = 1, 'F3 a pending code before');
  perform member_delete(v_m);
  perform pg_temp.check((select deleted_at is not null and phone is null and birthday_day is null and birthday_month is null
                                and birthday_set_at is null from members where id = v_m), 'F3 deleted: phone and birthday cleared');
  perform pg_temp.check(not exists (select 1 from member_redemptions where member_id = v_m and status = 'pending')
                        and exists (select 1 from member_redemptions where member_id = v_m and status = 'cancelled'), 'F3 the pending code cancelled');
  perform pg_temp.check(not exists (select 1 from member_legacy_phones where phone = '+60129990193'), 'F3 off the returning list');
  perform pg_temp.check((select prosecdef from pg_proc where oid = 'member_delete(uuid)'::regprocedure)
                        and not has_function_privilege('anon', 'member_delete(uuid)', 'execute')
                        and has_function_privilege('authenticated', 'member_delete(uuid)', 'execute'), 'F3 member_delete grants');
  perform pg_temp.done('F3');
end $$;

-- every section ran (an error a client skipped over would leave one out)
do $$
declare
  v_n integer := (select count(*) from pg_temp.sections);
begin
  if v_n <> 39 then
    raise exception 'FAIL: % of 39 sections ran (%)', v_n, (select string_agg(name, ', ' order by name) from pg_temp.sections);
  end if;
end $$;

rollback;
select 'VERIFY OK' as result;
