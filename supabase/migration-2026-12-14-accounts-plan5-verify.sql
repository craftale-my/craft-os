-- ============================================================================
-- VERIFY accounts plan 5 (2026-12-14): a change to a posted document. Runs in one transaction and rolls back: leaves
-- no data. Any failed check raises 'VERIFY FAIL: …'. Needs 1 active owner and 2 active staff (dev has them).
-- Section 11 replaces ac_stamp_amended inside the transaction; the rollback restores it.
-- Run the Plan 1–4 verifies too (migration-2026-12-09/10/11/12-…-verify.sql): they must still pass.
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

-- Claim and finish as the Edge Function would (service role = this session's own role).
create or replace function pg_temp.post(p_id uuid, p_outcome text, p_doc_no text) returns void language plpgsql as $$
declare v ac_drafts;
begin
  select * into v from ac_claim(p_id);
  if v.id is null then raise exception 'VERIFY FAIL: % could not be claimed', p_id; end if;
  perform ac_finish(v.id, p_outcome, p_doc_no, null, case when p_outcome <> 'posted' then 'verify' end, null, v.push_attempts);
end $$;

-- Submit as staff, approve as the owner.
create or replace function pg_temp.through(p_id uuid) returns void language plpgsql as $$
begin
  perform pg_temp.act_as((select staff_id from _v));
  set local role authenticated;
  perform ac_submit(p_id);
  reset role;
  perform pg_temp.act_as((select owner_id from _v));
  set local role authenticated;
  perform ac_approve(p_id);
  reset role;
end $$;

-- ---- 0. the original: an invoice entered in Craft OS and posted as I-VERIFY-5 ---------------
select pg_temp.act_as(staff_id) from _v;
set local role authenticated;
select ac_save_draft('eeeeeee0-eeee-4eee-8eee-eeeeeeeeeeee', 'invoice',
  '{"master":{"docDate":"2026-12-10","debtorCode":"300-T001","debtorName":"Test Customer","creditTerm":"30 Days","salesLocation":"HQ",
              "currencyRate":1,"description":"original","submitEInvoice":false},
    "details":[{"accNo":"500-0000","description":"Beans","qty":2,"unitPrice":50}]}', null, null, null, null);
reset role;
select pg_temp.through('eeeeeee0-eeee-4eee-8eee-eeeeeeeeeeee');
select pg_temp.post('eeeeeee0-eeee-4eee-8eee-eeeeeeeeeeee', 'posted', 'I-VERIFY-5');

-- ---- 1. a change saves: date, description, total and party from the caller --------------------
select pg_temp.act_as(staff_id) from _v;
set local role authenticated;
select ac_save_draft('eeeeeee1-eeee-4eee-8eee-eeeeeeeeeeee', 'amend',
  '{"target":{"docType":"invoice","docNo":" I-VERIFY-5 "},"basis":"f00d","docDate":"2026-12-14",
    "record":{"master":{"docDate":"2026-12-11","debtorCode":"300-T001","debtorName":"Test Customer","creditTerm":"30 Days",
                        "salesLocation":"HQ","currencyRate":1,"description":"changed","submitEInvoice":false},
              "details":[{"accNo":"500-0000","description":"Beans","qty":3,"unitPrice":50}]},
    "before":{"master":{"description":"original"}}}', '2020-01-01', ' 300-T001 ', 150, 'wrong');
do $$ declare a ac_drafts; begin
  select * into a from ac_drafts where id = 'eeeeeee1-eeee-4eee-8eee-eeeeeeeeeeee';
  if a.doc_date::text <> '2026-12-14' or a.description <> 'Change I-VERIFY-5' or a.total <> 150 or a.party_code <> '300-T001'
     or a.status <> 'draft' or a.amended_at is not null then
    raise exception 'VERIFY FAIL: 1 change facts are % / % / % / % / %', a.doc_date, a.description, a.total, a.party_code, a.status;
  end if;
end $$;

-- ---- 2. what a change needs ------------------------------------------------------------------
select pg_temp.expect_error($q$select ac_save_draft('eeeeeef1-eeee-4eee-8eee-eeeeeeeeeeee', 'amend',
  '{"target":{"docType":"knock_off","docNo":"KO-1"},"basis":"b","docDate":"2026-12-14","record":{}}', null, null, 0, null)$q$,
  'A change needs the document, what it started from and the new record.', '2 a change of a knock-off');
