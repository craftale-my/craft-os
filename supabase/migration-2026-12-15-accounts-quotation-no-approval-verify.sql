-- ============================================================================
-- VERIFY accounts: a quotation needs no approval (2026-12-15). Runs in one transaction and rolls back: leaves no
-- data. Any failed check raises 'VERIFY FAIL: …'. Needs 1 active owner and 1 active staff (dev has them).
-- Run the Plan 1–5 verifies too: they must still pass.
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

-- ---- 1. the rule itself ---------------------------------------------------------------------
do $$ begin
  if not ac_skips_approval('quotation', '{}') then raise exception 'VERIFY FAIL: 1 a quotation'; end if;
  if not ac_skips_approval('void', '{"target":{"docType":"quotation","docNo":"QT-1"}}') then raise exception 'VERIFY FAIL: 1 void of a quotation'; end if;
  if not ac_skips_approval('amend', '{"target":{"docType":"quotation","docNo":"QT-1"}}') then raise exception 'VERIFY FAIL: 1 change of a quotation'; end if;
  if ac_skips_approval('invoice', '{}') then raise exception 'VERIFY FAIL: 1 an invoice skips'; end if;
  if ac_skips_approval('purchase_order', '{}') then raise exception 'VERIFY FAIL: 1 a purchase order skips'; end if;
  if ac_skips_approval('void', '{"target":{"docType":"invoice","docNo":"I-1"}}') then raise exception 'VERIFY FAIL: 1 void of an invoice skips'; end if;
  if ac_skips_approval('amend', '{"target":{"docType":"invoice","docNo":"I-1"}}') then raise exception 'VERIFY FAIL: 1 change of an invoice skips'; end if;
  -- A target on a type that has none, a target that is not text, and nulls never skip.
  if ac_skips_approval('invoice', '{"target":{"docType":"quotation"}}') then raise exception 'VERIFY FAIL: 1 invoice with a quotation target skips'; end if;
  if ac_skips_approval('void', '{"target":{"docType":["quotation"]}}') then raise exception 'VERIFY FAIL: 1 a target that is not text skips'; end if;
  if ac_skips_approval('void', null) or ac_skips_approval(null, '{}') then raise exception 'VERIFY FAIL: 1 null skips'; end if;
end $$;

-- ---- 2. a submitted quotation is approved at once, by nobody, and can be claimed ------------------
select pg_temp.act_as(staff_id) from _v;
set local role authenticated;
select ac_save_draft('fffffff1-ffff-4fff-8fff-ffffffffffff', 'quotation',
  '{"master":{"docDate":"2026-12-15","debtorName":"Walk-in","creditTerm":"C.O.D.","salesLocation":"HQ","currencyRate":1,"description":"verify quote"},
    "details":[{"description":"Coffee bar","qty":1,"unitPrice":100}]}', null, null, null, null);
select ac_submit('fffffff1-ffff-4fff-8fff-ffffffffffff');
reset role;
do $$ declare q ac_drafts; begin
  select * into q from ac_drafts where id = 'fffffff1-ffff-4fff-8fff-ffffffffffff';
  if q.status <> 'approved' or q.approved_by is not null or q.approved_at is null or q.submitted_at is null or q.next_attempt_at is null then
    raise exception 'VERIFY FAIL: 2 quotation is % / % / %', q.status, q.approved_by, q.approved_at;
  end if;
  if not exists (select 1 from ac_events where draft_id = q.id and action = 'submitted' and detail ->> 'approval' = 'not needed') then
    raise exception 'VERIFY FAIL: 2 no submitted event that says approval was not needed';
  end if;
  if (select count(*) from ac_claim('fffffff1-ffff-4fff-8fff-ffffffffffff')) <> 1 then
    raise exception 'VERIFY FAIL: 2 the quotation could not be claimed for sending';
  end if;
end $$;

