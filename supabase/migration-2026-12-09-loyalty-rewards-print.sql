-- Craft Rewards (docs/superpowers/specs/2026-12-09-loyalty-rewards-design.md §5, §7), part 3: rewards on the printed
-- receipt and the Z (shift) report. Run on craft-os-dev AFTER migration-2026-12-09-loyalty-rewards.sql (and its
-- -cron.sql). Safe to re-run. Self-check: migration-2026-12-09-loyalty-rewards-verify.sql, sections P1–P4.
-- Each function below is its live text on dev (pg_get_functiondef, 2026-12-09) with only the lines marked
-- "Craft Rewards" changed:
--   1 pos_receipt_payload — a rewarded line's discount row is labelled with the line's discount_reason
--     ('Reward: <reward name>'); every other label is unchanged
--   2 pos_shift_report — discounts.rewardsSen / rewardsCount (the shift's bills' live rewarded lines); itemSen and
--     itemCount no longer include them; sales.discountSen is unchanged (a reward is still a discount)
--   3 print_jobs_member_line — its only Craft Rewards definition (migration-2026-12-09-loyalty-rewards.sql leaves it
--     alone): the bill's net points count its earn and refund rows only (a redeem row carries the bill id);
--     payload.member gains pointsUsed (the bill's redeem and redeem_return rows, omitted when 0), and a bill that used
--     points but earned none (a reward paid it in full) still prints its member lines, the member then taken from the bill
-- Grants are unchanged: none of the three is callable by public, anon or authenticated.
do $$ begin
  if to_regclass('public.member_redemptions') is null
     or not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'order_items'
                       and column_name = 'reward_redemption_id') then
    raise exception 'STOP: run migration-2026-12-09-loyalty-rewards.sql first';
  end if;
end $$;