select pg_temp.expect_error($q$select ac_save_draft('eeeeeef1-eeee-4eee-8eee-eeeeeeeeeeee', 'amend',
  '{"target":{"docType":"void","docNo":"X-1"},"basis":"b","docDate":"2026-12-14","record":{}}', null, null, 0, null)$q$,
  'A change needs the document, what it started from and the new record.', '2 a change of a type that is no document');
select pg_temp.expect_error($q$select ac_save_draft('eeeeeef1-eeee-4eee-8eee-eeeeeeeeeeee', 'amend',
  '{"target":{"docType":"invoice","docNo":"  "},"basis":"b","docDate":"2026-12-14","record":{}}', null, null, 0, null)$q$,
  'A change needs the document, what it started from and the new record.', '2 a change with no number');
select pg_temp.expect_error($q$select ac_save_draft('eeeeeef1-eeee-4eee-8eee-eeeeeeeeeeee', 'amend',
  '{"target":{"docType":"invoice","docNo":"I-9"},"basis":" ","docDate":"2026-12-14","record":{}}', null, null, 0, null)$q$,
  'A change needs the document, what it started from and the new record.', '2 a change with a blank basis');
select pg_temp.expect_error($q$select ac_save_draft('eeeeeef1-eeee-4eee-8eee-eeeeeeeeeeee', 'amend',
  '{"target":{"docType":"invoice","docNo":"I-9"},"basis":7,"docDate":"2026-12-14","record":{}}', null, null, 0, null)$q$,
  'A change needs the document, what it started from and the new record.', '2 a change whose basis is not text');
select pg_temp.expect_error($q$select ac_save_draft('eeeeeef1-eeee-4eee-8eee-eeeeeeeeeeee', 'amend',
  '{"target":{"docType":"invoice","docNo":"I-9"},"basis":"b","docDate":"2026-12-14","record":[]}', null, null, 0, null)$q$,
  'A change needs the document, what it started from and the new record.', '2 a change whose record is not an object');
select pg_temp.expect_error($q$select ac_save_draft('eeeeeef1-eeee-4eee-8eee-eeeeeeeeeeee', 'amend',
  '{"target":{"docType":"invoice","docNo":"I-9"},"basis":"b","record":{}}', null, null, 0, null)$q$,
  'The document has no date.', '2 a change with no date');

select pg_temp.expect_error($q$select ac_save_draft('eeeeeef1-eeee-4eee-8eee-eeeeeeeeeeee', 'amend',
  '{"target":{"docType":"invoice","docNo":"I-9"},"basis":"b","docDate":"2026-12-14","record":{}}', null, null, null, null)$q$,
  'A change needs its new total.', '2 a change with no total');

-- ---- 3. one waiting change per document, and no void while it waits --------------------------
select pg_temp.expect_error($q$select ac_save_draft('eeeeeee2-eeee-4eee-8eee-eeeeeeeeeeee', 'amend',
  '{"target":{"docType":"invoice","docNo":"i-verify-5\t"},"basis":"b","docDate":"2026-12-14","record":{}}', null, null, 0, null)$q$,
  'A change to i-verify-5 is already waiting in Craft OS.', '3 a second waiting change of the same invoice');
select pg_temp.expect_error($q$select ac_save_draft('eeeeeee3-eeee-4eee-8eee-eeeeeeeeeeee', 'void',
  '{"target":{"docType":"invoice","docNo":" i-verify-5 "},"voidReason":"wrong","docDate":"2026-12-14"}', null, null, 0, null)$q$,
  'A change to i-verify-5 is waiting. Approve or reject it first.', '3 a void while a change waits');
-- The same number of another type is another document; the change itself may be edited again.
select ac_save_draft('eeeeeef2-eeee-4eee-8eee-eeeeeeeeeeee', 'amend',
  '{"target":{"docType":"credit_note","docNo":"I-VERIFY-5"},"basis":"b","docDate":"2026-12-14","record":{}}', null, null, 0, null);
select ac_save_draft('eeeeeee1-eeee-4eee-8eee-eeeeeeeeeeee', 'amend',
  (select payload from ac_drafts where id = 'eeeeeee1-eeee-4eee-8eee-eeeeeeeeeeee'), null, '300-T001', 150, null);
reset role;

