-- ============================================================================
-- VERIFY accounts plan 4 (2026-12-12). Runs in one transaction and rolls back: leaves no data.
-- Any failed check raises 'VERIFY FAIL: …'. Needs 1 active owner and 2 active staff (dev has them).
-- Run the Plan 1–3 verifies too (migration-2026-12-09/10/11-…-verify.sql): they must still pass.
-- ============================================================================
begin;

create temp table _v on commit drop as
select
  (select id from staff where system_role = 'owner' and is_active and status = 'active' order by created_at limit 1) as owner_id,
  (select id from staff where system_role = 'staff' and is_active and status = 'active' order by created_at limit 1) as staff_id,
  (select id from staff where system_role = 'staff' and is_active and status = 'active' order by created_at offset 1 limit 1) as staff2_id;
grant select on _v to authenticated;

do $$ begin
  if (select owner_id is null or staff_id is null or staff2_id is null from _v) then
    raise exception 'VERIFY SETUP: need 1 active owner and 2 active staff';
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

-- Approve as the owner, then claim and finish as the Edge Function would (service role = this session's own role).
create or replace function pg_temp.post(p_id uuid, p_outcome text, p_doc_no text) returns void language plpgsql as $$
declare v ac_drafts;
begin
  select * into v from ac_claim(p_id);
  if v.id is null then raise exception 'VERIFY FAIL: % could not be claimed', p_id; end if;
  perform ac_finish(v.id, p_outcome, p_doc_no, null, case when p_outcome <> 'posted' then 'verify' end, null, v.push_attempts);
end $$;

-- ---- 1. each new type saves and submits ----------------------------------------------
select pg_temp.act_as(staff_id) from _v;
set local role authenticated;
select ac_save_draft('ddddddd1-dddd-4ddd-8ddd-dddddddddddd', 'purchase_order',
  '{"master":{"docDate":"2026-12-12","creditorCode":" 400-T001 ","creditorName":"Supplier One","creditTerm":"30 Days","purchaseLocation":"HQ",
              "currencyRate":1,"description":"verify order"},
    "details":[{"description":"Beans","qty":3,"unitPrice":40}]}', '2020-01-01', 'WRONG', 999, 'wrong');
select ac_save_draft('ddddddd2-dddd-4ddd-8ddd-dddddddddddd', 'purchase_return',
  '{"master":{"docDate":"2026-12-12","creditorCode":"400-T001","creditorName":"Supplier One","creditTerm":"C.O.D.","purchaseLocation":"HQ",
              "currencyRate":1,"description":"verify return","reason":"Damaged","supplierInvoiceNo":"SUP-1"},
    "details":[{"accNo":"610-0000","description":"a","qty":2,"unitPrice":12.5}]}', null, null, null, null);
select ac_save_draft('ddddddd3-dddd-4ddd-8ddd-dddddddddddd', 'void',
  '{"target":{"docType":"invoice","docNo":" I-VERIFY-1 "},"voidReason":" Entered twice ","docDate":"2026-12-12"}', null, 'WRONG', 100, 'wrong');
select ac_save_draft('ddddddd4-dddd-4ddd-8ddd-dddddddddddd', 'customer',
  '{"mode":"create","record":{"accNo":" 300-v001 ","companyName":" Verify Customer ","currencyCode":"MYR","creditTerm":"30 Days","isActive":true}}',
  null, 'WRONG', 999, 'wrong');
select ac_save_draft('ddddddd5-dddd-4ddd-8ddd-dddddddddddd', 'supplier',
  '{"mode":"create","record":{"accNo":"400-V001","companyName":"Verify Supplier","currencyCode":"MYR","creditTerm":"30 Days","isActive":true}}',
  '2026-12-01', null, null, null);