-- ---- 3. it cannot be submitted twice, and only by the person who entered it ------------------------
select pg_temp.act_as(staff_id) from _v;
set local role authenticated;
select pg_temp.expect_error($q$select ac_submit('fffffff1-ffff-4fff-8fff-ffffffffffff')$q$, 'Only a draft can be submitted.', '3 second submit');
select ac_save_draft('fffffff2-ffff-4fff-8fff-ffffffffffff', 'quotation',
  '{"master":{"docDate":"2026-12-15","debtorName":"Walk-in","creditTerm":"C.O.D.","salesLocation":"HQ","currencyRate":1,"description":"verify quote 2"},
    "details":[{"description":"Coffee bar","qty":1,"unitPrice":100}]}', null, null, null, null);
reset role;
select pg_temp.act_as(owner_id) from _v;
set local role authenticated;
select pg_temp.expect_error($q$select ac_submit('fffffff2-ffff-4fff-8fff-ffffffffffff')$q$,
  'Only the person who entered this document can submit it.', '3 someone else submits');
reset role;

-- ---- 4. an invoice still waits for someone else -------------------------------------------------
select pg_temp.act_as(staff_id) from _v;
set local role authenticated;
select ac_save_draft('fffffff3-ffff-4fff-8fff-ffffffffffff', 'invoice',
  '{"master":{"docDate":"2026-12-15","debtorCode":"300-T001","debtorName":"Test Customer","creditTerm":"C.O.D.","salesLocation":"HQ",
              "currencyRate":1,"description":"verify invoice","submitEInvoice":false},
    "details":[{"accNo":"500-0000","description":"Beans","qty":1,"unitPrice":10}]}', null, null, null, null);
select ac_submit('fffffff3-ffff-4fff-8fff-ffffffffffff');
select pg_temp.expect_error($q$select ac_approve('fffffff3-ffff-4fff-8fff-ffffffffffff')$q$,
  'You need Approve accounting documents to do this.', '4 the author approves an invoice');
reset role;
do $$ declare i ac_drafts; begin
  select * into i from ac_drafts where id = 'fffffff3-ffff-4fff-8fff-ffffffffffff';
  if i.status <> 'submitted' or i.approved_at is not null then
    raise exception 'VERIFY FAIL: 4 invoice is % / %', i.status, i.approved_at;
  end if;
  if (select count(*) from ac_claim('fffffff3-ffff-4fff-8fff-ffffffffffff')) <> 0 then
    raise exception 'VERIFY FAIL: 4 an unapproved invoice was claimed for sending';
  end if;
end $$;

-- ---- 5. the void of a quotation goes straight through; the void of an invoice waits -----------------
select pg_temp.act_as(staff_id) from _v;
set local role authenticated;
select ac_save_draft('fffffff4-ffff-4fff-8fff-ffffffffffff', 'void',
  '{"target":{"docType":"quotation","docNo":"QT-VERIFY-15"},"docDate":"2026-12-15","voidReason":"verify"}', null, null, 100, null);
select ac_submit('fffffff4-ffff-4fff-8fff-ffffffffffff');
select ac_save_draft('fffffff5-ffff-4fff-8fff-ffffffffffff', 'void',
  '{"target":{"docType":"invoice","docNo":"I-VERIFY-15"},"docDate":"2026-12-15","voidReason":"verify"}', null, null, 100, null);
select ac_submit('fffffff5-ffff-4fff-8fff-ffffffffffff');
reset role;
do $$ begin
  if (select status from ac_drafts where id = 'fffffff4-ffff-4fff-8fff-ffffffffffff') <> 'approved' then
    raise exception 'VERIFY FAIL: 5 void of a quotation is %', (select status from ac_drafts where id = 'fffffff4-ffff-4fff-8fff-ffffffffffff');
  end if;
  if (select status from ac_drafts where id = 'fffffff5-ffff-4fff-8fff-ffffffffffff') <> 'submitted' then
    raise exception 'VERIFY FAIL: 5 void of an invoice is %', (select status from ac_drafts where id = 'fffffff5-ffff-4fff-8fff-ffffffffffff');
  end if;
end $$;

rollback;
select 'VERIFY accounts quotation no approval OK' as result;