-- ---- 4. the change posts: the original holds the new record --------------------------------
select pg_temp.through('eeeeeee1-eeee-4eee-8eee-eeeeeeeeeeee');
select pg_temp.post('eeeeeee1-eeee-4eee-8eee-eeeeeeeeeeee', 'posted', 'I-VERIFY-5');
do $$ declare o ac_drafts; a ac_drafts; begin
  select * into o from ac_drafts where id = 'eeeeeee0-eeee-4eee-8eee-eeeeeeeeeeee';
  select * into a from ac_drafts where id = 'eeeeeee1-eeee-4eee-8eee-eeeeeeeeeeee';
  if a.status <> 'posted' or a.autocount_doc_no <> 'I-VERIFY-5' then
    raise exception 'VERIFY FAIL: 4 the change is % / %', a.status, a.autocount_doc_no;
  end if;
  if o.amended_at is null or o.status <> 'posted' or o.autocount_doc_no <> 'I-VERIFY-5' then
    raise exception 'VERIFY FAIL: 4 the original was not stamped (% / %)', o.amended_at, o.status;
  end if;
  if o.payload is distinct from a.payload -> 'record' or o.total <> 150 or o.doc_date::text <> '2026-12-11' or o.description <> 'changed' then
    raise exception 'VERIFY FAIL: 4 the original holds % / % / %', o.total, o.doc_date, o.description;
  end if;
  if a.amended_at is not null or o.voided_at is not null then
    raise exception 'VERIFY FAIL: 4 the change stamped itself or voided the original';
  end if;
  if not exists (select 1 from ac_events where draft_id = 'eeeeeee0-eeee-4eee-8eee-eeeeeeeeeeee' and action = 'amended'
                                        and detail ->> 'amend' = 'eeeeeee1-eeee-4eee-8eee-eeeeeeeeeeee') then
    raise exception 'VERIFY FAIL: 4 no amended event on the original';
  end if;
  if exists (select 1 from ac_drafts where parent_id = 'eeeeeee1-eeee-4eee-8eee-eeeeeeeeeeee') then
    raise exception 'VERIFY FAIL: 4 a change spawned a knock-off';
  end if;
  if not exists (select 1 from pg_indexes where indexname = 'ac_drafts_doc_no_uidx' and indexdef like '%customer%supplier%void%amend%') then
    raise exception 'VERIFY FAIL: 4 ac_drafts_doc_no_uidx still covers changes';
  end if;
end $$;

-- ---- 5. a posted change frees the document: a second change posts with the same number ------
select pg_temp.act_as(staff_id) from _v;
set local role authenticated;
select ac_save_draft('eeeeeee4-eeee-4eee-8eee-eeeeeeeeeeee', 'amend',
  '{"target":{"docType":"invoice","docNo":"I-VERIFY-5"},"basis":"b2","docDate":"2026-12-14",
    "record":{"master":{"description":"changed twice"},"details":[]}}', null, '300-T001', 160, null);
reset role;
select pg_temp.through('eeeeeee4-eeee-4eee-8eee-eeeeeeeeeeee');
select pg_temp.post('eeeeeee4-eeee-4eee-8eee-eeeeeeeeeeee', 'posted', 'i-verify-5');
do $$ begin
  if (select count(*) from ac_drafts where id in ('eeeeeee1-eeee-4eee-8eee-eeeeeeeeeeee', 'eeeeeee4-eeee-4eee-8eee-eeeeeeeeeeee')
                                       and status = 'posted') <> 2 then
    raise exception 'VERIFY FAIL: 5 two changes of one document did not both post';
  end if;
  -- No docDate in this record's master: the original keeps its date; the description follows.
  if (select description from ac_drafts where id = 'eeeeeee0-eeee-4eee-8eee-eeeeeeeeeeee') <> 'changed twice'
     or (select doc_date::text from ac_drafts where id = 'eeeeeee0-eeee-4eee-8eee-eeeeeeeeeeee') <> '2026-12-11'
     or (select total from ac_drafts where id = 'eeeeeee0-eeee-4eee-8eee-eeeeeeeeeeee') <> 160 then
    raise exception 'VERIFY FAIL: 5 the second change did not stamp the original';
  end if;
end $$;