do $$ declare o ac_drafts; r ac_drafts; v ac_drafts; c ac_drafts; s ac_drafts; begin
  select * into o from ac_drafts where id = 'ddddddd1-dddd-4ddd-8ddd-dddddddddddd';
  select * into r from ac_drafts where id = 'ddddddd2-dddd-4ddd-8ddd-dddddddddddd';
  select * into v from ac_drafts where id = 'ddddddd3-dddd-4ddd-8ddd-dddddddddddd';
  select * into c from ac_drafts where id = 'ddddddd4-dddd-4ddd-8ddd-dddddddddddd';
  select * into s from ac_drafts where id = 'ddddddd5-dddd-4ddd-8ddd-dddddddddddd';
  if o.party_code <> '400-T001' or o.total <> 120 or o.doc_date::text <> '2026-12-12' or o.description <> 'verify order' then
    raise exception 'VERIFY FAIL: 1 order facts are % / % / % / %', o.party_code, o.total, o.doc_date, o.description;
  end if;
  if r.party_code <> '400-T001' or r.total <> 25 then
    raise exception 'VERIFY FAIL: 1 return facts are % / %', r.party_code, r.total;
  end if;
  if v.party_code is not null or v.total <> 100 or v.doc_date::text <> '2026-12-12' or v.description <> 'Void I-VERIFY-1' then
    raise exception 'VERIFY FAIL: 1 void facts are % / % / % / %', v.party_code, v.total, v.doc_date, v.description;
  end if;
  if c.party_code <> '300-V001' or c.total <> 0 or c.doc_date <> (now() at time zone 'Asia/Kuala_Lumpur')::date then
    raise exception 'VERIFY FAIL: 1 customer facts are % / % / %', c.party_code, c.total, c.doc_date;
  end if;
  if s.party_code <> '400-V001' or s.doc_date::text <> '2026-12-01' then
    raise exception 'VERIFY FAIL: 1 supplier facts are % / %', s.party_code, s.doc_date;
  end if;
  if o.voided_at is not null then raise exception 'VERIFY FAIL: 1 a new draft is void'; end if;
end $$;
select ac_submit('ddddddd1-dddd-4ddd-8ddd-dddddddddddd');
select ac_submit('ddddddd2-dddd-4ddd-8ddd-dddddddddddd');
select ac_submit('ddddddd3-dddd-4ddd-8ddd-dddddddddddd');
select ac_submit('ddddddd4-dddd-4ddd-8ddd-dddddddddddd');
select ac_submit('ddddddd5-dddd-4ddd-8ddd-dddddddddddd');

-- ---- 2. a void needs a document and a reason; a record needs a code and a name -----------
select pg_temp.expect_error($q$select ac_save_draft('ddddddf1-dddd-4ddd-8ddd-dddddddddddd', 'void',
  '{"target":{"docType":"customer","docNo":"X-1"},"voidReason":"x","docDate":"2026-12-12"}', null, null, 0, null)$q$,
  'A void needs the document and a reason.', '2 a void of a type that has no void');
select pg_temp.expect_error($q$select ac_save_draft('ddddddf1-dddd-4ddd-8ddd-dddddddddddd', 'void',
  '{"target":{"docType":"invoice","docNo":" "},"voidReason":"x","docDate":"2026-12-12"}', null, null, 0, null)$q$,
  'A void needs the document and a reason.', '2 a void with no number');
select pg_temp.expect_error($q$select ac_save_draft('ddddddf1-dddd-4ddd-8ddd-dddddddddddd', 'void',
  '{"target":{"docType":"invoice","docNo":"I-9"},"voidReason":"  ","docDate":"2026-12-12"}', null, null, 0, null)$q$,
  'A void needs the document and a reason.', '2 a void with no reason');
select pg_temp.expect_error(format($q$select ac_save_draft('ddddddf1-dddd-4ddd-8ddd-dddddddddddd', 'void',
  '{"target":{"docType":"invoice","docNo":"I-9"},"voidReason":"%s","docDate":"2026-12-12"}', null, null, 0, null)$q$, repeat('x', 301)),
  'A void needs the document and a reason.', '2 a void reason over 300 characters');
select pg_temp.expect_error($q$select ac_save_draft('ddddddf1-dddd-4ddd-8ddd-dddddddddddd', 'void',
  '{"target":{"docType":"invoice","docNo":"I-9"},"voidReason":"x"}', null, null, 0, null)$q$,
  'The document has no date.', '2 a void with no date');
select pg_temp.expect_error($q$select ac_save_draft('ddddddf2-dddd-4ddd-8ddd-dddddddddddd', 'customer',
  '{"mode":"new","record":{"accNo":"300-V009","companyName":"x"}}', null, null, null, null)$q$,
  'A customer or supplier needs a code and a name.', '2 a record that does not say create or edit');
select pg_temp.expect_error($q$select ac_save_draft('ddddddf2-dddd-4ddd-8ddd-dddddddddddd', 'customer',
  '{"mode":"create","record":{"accNo":"300-V00000009","companyName":"x"}}', null, null, null, null)$q$,
  'A customer or supplier needs a code and a name.', '2 a code over 12 characters');
select pg_temp.expect_error($q$select ac_save_draft('ddddddf2-dddd-4ddd-8ddd-dddddddddddd', 'supplier',
  '{"mode":"create","record":{"accNo":"400-V009","companyName":" "}}', null, null, null, null)$q$,
  'A customer or supplier needs a code and a name.', '2 a record with no name');

