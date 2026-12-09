-- ============================================================================
-- VERIFY accounts purchase and sales (2026-12-11). Runs in one transaction and rolls back: leaves no data.
-- Any failed check raises 'VERIFY FAIL: …'. Needs 1 active owner and 2 active staff (dev has them).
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

-- ---- 1. an invoice's date, total, description and party come from its payload ---------
select pg_temp.act_as(staff_id) from _v;
set local role authenticated;
select ac_save_draft('ccccccc1-cccc-4ccc-8ccc-cccccccccccc', 'invoice',
  '{"master":{"docDate":"2026-12-05","debtorCode":"300-T001","debtorName":"Customer One","creditTerm":"C.O.D.","salesLocation":"HQ",
              "currencyRate":1,"description":"verify invoice","inclusiveTax":false,"submitEInvoice":false},
    "details":[{"accNo":"500-0000","description":"a","qty":3,"unitPrice":33.33},{"accNo":"500-0000","description":"b","qty":1,"unitPrice":0.01},
               {"accNo":"500-0000","description":"not numbers","qty":"2","unitPrice":"5"}]}',
  '2020-01-01', 'WRONG', 999, 'wrong');
do $$ declare v ac_drafts; begin
  select * into v from ac_drafts where id = 'ccccccc1-cccc-4ccc-8ccc-cccccccccccc';
  if v.doc_date::text <> '2026-12-05' or v.total <> 100.00 or v.description <> 'verify invoice' or v.party_code <> '300-T001' then
    raise exception 'VERIFY FAIL: 1 invoice facts are % / % / % / %', v.doc_date, v.total, v.description, v.party_code;
  end if;
end $$;
select pg_temp.expect_error($q$select ac_save_draft('ccccccc9-cccc-4ccc-8ccc-cccccccccccc', 'invoice', '{"master":{},"details":[]}', '2026-12-09', null, 1, 'x')$q$,
  'The document has no date.', '1 invoice without a date in its payload');

-- ---- 2. a purchase invoice's party is its supplier; 3. a quotation may have no customer code -------
select ac_save_draft('ccccccc2-cccc-4ccc-8ccc-cccccccccccc', 'purchase_invoice',
  '{"master":{"docDate":"2026-12-06","creditorCode":"400-T001","creditorName":"Supplier One","debtorCode":"WRONG","creditTerm":"C.O.D.",
              "purchaseLocation":"HQ","currencyRate":1,"description":"verify bill","supplierInvoiceNo":"SUP-1"},
    "details":[{"accNo":"610-0000","description":"a","qty":2,"unitPrice":12.5}]}', null, null, null, null);
select ac_save_draft('ccccccc3-cccc-4ccc-8ccc-cccccccccccc', 'quotation',
  '{"master":{"docDate":"2026-12-07","debtorCode":" ","debtorName":"A prospect","creditTerm":"C.O.D.","salesLocation":"HQ","currencyRate":1,"description":"verify quote"},
    "details":[{"description":"a","qty":1,"unitPrice":55}]}', null, null, null, null);
do $$ declare b ac_drafts; q ac_drafts; begin
  select * into b from ac_drafts where id = 'ccccccc2-cccc-4ccc-8ccc-cccccccccccc';
  select * into q from ac_drafts where id = 'ccccccc3-cccc-4ccc-8ccc-cccccccccccc';
  if b.party_code <> '400-T001' or b.total <> 25 or b.doc_date::text <> '2026-12-06' then
    raise exception 'VERIFY FAIL: 2 bill facts are % / % / %', b.party_code, b.total, b.doc_date;
  end if;
  if q.party_code is not null or q.total <> 55 then
    raise exception 'VERIFY FAIL: 3 quotation facts are % / %', q.party_code, q.total;
  end if;
end $$;

-- ---- 4. one supplier bill number once ------------------------------------------------
select pg_temp.expect_error($q$select ac_save_draft('ccccccc4-cccc-4ccc-8ccc-cccccccccccc', 'purchase_invoice',
  '{"master":{"docDate":"2026-12-06","creditorCode":"400-T001","supplierInvoiceNo":" sup-1 ","description":"again"},"details":[]}', null, null, null, null)$q$,
  'Bill sup-1 from this supplier is already entered in Craft OS.', '4 the same bill from the same supplier');