-- ---- 6. a void and a change of one document: a rejected change frees the void, a void blocks a change
select pg_temp.act_as(staff_id) from _v;
set local role authenticated;
select ac_save_draft('eeeeeee5-eeee-4eee-8eee-eeeeeeeeeeee', 'amend',
  '{"target":{"docType":"invoice","docNo":"I-VERIFY-5"},"basis":"b3","docDate":"2026-12-14","record":{}}', null, null, 0, null);
select ac_submit('eeeeeee5-eeee-4eee-8eee-eeeeeeeeeeee');
select pg_temp.expect_error($q$select ac_save_draft('eeeeeee3-eeee-4eee-8eee-eeeeeeeeeeee', 'void',
  '{"target":{"docType":"invoice","docNo":"I-VERIFY-5"},"voidReason":"wrong","docDate":"2026-12-14"}', null, null, 0, null)$q$,
  'A change to I-VERIFY-5 is waiting. Approve or reject it first.', '6 a void while a submitted change waits');
reset role;
select pg_temp.act_as(owner_id) from _v;
set local role authenticated;
select ac_reject('eeeeeee5-eeee-4eee-8eee-eeeeeeeeeeee', 'verify');
reset role;
select pg_temp.act_as(staff_id) from _v;
set local role authenticated;
select ac_save_draft('eeeeeee3-eeee-4eee-8eee-eeeeeeeeeeee', 'void',
  '{"target":{"docType":"invoice","docNo":"I-VERIFY-5"},"voidReason":"wrong","docDate":"2026-12-14"}', null, null, 0, null);
select pg_temp.expect_error($q$select ac_save_draft('eeeeeee6-eeee-4eee-8eee-eeeeeeeeeeee', 'amend',
  '{"target":{"docType":"invoice","docNo":" i-verify-5 "},"basis":"b","docDate":"2026-12-14","record":{}}', null, null, 0, null)$q$,
  'i-verify-5 is being voided or is void.', '6 a change while a void waits');
-- The rejected change cannot come back either while the void stands.
select pg_temp.expect_error($q$select ac_save_draft('eeeeeee5-eeee-4eee-8eee-eeeeeeeeeeee', 'amend',
  '{"target":{"docType":"invoice","docNo":"I-VERIFY-5"},"basis":"b3","docDate":"2026-12-14","record":{}}', null, null, 0, null)$q$,
  'I-VERIFY-5 is being voided or is void.', '6 a rejected change saved again while a void waits');
reset role;
select pg_temp.through('eeeeeee3-eeee-4eee-8eee-eeeeeeeeeeee');
select pg_temp.post('eeeeeee3-eeee-4eee-8eee-eeeeeeeeeeee', 'posted', 'I-VERIFY-5');
select pg_temp.act_as(staff_id) from _v;
set local role authenticated;
select pg_temp.expect_error($q$select ac_save_draft('eeeeeee6-eeee-4eee-8eee-eeeeeeeeeeee', 'amend',
  '{"target":{"docType":"invoice","docNo":"I-VERIFY-5"},"basis":"b","docDate":"2026-12-14","record":{}}', null, null, 0, null)$q$,
  'I-VERIFY-5 is being voided or is void.', '6 a change of a void document');
reset role;
do $$ begin
  if (select voided_at from ac_drafts where id = 'eeeeeee0-eeee-4eee-8eee-eeeeeeeeeeee') is null then
    raise exception 'VERIFY FAIL: 6 the void did not stamp the original';
  end if;
end $$;

-- ---- 7. a change a person marks posted stamps the original too; a failed change blocks nothing ---
select pg_temp.act_as(staff_id) from _v;
set local role authenticated;
select ac_save_draft('eeeeeee7-eeee-4eee-8eee-eeeeeeeeeeee', 'journal',
  '{"master":{"docDate":"2026-12-12","description":"journal before"},"details":[]}', null, null, null, null);
reset role;
select pg_temp.through('eeeeeee7-eeee-4eee-8eee-eeeeeeeeeeee');
select pg_temp.post('eeeeeee7-eeee-4eee-8eee-eeeeeeeeeeee', 'posted', 'JV-VERIFY-5');
select pg_temp.act_as(staff_id) from _v;
set local role authenticated;
select ac_save_draft('eeeeeee8-eeee-4eee-8eee-eeeeeeeeeeee', 'amend',
  '{"target":{"docType":"journal","docNo":"JV-VERIFY-5"},"basis":"b","docDate":"2026-12-14",
    "record":{"master":{"docDate":"2026-12-13","description":"journal after"},"details":[]}}', null, null, 42, null);
