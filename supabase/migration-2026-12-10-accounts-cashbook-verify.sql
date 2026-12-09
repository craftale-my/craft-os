-- ============================================================================
-- VERIFY accounts cash book and knock-off (2026-12-10). Runs in one transaction and rolls back: leaves no data.
-- Any failed check raises 'VERIFY FAIL: …'. Needs 1 active owner and 1 active staff (dev has both).
-- ============================================================================
begin;

create temp table _v on commit drop as
select
  (select id from staff where system_role = 'owner' and is_active and status = 'active' order by created_at limit 1) as owner_id,
  (select id from staff where system_role = 'staff' and is_active and status = 'active' order by created_at limit 1) as staff_id;
grant select on _v to authenticated;

do $$ begin
  if (select owner_id is null or staff_id is null from _v) then
    raise exception 'VERIFY SETUP: need 1 active owner and 1 active staff';
  end if;
end $$;

-- Inside this transaction only: the staff role may enter, and nothing overrides the owner's defaults.
insert into system_role_permissions (system_role, permissions) values ('staff', '{"accounts_entry": true}')
on conflict (system_role) do update set permissions = system_role_permissions.permissions || '{"accounts_entry": true, "accounts_approve": false}';
update system_role_permissions set permissions = permissions - 'accounts_entry' - 'accounts_approve' where system_role = 'owner';

create or replace function pg_temp.expect_error(p_sql text, p_message text, p_check text) returns void language plpgsql as $$
begin
  begin
    execute p_sql;
  exception when others then
    if sqlerrm = p_message then return; end if;
    raise exception 'VERIFY FAIL: % got unexpected error: %', p_check, sqlerrm;
  end;
  raise exception 'VERIFY FAIL: % was accepted', p_check;
end $$;

create or replace function pg_temp.act_as(p_staff uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_staff, 'role', 'authenticated')::text, true);
$$;

-- ---- 1. a receipt's date, total, description and party come from its payload ---------
select pg_temp.act_as(staff_id) from _v;
set local role authenticated;
select ac_save_draft('bbbbbbb1-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'receipt',
  '{"partyCode":"300-T001","master":{"docDate":"2026-12-05","currencyCode":"MYR","currencyRate":1,"journalType":"BANK","dealWith":"Customer One","description":"verify receipt"},
    "details":[{"accNo":"300-T001","amount":130}],"paymentDetails":[{"paymentMethod":"BANK","paymentAmt":130}],
    "settle":[{"docNo":"I-000001","docType":"IV","amount":100},{"docNo":"I-000002","docType":"IV","amount":30}]}',
  '2020-01-01', 'WRONG', 999, 'wrong');
do $$ declare v ac_drafts; begin
  select * into v from ac_drafts where id = 'bbbbbbb1-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  if v.doc_date::text <> '2026-12-05' or v.total <> 130 or v.description <> 'verify receipt' or v.party_code <> '300-T001' then
    raise exception 'VERIFY FAIL: 1 receipt facts are % / % / % / %', v.doc_date, v.total, v.description, v.party_code;
  end if;