select pg_temp.expect_error($q$select ac_save_draft('ccccccc7-cccc-4ccc-8ccc-cccccccccccc', 'purchase_invoice',
  '{"master":{"docDate":"2026-12-06","creditorCode":"400-t001","supplierInvoiceNo":"SUP-1\t","description":"again"},"details":[]}', null, null, null, null)$q$,
  'Bill SUP-1 from this supplier is already entered in Craft OS.', '4 the same bill with another letter case and a tab');
-- Another supplier may use the same number, and the first draft may be saved again.
select ac_save_draft('ccccccc5-cccc-4ccc-8ccc-cccccccccccc', 'purchase_invoice',
  '{"master":{"docDate":"2026-12-06","creditorCode":"400-T002","supplierInvoiceNo":"SUP-1","description":"other supplier"},"details":[]}', null, null, null, null);
select ac_save_draft('ccccccc2-cccc-4ccc-8ccc-cccccccccccc', 'purchase_invoice',
  '{"master":{"docDate":"2026-12-06","creditorCode":"400-T001","creditorName":"Supplier One","creditTerm":"C.O.D.",
              "purchaseLocation":"HQ","currencyRate":1,"description":"verify bill","supplierInvoiceNo":"SUP-1"},
    "details":[{"accNo":"610-0000","description":"a","qty":2,"unitPrice":12.5}]}', null, null, null, null);
-- An edit that would take another draft's number is refused too.
select pg_temp.expect_error($q$select ac_save_draft('ccccccc5-cccc-4ccc-8ccc-cccccccccccc', 'purchase_invoice',
  '{"master":{"docDate":"2026-12-06","creditorCode":"400-T001","supplierInvoiceNo":"SUP-1","description":"moved"},"details":[]}', null, null, null, null)$q$,
  'Bill SUP-1 from this supplier is already entered in Craft OS.', '4 an edit onto another draft''s bill number');

-- ---- 5. files: the author while the draft can be edited, nobody after ------------------
insert into ac_attachments (draft_id, path, file_name, mime_type, size_bytes)
values ('ccccccc2-cccc-4ccc-8ccc-cccccccccccc', 'ccccccc2-cccc-4ccc-8ccc-cccccccccccc/a.pdf', 'bill.pdf', 'application/pdf', 1200);
do $$ begin
  if not ac_can_attach_object('ccccccc2-cccc-4ccc-8ccc-cccccccccccc/b.pdf') then raise exception 'VERIFY FAIL: 5 the author cannot add an object'; end if;
  if ac_can_attach_object('not-a-uuid/b.pdf') or ac_can_attach_object('b.pdf') or ac_can_attach_object('ccccccc2-cccc-4ccc-8ccc-cccccccccccc')
     or ac_can_attach_object('CCCCCCC2-CCCC-4CCC-8CCC-CCCCCCCCCCCC/b.pdf') or ac_can_attach_object('ccccccc2-cccc-4ccc-8ccc-cccccccccccc/x/b.pdf') then raise exception 'VERIFY FAIL: 5 an object outside a draft folder was allowed'; end if;
  begin
    insert into ac_attachments (draft_id, path, file_name, mime_type, size_bytes)
    values ('ccccccc2-cccc-4ccc-8ccc-cccccccccccc', 'ccccccc1-cccc-4ccc-8ccc-cccccccccccc/x.pdf', 'x.pdf', 'application/pdf', 10);
    raise exception 'VERIFY FAIL: 5 a path in another draft''s folder was accepted';
  exception when check_violation then null;
  end;