reset role;
select pg_temp.through('eeeeeee8-eeee-4eee-8eee-eeeeeeeeeeee');
select pg_temp.post('eeeeeee8-eeee-4eee-8eee-eeeeeeeeeeee', 'failed_validation', null);
select pg_temp.act_as(staff_id) from _v;
set local role authenticated;
-- A failed change neither waits nor blocks a void.
select ac_save_draft('eeeeeee9-eeee-4eee-8eee-eeeeeeeeeeee', 'void',
  '{"target":{"docType":"journal","docNo":"JV-VERIFY-5"},"voidReason":"check only","docDate":"2026-12-14"}', null, null, 0, null);
select ac_discard('eeeeeee9-eeee-4eee-8eee-eeeeeeeeeeee');
-- Edited and sent again; this time AutoCount's answer is lost and a person marks it posted.
select ac_save_draft('eeeeeee8-eeee-4eee-8eee-eeeeeeeeeeee', 'amend',
  (select payload from ac_drafts where id = 'eeeeeee8-eeee-4eee-8eee-eeeeeeeeeeee'), null, null, 42, null);
reset role;
select pg_temp.through('eeeeeee8-eeee-4eee-8eee-eeeeeeeeeeee');
select pg_temp.post('eeeeeee8-eeee-4eee-8eee-eeeeeeeeeeee', 'needs_review', null);
select pg_temp.act_as(owner_id) from _v;
set local role authenticated;
select ac_resolve('eeeeeee8-eeee-4eee-8eee-eeeeeeeeeeee', 'mark_posted', ' jv-verify-5 ');
reset role;
do $$ declare o ac_drafts; begin
  select * into o from ac_drafts where id = 'eeeeeee7-eeee-4eee-8eee-eeeeeeeeeeee';
  if o.amended_at is null or o.description <> 'journal after' or o.doc_date::text <> '2026-12-13' or o.total <> 42 then
    raise exception 'VERIFY FAIL: 7 a change marked posted by a person did not stamp the journal (% / % / %)', o.amended_at, o.description, o.total;
  end if;
end $$;

-- ---- 8. an entry-only user cannot approve a change -------------------------------------------
select pg_temp.act_as(staff_id) from _v;
set local role authenticated;
select ac_save_draft('eeeeee10-eeee-4eee-8eee-eeeeeeeeeeee', 'amend',
  '{"target":{"docType":"journal","docNo":"JV-VERIFY-5"},"basis":"b","docDate":"2026-12-14","record":{}}', null, null, 0, null);
select ac_submit('eeeeee10-eeee-4eee-8eee-eeeeeeeeeeee');
reset role;
select pg_temp.act_as(staff2_id) from _v;
set local role authenticated;
select pg_temp.expect_error($q$select ac_approve('eeeeee10-eeee-4eee-8eee-eeeeeeeeeeee')$q$,
  'You need Approve accounting documents to do this.', '8 an entry-only user approving a change');
reset role;

-- ---- 9. a purchase invoice change keeps its own bill number but cannot take another's (A7) ------
select pg_temp.act_as(staff_id) from _v;
set local role authenticated;
select ac_save_draft('eeeeee20-eeee-4eee-8eee-eeeeeeeeeeee', 'purchase_invoice',
  '{"master":{"docDate":"2026-12-10","creditorCode":"400-T001","supplierInvoiceNo":"B-VERIFY-5","description":"bill 5"},"details":[]}',
  null, null, null, null);
select ac_save_draft('eeeeee21-eeee-4eee-8eee-eeeeeeeeeeee', 'purchase_invoice',
  '{"master":{"docDate":"2026-12-10","creditorCode":"400-T001","supplierInvoiceNo":"B-VERIFY-6","description":"bill 6"},"details":[]}',
  null, null, null, null);