-- ---- 3. one void of a document at a time ----------------------------------------------
select pg_temp.expect_error($q$select ac_save_draft('ddddddd6-dddd-4ddd-8ddd-dddddddddddd', 'void',
  '{"target":{"docType":"invoice","docNo":" i-verify-1\t"},"voidReason":"again","docDate":"2026-12-12"}', null, null, 100, null)$q$,
  'A void of i-verify-1 is already entered in Craft OS.', '3 a second void of the same invoice');
-- The same number of another type is another document.
select ac_save_draft('ddddddf3-dddd-4ddd-8ddd-dddddddddddd', 'void',
  '{"target":{"docType":"credit_note","docNo":"I-VERIFY-1"},"voidReason":"other type","docDate":"2026-12-12"}', null, null, 0, null);

-- ---- 4. one waiting change of a customer at a time ------------------------------------
select pg_temp.expect_error($q$select ac_save_draft('ddddddd7-dddd-4ddd-8ddd-dddddddddddd', 'customer',
  '{"mode":"edit","record":{"accNo":"300-v001","companyName":"Renamed"}}', null, null, null, null)$q$,
  'A change to 300-V001 is already waiting in Craft OS.', '4 a second waiting change of the same customer');
-- A supplier with the same code is another record.
select ac_save_draft('ddddddf4-dddd-4ddd-8ddd-dddddddddddd', 'supplier',
  '{"mode":"create","record":{"accNo":"300-V001","companyName":"Same code, other side"}}', null, null, null, null);
reset role;

-- ---- 5. an entry-only user cannot approve ---------------------------------------------
select pg_temp.act_as(staff2_id) from _v;
set local role authenticated;
select pg_temp.expect_error($q$select ac_approve('ddddddd3-dddd-4ddd-8ddd-dddddddddddd')$q$,
  'You need Approve accounting documents to do this.', '5 an entry-only user approving a void');
select pg_temp.expect_error($q$select ac_approve('ddddddd4-dddd-4ddd-8ddd-dddddddddddd')$q$,
  'You need Approve accounting documents to do this.', '5 an entry-only user approving a customer');
reset role;

-- ---- 3 again: a rejected void frees its target -----------------------------------------
select pg_temp.act_as(owner_id) from _v;
set local role authenticated;
select ac_reject('ddddddd3-dddd-4ddd-8ddd-dddddddddddd', 'verify');
select ac_approve('ddddddd1-dddd-4ddd-8ddd-dddddddddddd');
select ac_approve('ddddddd2-dddd-4ddd-8ddd-dddddddddddd');
select ac_approve('ddddddd4-dddd-4ddd-8ddd-dddddddddddd');
select ac_approve('ddddddd5-dddd-4ddd-8ddd-dddddddddddd');
reset role;
select pg_temp.act_as(staff_id) from _v;
set local role authenticated;
select ac_save_draft('ddddddd6-dddd-4ddd-8ddd-dddddddddddd', 'void',
  '{"target":{"docType":"invoice","docNo":"I-VERIFY-1"},"voidReason":"after the reject","docDate":"2026-12-12"}', null, null, 100, null);
reset role;

-- ---- 6. two posted changes of one customer both finish --------------------------------
select pg_temp.post('ddddddd1-dddd-4ddd-8ddd-dddddddddddd', 'posted', 'PO-VERIFY-1');
select pg_temp.post('ddddddd2-dddd-4ddd-8ddd-dddddddddddd', 'posted', 'PR-VERIFY-1');
select pg_temp.post('ddddddd4-dddd-4ddd-8ddd-dddddddddddd', 'posted', '300-V001');
select pg_temp.post('ddddddd5-dddd-4ddd-8ddd-dddddddddddd', 'posted', '400-V001');
select pg_temp.act_as(staff_id) from _v;
set local role authenticated;
select ac_save_draft('ddddddd7-dddd-4ddd-8ddd-dddddddddddd', 'customer',
  '{"mode":"edit","record":{"accNo":"300-V001","companyName":"Verify Customer Renamed"}}', null, null, null, null);