end $$;
select pg_temp.expect_error($q$select ac_save_draft('bbbbbbb9-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'payment', '{"master":{},"details":[]}', '2026-12-09', null, 1, 'x')$q$,
  'The document has no date.', '1 payment without a date');
select ac_submit('bbbbbbb1-bbbb-4bbb-8bbb-bbbbbbbbbbbb');
reset role;
select pg_temp.act_as(owner_id) from _v;
set local role authenticated;
select ac_approve('bbbbbbb1-bbbb-4bbb-8bbb-bbbbbbbbbbbb');

-- ---- 2. posting the receipt creates its knock-off, approved, with AutoCount's signs ---
reset role;
do $$ declare v ac_drafts; k ac_drafts; begin
  select * into v from ac_claim('bbbbbbb1-bbbb-4bbb-8bbb-bbbbbbbbbbbb');
  perform ac_finish(v.id, 'posted', 'OR-000077', null, null, null, v.push_attempts);
  select * into k from ac_drafts where parent_id = v.id;
  if k.id is null then raise exception 'VERIFY FAIL: 2 no knock-off was created'; end if;
  if k.doc_type <> 'knock_off' or k.status <> 'approved' or k.party_code <> '300-T001' or k.total <> 130
     or k.doc_date::text <> '2026-12-05' or k.created_by <> v.created_by or k.approved_by is distinct from v.approved_by then
    raise exception 'VERIFY FAIL: 2 knock-off row is %', row_to_json(k);
  end if;
  if k.payload <> '{"master":{"accNo":"300-T001","docDate":"2026-12-05"},"details":[
        {"docNo":"I-000001","docType":"IV","knockOffAmount":100},{"docNo":"I-000002","docType":"IV","knockOffAmount":30},
        {"docNo":"OR-000077","docType":"OR","knockOffAmount":-130}]}'::jsonb then
    raise exception 'VERIFY FAIL: 2 knock-off payload is %', k.payload;
  end if;
  if k.push_ref <> 'CO-' || substr(replace(k.id::text, '-', ''), 1, 20) then raise exception 'VERIFY FAIL: 2 knock-off push_ref'; end if;
  -- it is claimable like any approved draft, and posting it creates nothing further
  select * into k from ac_claim(k.id);
  if k.id is null then raise exception 'VERIFY FAIL: 2 knock-off is not claimable'; end if;
  perform ac_finish(k.id, 'posted', 'KO-000077', null, null, null, k.push_attempts);
  if (select count(*) from ac_drafts where parent_id is not null) <> 1 then raise exception 'VERIFY FAIL: 2 more than one child'; end if;
  if ac_spawn_knock_off(v.id, 'OR-000077') is not null then raise exception 'VERIFY FAIL: 2 a second knock-off was created'; end if;
end $$;

-- ---- 3. a payment settles supplier bills with the opposite signs; no settle, no knock-off ---
select pg_temp.act_as(staff_id) from _v;
set local role authenticated;
select ac_save_draft('bbbbbbb2-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'payment',
  '{"partyCode":"400-T001","master":{"docDate":"2026-12-06","currencyCode":"MYR","currencyRate":1,"journalType":"CASH","dealWith":"Supplier One","description":"verify payment"},
    "details":[{"accNo":"400-T001","amount":80}],"paymentDetails":[{"paymentMethod":"CASH","paymentAmt":80}],
    "settle":[{"docNo":"PI-000001","docType":"PI","amount":80}]}', null, null, null, null);
select ac_submit('bbbbbbb2-bbbb-4bbb-8bbb-bbbbbbbbbbbb');
select ac_save_draft('bbbbbbb3-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'receipt',
  '{"master":{"docDate":"2026-12-06","currencyCode":"MYR","currencyRate":1,"journalType":"CASH","dealWith":"Walk-in","description":"verify plain receipt"},
    "details":[{"accNo":"500-0000","amount":20}],"paymentDetails":[{"paymentMethod":"CASH","paymentAmt":20}]}', null, null, null, null);
select ac_submit('bbbbbbb3-bbbb-4bbb-8bbb-bbbbbbbbbbbb');
reset role;
select pg_temp.act_as(owner_id) from _v;
set local role authenticated;
select ac_approve('bbbbbbb2-bbbb-4bbb-8bbb-bbbbbbbbbbbb');
select ac_approve('bbbbbbb3-bbbb-4bbb-8bbb-bbbbbbbbbbbb');
reset role;
do $$ declare v ac_drafts; k ac_drafts; begin
  select * into v from ac_claim('bbbbbbb2-bbbb-4bbb-8bbb-bbbbbbbbbbbb');
  perform ac_finish(v.id, 'posted', 'PV-000077', null, null, null, v.push_attempts);
  select * into k from ac_drafts where parent_id = v.id;
  if k.payload -> 'details' <> '[{"docNo":"PI-000001","docType":"PI","knockOffAmount":-80},{"docNo":"PV-000077","docType":"PV","knockOffAmount":80}]'::jsonb then
    raise exception 'VERIFY FAIL: 3 payment knock-off lines are %', k.payload -> 'details';
  end if;
  select * into v from ac_claim('bbbbbbb3-bbbb-4bbb-8bbb-bbbbbbbbbbbb');
  if v.party_code is not null then raise exception 'VERIFY FAIL: 3 a plain receipt has a party'; end if;
  perform ac_finish(v.id, 'posted', 'OR-000078', null, null, null, v.push_attempts);
  if exists (select 1 from ac_drafts where parent_id = v.id) then raise exception 'VERIFY FAIL: 3 a receipt with no settlement made a knock-off'; end if;