-- ── 1 pos_receipt_payload ──
CREATE OR REPLACE FUNCTION public.pos_receipt_payload(p_bill_id uuid, p_reprint boolean)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  select jsonb_build_object(
    'kind', 'receipt',
    'route', s.receipt_route,
    'reprint', p_reprint,
    'header', jsonb_build_object(
      'title', coalesce(nullif(trim(br.receipt_title), ''), br.name),
      'legalName', nullif(trim(br.legal_name), ''),
      'registrationNo', nullif(trim(br.registration_no), ''),
      'sstNo', nullif(trim(br.sst_no), ''),
      'address', nullif(trim(br.address), ''),
      'phone', nullif(trim(br.phone), ''),
      'email', nullif(trim(br.email), ''),
      'logo', s.receipt_logo),                                                                          -- C2
    'callNo', b.call_no,                                                                                -- C2
    'fontSize', coalesce(s.receipt_font_size, 'normal'),                                               -- C2
    'footerQr', nullif(trim(s.receipt_footer_qr), ''),                                                 -- C2
    'billNo', b.bill_no,
    'splitFrom', (select jsonb_build_object('billNo', sf.bill_no, 'table', t.label)
                    from bills sf where sf.id = b.split_from),
    'closedAt', to_char(b.closed_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'cashier', (select st.name from staff st where st.id = b.closed_by),
    'tableLabel', t.label,
    'pax', b.pax,
    'paxChildren', b.pax_children,                                                                       -- H3
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
               'qty', oi.qty,                                                                                     -- H2
               'name', oi.name_snapshot                                                                           -- H2
                       || case when oi.order_type = 'takeaway' and b.order_type = 'dine_in' then ' (Takeaway)' else '' end,   -- H2
               'unitSen', oi.unit_price_sen,                                                                      -- H2
               'amountSen', oi.unit_price_sen * oi.qty,
               'mods', (select coalesce(jsonb_agg(m->>'name' order by ord), '[]'::jsonb)
                          from jsonb_array_elements(oi.modifiers_snapshot) with ordinality as x(m, ord)
                         where not coalesce(s.receipt_hide_free_mods, false)                           -- C2
                            or case when jsonb_typeof(m->'priceDeltaSen') = 'number'                   -- C2
                                    then (m->>'priceDeltaSen')::numeric <> 0 else true end),           -- C2
               'discounts', (select coalesce(jsonb_agg(d.j order by d.k), '[]'::jsonb) from (
                   select 1 as k, jsonb_build_object(
                            'label', coalesce(oi.catalog_discount_name, 'Catalog') || ' ' || (oi.catalog_discount_bp / 100) || '%',
                            'amountSen', (ln.l->>'catalogDiscountSen')::integer) as j
                    where coalesce((ln.l->>'catalogDiscountSen')::integer, 0) > 0
                   union all
                   select 2, jsonb_build_object(
                            'label', case when oi.reward_redemption_id is not null then oi.discount_reason                -- Craft Rewards
                                          when oi.discount_kind = 'percent' then 'Discount ' || (oi.discount_value / 100) || '%'
                                          else 'Discount' end,
                            'amountSen', (ln.l->>'itemDiscountSen')::integer)
                    where coalesce((ln.l->>'itemDiscountSen')::integer, 0) > 0) d))
             order by o.placed_at, oi.name_snapshot, oi.id)
        from order_items oi join orders o on o.id = oi.order_id
        left join lateral (select x.l from jsonb_array_elements(coalesce(b.totals->'lines', '[]'::jsonb)) as x(l)
                            where x.l->>'id' = oi.id::text) ln on true
       where oi.bill_id = b.id and oi.voided_at is null), '[]'::jsonb),
    'itemCount', (select coalesce(sum(oi.qty), 0) from order_items oi where oi.bill_id = b.id and oi.voided_at is null),
    'subtotalSen', b.subtotal_sen,
    'billDiscountSen', coalesce((b.totals->>'billDiscountSen')::integer, 0),
    'sstGroups', coalesce(b.totals->'sstGroups', '[]'::jsonb),
    'serviceChargeGroups', coalesce(b.totals->'serviceChargeGroups', '[]'::jsonb),
    'takeawayFeeSen', b.takeaway_fee_sen,
    'roundingSen', b.rounding_sen,
    'totalSen', b.total_sen,
    'payments', coalesce((
      select jsonb_agg(jsonb_build_object('name', p.method_name, 'kind', p.kind, 'amountSen', p.amount_sen,
                                          'tenderedSen', case when p.part_id is null then p.tendered_sen end,
                                          'reference', p.reference,
                                          'part', bp.part_no)
                       order by bp.part_no nulls last, p.line_no, p.id)
        from payments p left join bill_parts bp on bp.id = p.part_id
       where p.bill_id = b.id), '[]'::jsonb),
    'changeSen', (select coalesce(sum(p.change_sen), 0) from payments p where p.bill_id = b.id and p.part_id is null),
    'footer', coalesce(s.receipt_footer, 'This is an official receipt. Thank you for visiting us.'))
  from bills b
  join branches br on br.id = b.branch_id
  left join branch_pos_settings s on s.branch_id = b.branch_id
  left join dining_tables t on t.id = b.table_id
  where b.id = p_bill_id
$function$;
revoke all on function pos_receipt_payload(uuid, boolean) from public, anon, authenticated;