select ac_submit('ddddddd7-dddd-4ddd-8ddd-dddddddddddd');
reset role;
select pg_temp.act_as(owner_id) from _v;
set local role authenticated;
select ac_approve('ddddddd7-dddd-4ddd-8ddd-dddddddddddd');
reset role;
select pg_temp.post('ddddddd7-dddd-4ddd-8ddd-dddddddddddd', 'posted', '300-V001');
do $$ begin
  if (select count(*) from ac_drafts where id in ('ddddddd4-dddd-4ddd-8ddd-dddddddddddd', 'ddddddd7-dddd-4ddd-8ddd-dddddddddddd')
                                       and status = 'posted' and autocount_doc_no = '300-V001') <> 2 then
    raise exception 'VERIFY FAIL: 6 two changes of one customer did not both post';
  end if;
  if (select status from ac_drafts where id = 'ddddddd1-dddd-4ddd-8ddd-dddddddddddd') <> 'posted'
     or (select status from ac_drafts where id = 'ddddddd2-dddd-4ddd-8ddd-dddddddddddd') <> 'posted' then
    raise exception 'VERIFY FAIL: 6 the order or the return did not post';
  end if;
  if not exists (select 1 from pg_indexes where indexname = 'ac_drafts_doc_no_uidx' and indexdef like '%customer%supplier%void%') then
    raise exception 'VERIFY FAIL: 6 ac_drafts_doc_no_uidx still covers customers, suppliers or voids';
  end if;
end $$;

-- ---- 7. a posted void stamps the original and frees its supplier bill number ------------
select pg_temp.act_as(staff_id) from _v;
set local role authenticated;
select ac_save_draft('ddddddd8-dddd-4ddd-8ddd-dddddddddddd', 'purchase_invoice',
  '{"master":{"docDate":"2026-12-12","creditorCode":"400-T001","supplierInvoiceNo":"SUP-V1","description":"to be voided"},"details":[]}', null, null, null, null);
select ac_submit('ddddddd8-dddd-4ddd-8ddd-dddddddddddd');
reset role;
select pg_temp.act_as(owner_id) from _v;
set local role authenticated;
select ac_approve('ddddddd8-dddd-4ddd-8ddd-dddddddddddd');
reset role;
select pg_temp.post('ddddddd8-dddd-4ddd-8ddd-dddddddddddd', 'posted', 'PI-VERIFY-1');
select pg_temp.act_as(staff_id) from _v;
set local role authenticated;
select pg_temp.expect_error($q$select ac_save_draft('ddddddd9-dddd-4ddd-8ddd-dddddddddddd', 'purchase_invoice',
  '{"master":{"docDate":"2026-12-12","creditorCode":"400-T001","supplierInvoiceNo":"SUP-V1","description":"again"},"details":[]}', null, null, null, null)$q$,
  'Bill SUP-V1 from this supplier is already entered in Craft OS.', '7 the bill before its void');
select ac_save_draft('dddddd10-dddd-4ddd-8ddd-dddddddddddd', 'void',
  '{"target":{"docType":"purchase_invoice","docNo":"PI-VERIFY-1"},"voidReason":"wrong supplier","docDate":"2026-12-12"}', null, null, 25, null);
select ac_submit('dddddd10-dddd-4ddd-8ddd-dddddddddddd');
reset role;
select pg_temp.act_as(owner_id) from _v;
set local role authenticated;
select ac_approve('dddddd10-dddd-4ddd-8ddd-dddddddddddd');
reset role;
select pg_temp.post('dddddd10-dddd-4ddd-8ddd-dddddddddddd', 'posted', 'PI-VERIFY-1');
do $$ begin
  if (select status from ac_drafts where id = 'dddddd10-dddd-4ddd-8ddd-dddddddddddd') <> 'posted' then
    raise exception 'VERIFY FAIL: 7 the void did not post';
  end if;
  if (select voided_at from ac_drafts where id = 'ddddddd8-dddd-4ddd-8ddd-dddddddddddd') is null then
    raise exception 'VERIFY FAIL: 7 the voided purchase invoice has no voided_at';
  end if;
  if (select voided_at from ac_drafts where id = 'dddddd10-dddd-4ddd-8ddd-dddddddddddd') is not null then
    raise exception 'VERIFY FAIL: 7 the void stamped itself';
  end if;
  if not exists (select 1 from ac_events where draft_id = 'ddddddd8-dddd-4ddd-8ddd-dddddddddddd' and action = 'voided'
                                        and detail ->> 'void' = 'dddddd10-dddd-4ddd-8ddd-dddddddddddd') then
    raise exception 'VERIFY FAIL: 7 no voided event on the original';
  end if;
end $$;
select pg_temp.act_as(staff_id) from _v;
set local role authenticated;
select ac_save_draft('ddddddd9-dddd-4ddd-8ddd-dddddddddddd', 'purchase_invoice',
  '{"master":{"docDate":"2026-12-12","creditorCode":"400-T001","supplierInvoiceNo":"SUP-V1","description":"after the void"},"details":[]}', null, null, null, null);
reset role;