end $$;
reset role;
select pg_temp.act_as(staff2_id) from _v;
set local role authenticated;
do $$ declare n int; begin
  select count(*) into n from ac_attachments where draft_id = 'ccccccc2-cccc-4ccc-8ccc-cccccccccccc';
  if n <> 1 then raise exception 'VERIFY FAIL: 5 another entry user sees % files, expected 1', n; end if;
  if ac_can_attach_object('ccccccc2-cccc-4ccc-8ccc-cccccccccccc/b.pdf') then raise exception 'VERIFY FAIL: 5 another user may add an object'; end if;
  begin
    insert into ac_attachments (draft_id, path, file_name, mime_type, size_bytes)
    values ('ccccccc2-cccc-4ccc-8ccc-cccccccccccc', 'ccccccc2-cccc-4ccc-8ccc-cccccccccccc/c.pdf', 'c.pdf', 'application/pdf', 10);
    raise exception 'VERIFY FAIL: 5 another user attached a file';
  exception when insufficient_privilege then null;
  end;
  delete from ac_attachments where draft_id = 'ccccccc2-cccc-4ccc-8ccc-cccccccccccc';
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'VERIFY FAIL: 5 another user removed % files', n; end if;
end $$;
reset role;
select pg_temp.act_as(staff_id) from _v;
set local role authenticated;
select ac_submit('ccccccc2-cccc-4ccc-8ccc-cccccccccccc');
do $$ declare n int; begin
  if ac_can_attach_object('ccccccc2-cccc-4ccc-8ccc-cccccccccccc/b.pdf') then raise exception 'VERIFY FAIL: 5 an object may be added after submit'; end if;
  begin
    insert into ac_attachments (draft_id, path, file_name, mime_type, size_bytes)
    values ('ccccccc2-cccc-4ccc-8ccc-cccccccccccc', 'ccccccc2-cccc-4ccc-8ccc-cccccccccccc/d.pdf', 'd.pdf', 'application/pdf', 10);
    raise exception 'VERIFY FAIL: 5 a file was attached after submit';
  exception when insufficient_privilege then null;
  end;
  delete from ac_attachments where draft_id = 'ccccccc2-cccc-4ccc-8ccc-cccccccccccc';
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'VERIFY FAIL: 5 a file was removed after submit'; end if;
end $$;

-- ---- 4 again: a rejected draft gives its bill number back -----------------------------
reset role;
select pg_temp.act_as(owner_id) from _v;
set local role authenticated;
select ac_reject('ccccccc2-cccc-4ccc-8ccc-cccccccccccc', 'verify');
reset role;
select pg_temp.act_as(staff_id) from _v;
set local role authenticated;
select ac_save_draft('ccccccc6-cccc-4ccc-8ccc-cccccccccccc', 'purchase_invoice',
  '{"master":{"docDate":"2026-12-06","creditorCode":"400-T001","supplierInvoiceNo":"SUP-1","description":"after the reject"},"details":[]}', null, null, null, null);
reset role;

-- ---- 7. a journal keeps no party from the caller ---------------------------------------
select pg_temp.act_as(staff_id) from _v;
set local role authenticated;
select ac_save_draft('ccccccc8-cccc-4ccc-8ccc-cccccccccccc', 'journal',
  '{"master":{"docDate":"2026-12-05","description":"verify journal"},"details":[]}', null, 'WRONG', null, null);
reset role;
do $$ begin
  if (select party_code from ac_drafts where id = 'ccccccc8-cccc-4ccc-8ccc-cccccccccccc') is not null then
    raise exception 'VERIFY FAIL: 7 a journal kept the caller''s party';
  end if;
end $$;

-- ---- 6. the bucket is private ---------------------------------------------------------
do $$ begin
  if not exists (select 1 from storage.buckets where id = 'ac-attachments' and public = false and file_size_limit = 10485760) then
    raise exception 'VERIFY FAIL: 6 bucket ac-attachments is missing, public or unlimited';
  end if;
  if (select count(*) from pg_policies where schemaname = 'storage' and tablename = 'objects' and policyname like 'ac_attachments_objects_%') <> 3 then
    raise exception 'VERIFY FAIL: 6 the bucket does not have its three policies';
  end if;
end $$;

rollback;
select 'VERIFY accounts trade OK' as result;