reset role;
select pg_temp.through('eeeeee20-eeee-4eee-8eee-eeeeeeeeeeee');
select pg_temp.post('eeeeee20-eeee-4eee-8eee-eeeeeeeeeeee', 'posted', 'PI-VERIFY-5');
select pg_temp.through('eeeeee21-eeee-4eee-8eee-eeeeeeeeeeee');
select pg_temp.post('eeeeee21-eeee-4eee-8eee-eeeeeeeeeeee', 'posted', 'PI-VERIFY-6');
select pg_temp.act_as(staff_id) from _v;
set local role authenticated;
select ac_save_draft('eeeeee22-eeee-4eee-8eee-eeeeeeeeeeee', 'amend',
  '{"target":{"docType":"purchase_invoice","docNo":"pi-verify-5"},"basis":"b","docDate":"2026-12-14",
    "record":{"master":{"docDate":"2026-12-10","creditorCode":"400-T001","supplierInvoiceNo":" b-verify-5 ","description":"bill 5 changed"},
              "details":[]}}', null, '400-T001', 0, null);
select pg_temp.expect_error($q$select ac_save_draft('eeeeee22-eeee-4eee-8eee-eeeeeeeeeeee', 'amend',
  '{"target":{"docType":"purchase_invoice","docNo":"pi-verify-5"},"basis":"b","docDate":"2026-12-14",
    "record":{"master":{"docDate":"2026-12-10","creditorCode":" 400-t001 ","supplierInvoiceNo":" b-verify-6 ","description":"bill 5 changed"},
              "details":[]}}', null, '400-T001', 0, null)$q$,
  'Bill b-verify-6 from this supplier is already entered in Craft OS.', '9 a change taking another bill number of the supplier');
reset role;

-- ---- 10. a retried change waits for the guards it skipped while it was failed (A6) --------------
select pg_temp.through('eeeeee22-eeee-4eee-8eee-eeeeeeeeeeee');
select pg_temp.post('eeeeee22-eeee-4eee-8eee-eeeeeeeeeeee', 'failed_auth', null);
select pg_temp.act_as(staff_id) from _v;
set local role authenticated;
select ac_save_draft('eeeeee23-eeee-4eee-8eee-eeeeeeeeeeee', 'amend',
  '{"target":{"docType":"purchase_invoice","docNo":"PI-VERIFY-5"},"basis":"b","docDate":"2026-12-14","record":{}}', null, null, 0, null);
reset role;
select pg_temp.act_as(owner_id) from _v;
set local role authenticated;
select pg_temp.expect_error($q$select ac_retry('eeeeee22-eeee-4eee-8eee-eeeeeeeeeeee')$q$,
  'A change to pi-verify-5 is already waiting in Craft OS.', '10 a retry of a change while another change waits');
reset role;
select pg_temp.act_as(staff_id) from _v;
set local role authenticated;
select ac_discard('eeeeee23-eeee-4eee-8eee-eeeeeeeeeeee');
reset role;
select pg_temp.act_as(owner_id) from _v;
set local role authenticated;
select ac_retry('eeeeee22-eeee-4eee-8eee-eeeeeeeeeeee');
reset role;
do $$ begin
  if (select status from ac_drafts where id = 'eeeeee22-eeee-4eee-8eee-eeeeeeeeeeee') <> 'approved' then
    raise exception 'VERIFY FAIL: 10 the retried change is not approved';
  end if;
end $$;

-- ---- 11. a stamp that fails is logged and the change still posts (M1) ---------------------------
-- The stamp is broken on purpose inside this transaction only: the rollback below restores it.
create or replace function ac_stamp_amended(p_amend uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  raise exception 'verify: stamp broken';
end $$;
select pg_temp.post('eeeeee22-eeee-4eee-8eee-eeeeeeeeeeee', 'posted', 'PI-VERIFY-5');
do $$ begin
  if (select status from ac_drafts where id = 'eeeeee22-eeee-4eee-8eee-eeeeeeeeeeee') <> 'posted' then
    raise exception 'VERIFY FAIL: 11 a change whose stamp failed did not post';
  end if;
  if not exists (select 1 from ac_events where draft_id = 'eeeeee22-eeee-4eee-8eee-eeeeeeeeeeee' and action = 'stamp_failed'
                                        and detail ->> 'error' like '%verify: stamp broken%') then
    raise exception 'VERIFY FAIL: 11 no stamp_failed event';
  end if;
  if (select amended_at from ac_drafts where id = 'eeeeee20-eeee-4eee-8eee-eeeeeeeeeeee') is not null then
    raise exception 'VERIFY FAIL: 11 the original was stamped by a broken stamp';
  end if;
end $$;

rollback;
select 'VERIFY accounts plan 5 OK' as result;