-- ---- 8. a void a person marks posted stamps the original too ---------------------------
select pg_temp.act_as(staff_id) from _v;
set local role authenticated;
select ac_save_draft('dddddd11-dddd-4ddd-8ddd-dddddddddddd', 'journal',
  '{"master":{"docDate":"2026-12-12","description":"to be voided"},"details":[]}', null, null, null, null);
select ac_submit('dddddd11-dddd-4ddd-8ddd-dddddddddddd');
select ac_save_draft('dddddd12-dddd-4ddd-8ddd-dddddddddddd', 'void',
  '{"target":{"docType":"journal","docNo":"JV-VERIFY-1"},"voidReason":"wrong month","docDate":"2026-12-12"}', null, null, 0, null);
select ac_submit('dddddd12-dddd-4ddd-8ddd-dddddddddddd');
reset role;
select pg_temp.act_as(owner_id) from _v;
set local role authenticated;
select ac_approve('dddddd11-dddd-4ddd-8ddd-dddddddddddd');
select ac_approve('dddddd12-dddd-4ddd-8ddd-dddddddddddd');
reset role;
select pg_temp.post('dddddd11-dddd-4ddd-8ddd-dddddddddddd', 'posted', 'JV-VERIFY-1');
select pg_temp.post('dddddd12-dddd-4ddd-8ddd-dddddddddddd', 'needs_review', null);
select pg_temp.act_as(owner_id) from _v;
set local role authenticated;
select ac_resolve('dddddd12-dddd-4ddd-8ddd-dddddddddddd', 'mark_posted', ' jv-verify-1 ');
reset role;
do $$ begin
  if (select voided_at from ac_drafts where id = 'dddddd11-dddd-4ddd-8ddd-dddddddddddd') is null then
    raise exception 'VERIFY FAIL: 8 a void marked posted by a person did not stamp the journal';
  end if;
end $$;

-- ---- 9. voids of two types' documents with the same number both finish ------------------
-- ddddddd6 voids invoice I-VERIFY-1, ddddddf3 credit note I-VERIFY-1 (section 3): each reports its target's number.
select pg_temp.act_as(staff_id) from _v;
set local role authenticated;
select ac_submit('ddddddd6-dddd-4ddd-8ddd-dddddddddddd');
select ac_submit('ddddddf3-dddd-4ddd-8ddd-dddddddddddd');
reset role;
select pg_temp.act_as(owner_id) from _v;
set local role authenticated;
select ac_approve('ddddddd6-dddd-4ddd-8ddd-dddddddddddd');
select ac_approve('ddddddf3-dddd-4ddd-8ddd-dddddddddddd');
reset role;
select pg_temp.post('ddddddd6-dddd-4ddd-8ddd-dddddddddddd', 'posted', 'I-VERIFY-1');
select pg_temp.post('ddddddf3-dddd-4ddd-8ddd-dddddddddddd', 'needs_review', null);
select pg_temp.act_as(owner_id) from _v;
set local role authenticated;
select ac_resolve('ddddddf3-dddd-4ddd-8ddd-dddddddddddd', 'mark_posted', 'I-VERIFY-1');
reset role;
do $$ begin
  if (select count(*) from ac_drafts where id in ('ddddddd6-dddd-4ddd-8ddd-dddddddddddd', 'ddddddf3-dddd-4ddd-8ddd-dddddddddddd')
                                       and status = 'posted' and autocount_doc_no = 'I-VERIFY-1') <> 2 then
    raise exception 'VERIFY FAIL: 9 two voids with the same number did not both post';
  end if;
end $$;
-- And by ac_finish alone: a third void, of a purchase order also numbered I-VERIFY-1, while two voids hold that number.
select pg_temp.act_as(staff_id) from _v;
set local role authenticated;
select ac_save_draft('dddddd13-dddd-4ddd-8ddd-dddddddddddd', 'void',
  '{"target":{"docType":"purchase_order","docNo":"I-VERIFY-1"},"voidReason":"third type","docDate":"2026-12-12"}', null, null, 0, null);
select ac_submit('dddddd13-dddd-4ddd-8ddd-dddddddddddd');
reset role;
select pg_temp.act_as(owner_id) from _v;
set local role authenticated;
select ac_approve('dddddd13-dddd-4ddd-8ddd-dddddddddddd');
reset role;
select pg_temp.post('dddddd13-dddd-4ddd-8ddd-dddddddddddd', 'posted', 'I-VERIFY-1');
do $$ begin
  if (select status from ac_drafts where id = 'dddddd13-dddd-4ddd-8ddd-dddddddddddd') <> 'posted' then
    raise exception 'VERIFY FAIL: 9 ac_finish held a void''s number against another void';
  end if;
end $$;

rollback;
select 'VERIFY accounts plan 4 OK' as result;