end $$;

-- ---- 4. a failed or unknown receipt makes no knock-off; mark_posted by an approver does ---
select pg_temp.act_as(staff_id) from _v;
set local role authenticated;
select ac_save_draft('bbbbbbb4-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'receipt',
  '{"partyCode":"300-T001","master":{"docDate":"2026-12-07","currencyCode":"MYR","currencyRate":1,"journalType":"BANK","dealWith":"Customer One","description":"verify review"},
    "details":[{"accNo":"300-T001","amount":10}],"paymentDetails":[{"paymentMethod":"BANK","paymentAmt":10}],
    "settle":[{"docNo":"I-000002","docType":"IV","amount":10}]}', null, null, null, null);
select ac_submit('bbbbbbb4-bbbb-4bbb-8bbb-bbbbbbbbbbbb');
reset role;
select pg_temp.act_as(owner_id) from _v;
set local role authenticated;
select ac_approve('bbbbbbb4-bbbb-4bbb-8bbb-bbbbbbbbbbbb');
reset role;
do $$ declare v ac_drafts; begin
  select * into v from ac_claim('bbbbbbb4-bbbb-4bbb-8bbb-bbbbbbbbbbbb');
  perform ac_finish(v.id, 'needs_review', null, null, 'number unread', null, v.push_attempts);
  if exists (select 1 from ac_drafts where parent_id = v.id) then raise exception 'VERIFY FAIL: 4 knock-off before the receipt is posted'; end if;
end $$;
select pg_temp.act_as(owner_id) from _v;
set local role authenticated;
select ac_resolve('bbbbbbb4-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'mark_posted', ' OR-000079 ');
reset role;
do $$ declare k ac_drafts; begin
  select * into k from ac_drafts where parent_id = 'bbbbbbb4-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  if k.id is null or k.status <> 'approved' or k.payload -> 'details' -> 1 ->> 'docNo' <> 'OR-000079' then
    raise exception 'VERIFY FAIL: 4 mark_posted did not create the knock-off: %', row_to_json(k);
  end if;
end $$;

-- ---- 5. a knock-off entered by hand: party, date and total from the payload; normal approval ---
select pg_temp.act_as(staff_id) from _v;
set local role authenticated;
select ac_save_draft('bbbbbbb5-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'knock_off',
  '{"master":{"accNo":"300-T001","docDate":"2026-12-08"},"details":[{"docNo":"I-000002","docType":"IV","knockOffAmount":20},{"docNo":"OR-000002","docType":"OR","knockOffAmount":-20}]}',
  null, 'WRONG', 999, 'wrong');
do $$ declare v ac_drafts; begin
  select * into v from ac_drafts where id = 'bbbbbbb5-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  if v.doc_date::text <> '2026-12-08' or v.total <> 20 or v.party_code <> '300-T001' or v.description <> 'Knock-off 300-T001' or v.status <> 'draft' or v.parent_id is not null then
    raise exception 'VERIFY FAIL: 5 knock-off facts are %', row_to_json(v);
  end if;
end $$;
select ac_submit('bbbbbbb5-bbbb-4bbb-8bbb-bbbbbbbbbbbb');
select pg_temp.expect_error($q$select ac_approve('bbbbbbb5-bbbb-4bbb-8bbb-bbbbbbbbbbbb')$q$,
  'You need Approve accounting documents to do this.', '5 staff approves a knock-off');

-- ---- 6. users cannot create a settlement knock-off themselves --------------------------
select pg_temp.expect_error($q$select ac_spawn_knock_off('bbbbbbb1-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'OR-1')$q$,
  'permission denied for function ac_spawn_knock_off', '6 user calls ac_spawn_knock_off');

reset role;
rollback;
select 'VERIFY accounts cashbook OK' as result;