-- ── 2 pos_shift_report ──
CREATE OR REPLACE FUNCTION public.pos_shift_report(p_shift_id uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  with s as (
    select sh.*, coalesce(sh.closed_at, now()) as until,
           -- H5: the close of the branch's shift before this one (null when there is none)
           (select max(p.closed_at) from pos_shifts p
             where p.branch_id = sh.branch_id and p.status = 'closed' and p.opened_at < sh.opened_at) as prev_close
      from pos_shifts sh where sh.id = p_shift_id
  ),
  sb as (                                                                -- the shift's bills
    select b.* from bills b where b.shift_id = p_shift_id
  ),
  t as (
    select count(*)::integer as bill_count, coalesce(sum(sb.pax), 0)::integer as pax,
           coalesce(sum(sb.subtotal_sen - coalesce((sb.totals->>'billDiscountSen')::integer, 0)), 0)::integer as gross,   -- D
           coalesce(sum(sb.takeaway_fee_sen), 0)::integer as fee,
           coalesce(sum(sb.service_charge_sen), 0)::integer as sc, coalesce(sum(sb.sst_sen), 0)::integer as sst,
           coalesce(sum(sb.rounding_sen), 0)::integer as rounding, coalesce(sum(sb.total_sen), 0)::integer as nett,
           coalesce(sum(coalesce((sb.totals->>'grossSen')::integer, sb.subtotal_sen)), 0)::integer as before_disc,           -- D
           coalesce(sum(coalesce((sb.totals->>'catalogDiscountSen')::integer, 0)), 0)::integer as cat_disc,                  -- D
           coalesce(sum(coalesce((sb.totals->>'itemDiscountSen')::integer, 0)), 0)::integer as item_disc,                    -- D
           -- Craft Rewards: a reward's discount_value is what came off its line (capped at one unit, no catalog discount)
           coalesce(sum((select sum(oi.discount_value) from order_items oi
                           where oi.bill_id = sb.id and oi.voided_at is null and oi.reward_redemption_id is not null)), 0)::integer as reward_disc,
           coalesce(sum((select count(*) from order_items oi
                           where oi.bill_id = sb.id and oi.voided_at is null and oi.reward_redemption_id is not null)), 0)::integer as reward_n,
           coalesce(sum(coalesce((sb.totals->>'billDiscountSen')::integer, 0)), 0)::integer as bill_disc,                    -- D
           (count(*) filter (where coalesce((sb.totals->>'catalogDiscountSen')::integer, 0) > 0))::integer as cat_bills,      -- D
           (count(*) filter (where coalesce((sb.totals->>'billDiscountSen')::integer, 0) > 0))::integer as bill_disc_bills   -- D
      from sb
  ),
  vi as (                                                                -- items voided since the last close
    select oi.*, b.bill_no from order_items oi join bills b on b.id = oi.bill_id, s
     where b.branch_id = s.branch_id and oi.voided_at <= s.until
       and (oi.voided_at > s.prev_close or (s.prev_close is null and oi.voided_at >= s.opened_at))   -- H5
  ),
  vb as (                                                                -- bills voided since the last close
    select b.* from bills b, s
     where b.branch_id = s.branch_id and b.status = 'voided' and b.closed_at <= s.until
       and (b.closed_at > s.prev_close or (s.prev_close is null and b.closed_at >= s.opened_at))     -- H5
  ),
  rf as (select r.* from refunds r where r.shift_id = p_shift_id),
  mv as (select m.* from pos_cash_moves m where m.shift_id = p_shift_id),
  pm as (
    select p.method_id, min(p.method_name) as name, min(p.kind) as kind, count(*)::integer as n, sum(p.amount_sen)::integer as amt
      from payments p where p.shift_id = p_shift_id group by p.method_id
  ),
  rm as (
    select r.method_id, min(r.method_name) as name, min(coalesce(r.kind, 'other')) as kind, count(*)::integer as n,
           sum(r.amount_sen)::integer as amt
      from rf r group by r.method_id
  )
  select jsonb_build_object(
    'branch', (select coalesce(nullif(trim(br.receipt_title), ''), br.name) from branches br where br.id = s.branch_id),
    'openedAt', to_char(s.opened_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'openedBy', (select st.name from staff st where st.id = s.opened_by),
    'closedAt', to_char(s.until at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'closedBy', (select st.name from staff st where st.id = s.closed_by),
    'summary', jsonb_build_object(
      'billCount', t.bill_count, 'pax', t.pax, 'nettSen', t.nett,
      'avgPerBillSen', case when t.bill_count > 0 then round(t.nett::numeric / t.bill_count)::integer else 0 end,
      'avgPerPaxSen', case when t.pax > 0 then round(t.nett::numeric / t.pax)::integer else 0 end,
      'voidBillCount', (select count(*)::integer from vb),
      'voidSen', (select coalesce(sum(vi.unit_price_sen * vi.qty), 0)::integer from vi),
      'refundSen', (select coalesce(sum(rf.amount_sen), 0)::integer from rf)),
    'sales', jsonb_build_object(
      'grossSen', t.gross, 'takeawayFeeSen', t.fee, 'serviceChargeSen', t.sc, 'sstSen', t.sst,
      'roundingSen', t.rounding, 'nettSen', t.nett,
      'beforeDiscountsSen', t.before_disc, 'discountSen', t.cat_disc + t.item_disc + t.bill_disc),                       -- D
    'discounts', jsonb_build_object(                                                                                       -- D
      'catalogSen', t.cat_disc, 'catalogBills', t.cat_bills,
      'itemSen', t.item_disc - t.reward_disc,                                                                             -- Craft Rewards
      'itemCount', (select count(*)::integer from sb, jsonb_array_elements(coalesce(sb.totals->'lines', '[]'::jsonb)) as x(l)
                     where coalesce((x.l->>'itemDiscountSen')::integer, 0) > 0) - t.reward_n,                             -- Craft Rewards
      'rewardsSen', t.reward_disc, 'rewardsCount', t.reward_n,                                                             -- Craft Rewards
      'billSen', t.bill_disc, 'billCount', t.bill_disc_bills),
    'payments', coalesce((
      select jsonb_agg(jsonb_build_object(
               'name', coalesce(pm.name, rm.name), 'kind', coalesce(pm.kind, rm.kind),
               'count', coalesce(pm.n, 0), 'amountSen', coalesce(pm.amt, 0),
               'refundCount', coalesce(rm.n, 0), 'refundSen', coalesce(rm.amt, 0),
               'netSen', coalesce(pm.amt, 0) - coalesce(rm.amt, 0))
             order by coalesce(pm.name, rm.name))
        from pm full join rm on rm.method_id = pm.method_id), '[]'::jsonb),
    'orderTypes', (
      select jsonb_agg(jsonb_build_object(
               'orderType', x.ot,
               'bills', (select count(*)::integer from sb where sb.order_type = x.ot),
               'nettSen', (select coalesce(sum(sb.total_sen), 0)::integer from sb where sb.order_type = x.ot))
             order by x.ord)
        from (values ('dine_in', 1), ('takeaway', 2)) as x(ot, ord)),
    'sources', (
      select jsonb_agg(jsonb_build_object(
               'source', x.src,
               'orders', (select count(distinct oi.order_id)::integer                                         -- S5
                            from order_items oi join orders o on o.id = oi.order_id                           -- S5
                           where oi.bill_id in (select sb.id from sb) and o.source = x.src),                  -- S5
               'itemSen', (select coalesce(sum(oi.unit_price_sen * oi.qty), 0)::integer
                             from order_items oi join orders o on o.id = oi.order_id
                            where oi.bill_id in (select sb.id from sb) and o.source = x.src and oi.voided_at is null))   -- S5
             order by x.ord)
        from (values ('counter', 1), ('qr', 2)) as x(src, ord)),
    'cash', jsonb_build_object(
      'openingFloatSen', s.opening_float_sen,
      'cashSalesSen', coalesce((select sum(p.amount_sen) from payments p where p.shift_id = s.id and p.kind = 'cash'), 0)::integer,
      'cashRefundSen', coalesce((select sum(rf.amount_sen) from rf where rf.kind = 'cash'), 0)::integer,
      'moves', coalesce((
        select jsonb_agg(jsonb_build_object(
                 'kind', mv.kind, 'amountSen', mv.amount_sen, 'reason', mv.reason,
                 'by', (select st.name from staff st where st.id = mv.created_by),
                 'approvedBy', (select st.name from staff st where st.id = mv.approved_by),
                 'at', to_char(mv.created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))
               order by mv.created_at, mv.id)
          from mv), '[]'::jsonb),
      'payInSen', coalesce((select sum(mv.amount_sen) from mv where mv.kind = 'pay_in'), 0)::integer,
      'payOutSen', coalesce((select sum(mv.amount_sen) from mv where mv.kind = 'pay_out'), 0)::integer,
      'expectedSen', coalesce(s.expected_cash_sen, pos_shift_expected_cash(s.id)),
      'firstCountSen', s.first_count_sen,
      'firstVarianceSen', s.first_variance_sen,
      'countedSen', s.counted_cash_sen,
      'varianceSen', s.variance_sen,
      'varianceReason', s.variance_reason,
      'varianceApprovedBy', (select st.name from staff st where st.id = s.variance_approved_by),
      'noSaleOpens', (select count(*)::integer from pos_drawer_opens d where d.shift_id = s.id)),                            -- C5
    'parts', jsonb_build_object(                                                                                           -- B6
      -- taken in this shift on a bill that did not close in it: in PAYMENTS, its sale is in a later shift          -- B6
      'openSen', coalesce((select sum(p.amount_sen) from payments p join bills b on b.id = p.bill_id                       -- B6
                            where p.shift_id = s.id and p.part_id is not null and b.shift_id is distinct from s.id), 0)::integer,   -- B6
      'openCount', (select count(distinct p.part_id)::integer from payments p join bills b on b.id = p.bill_id             -- B6
                     where p.shift_id = s.id and p.part_id is not null and b.shift_id is distinct from s.id),                -- B6
      -- taken in an earlier shift on a bill that closed in this one: in its sales, not in this PAYMENTS             -- B6
      'earlierSen', coalesce((select sum(p.amount_sen) from payments p                                                    -- B6
                               where p.bill_id in (select sb.id from sb) and p.part_id is not null and p.shift_id <> s.id), 0)::integer,   -- B6
      'earlierCount', (select count(distinct p.part_id)::integer from payments p                                          -- B6
                        where p.bill_id in (select sb.id from sb) and p.part_id is not null and p.shift_id <> s.id)),      -- B6
    'voids', jsonb_build_object(
      'items', coalesce((
        select jsonb_agg(jsonb_build_object(
                 'at', to_char(vi.voided_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
                 'billNo', vi.bill_no, 'name', vi.name_snapshot, 'qty', vi.qty,
                 'valueSen', vi.unit_price_sen * vi.qty, 'reason', vi.void_reason,
                 'by', (select st.name from staff st where st.id = vi.voided_by),
                 'approvedBy', (select st.name from staff st where st.id = vi.void_approved_by))
               order by vi.voided_at, vi.id)
          from vi), '[]'::jsonb),
      'bills', coalesce((
        select jsonb_agg(jsonb_build_object(
                 'at', to_char(vb.closed_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
                 'billNo', vb.bill_no, 'reason', vb.void_reason,
                 'by', (select st.name from staff st where st.id = vb.closed_by),
                 'approvedBy', (select st.name from staff st where st.id = vb.void_approved_by))
               order by vb.closed_at, vb.id)
          from vb), '[]'::jsonb)),
    'refunds', coalesce((
      select jsonb_agg(jsonb_build_object(
               'at', to_char(rf.created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
               'billNo', (select b.bill_no from bills b where b.id = rf.bill_id),
               'amountSen', rf.amount_sen, 'method', rf.method_name, 'reason', rf.reason,
               'approvedBy', (select st.name from staff st where st.id = rf.approved_by))
             order by rf.created_at, rf.id)
        from rf), '[]'::jsonb),
    'products', coalesce((
      select jsonb_agg(jsonb_build_object('name', x.name, 'qty', x.qty, 'valueSen', x.value)
                       order by x.qty desc, x.value desc, x.name)
        from (select oi.name_snapshot as name, sum(oi.qty)::integer as qty, sum(oi.unit_price_sen * oi.qty)::integer as value
                from order_items oi
               where oi.bill_id in (select sb.id from sb) and oi.voided_at is null
               group by oi.name_snapshot) x), '[]'::jsonb))
  from s, t
$function$;
revoke all on function pos_shift_report(uuid) from public, anon, authenticated;

-- ── 3 print_jobs_member_line (its one Craft Rewards definition; its trigger on print_jobs is migration-2026-11-23-members-pos.sql's) ──
CREATE OR REPLACE FUNCTION public.print_jobs_member_line()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_phone  text;
  v_points integer;
  v_used   integer;
  b_id     uuid;
begin
  if new.kind <> 'receipt' or new.payload->>'kind' is distinct from 'receipt' or new.payload->>'billNo' is null then
    return new;
  end if;
  begin
    -- the member is the earn row's (the one the points went to), else the bill's (a bill a reward paid in full
    -- earns nothing); the number the bill's net points
    select b.id, m.phone, (select coalesce(sum(x.points), 0) from member_points x where x.bill_id = b.id and x.kind in ('earn', 'refund'))
      into b_id, v_phone, v_points
      from bills b
      left join member_points e on e.bill_id = b.id and e.kind = 'earn'
      join members m on m.id = coalesce(e.member_id, b.member_id) and m.deleted_at is null
     where b.branch_id = new.branch_id and b.bill_no = new.payload->>'billNo' and b.status = 'paid';
    -- the points the bill's rewards used (a reward removed again nets to nothing)
    select coalesce(-sum(x.points), 0) into v_used from member_points x
     where x.bill_id = b_id and x.kind in ('redeem', 'redeem_return');
    if v_phone is not null and (v_points >= 1 or v_used > 0) then
      new.payload := new.payload || jsonb_build_object('member',
        jsonb_build_object('last4', right(v_phone, 4), 'pointsEarned', v_points)
        || case when v_used > 0 then jsonb_build_object('pointsUsed', v_used) else '{}'::jsonb end);
    end if;
  exception when others then
    raise warning 'print_jobs_member_line: % (receipt % printed without its member lines)', sqlerrm, new.payload->>'billNo';
  end;
  return new;
end $function$;
revoke all on function print_jobs_member_line() from public, anon, authenticated;
