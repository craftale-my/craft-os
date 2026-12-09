-- ============================================================================
-- VERIFY accounts (2026-12-09). Runs in one transaction and rolls back: leaves no data.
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

-- ---- 1. staff enters and submits ------------------------------------------------
select pg_temp.act_as(staff_id) from _v;
set local role authenticated;
select ac_save_draft('aaaaaaa1-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'journal', '{"master":{},"details":[]}', '2026-12-09', null, 100, 'verify one');
do $$ begin
  if (select push_ref from ac_drafts where id = 'aaaaaaa1-aaaa-4aaa-8aaa-aaaaaaaaaaaa') <> 'CO-aaaaaaa1aaaa4aaa8aaa' then
    raise exception 'VERIFY FAIL: 1 push_ref is %', (select push_ref from ac_drafts where id = 'aaaaaaa1-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
  end if;
end $$;
select ac_submit('aaaaaaa1-aaaa-4aaa-8aaa-aaaaaaaaaaaa');

-- ---- 2. a submitted draft cannot be edited; staff cannot approve -----------------
select pg_temp.expect_error($q$select ac_save_draft('aaaaaaa1-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'journal', '{}', '2026-12-09', null, 1, 'x')$q$,
  'This document can no longer be edited.', '2 edit after submit');
select pg_temp.expect_error($q$select ac_approve('aaaaaaa1-aaaa-4aaa-8aaa-aaaaaaaaaaaa')$q$,
  'You need Approve accounting documents to do this.', '2 staff approves');
select pg_temp.expect_error($q$select * from ac_claim()$q$,
  'permission denied for function ac_claim', '2 staff claims');

-- ---- 3. the owner cannot approve their own draft, but approves the staff's -------
reset role;
select pg_temp.act_as(owner_id) from _v;
set local role authenticated;
select ac_save_draft('aaaaaaa2-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'journal', '{"master":{},"details":[]}', '2026-12-09', null, 50, 'verify two');
select ac_submit('aaaaaaa2-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
select pg_temp.expect_error($q$select ac_approve('aaaaaaa2-aaaa-4aaa-8aaa-aaaaaaaaaaaa')$q$,
  'You cannot approve a document you entered.', '3 self approval');
select pg_temp.expect_error($q$select ac_reject('aaaaaaa1-aaaa-4aaa-8aaa-aaaaaaaaaaaa', '  ')$q$,
  'Give a reason for rejecting.', '3 reject without reason');
select ac_approve('aaaaaaa1-aaaa-4aaa-8aaa-aaaaaaaaaaaa');

-- ---- 4. service: claim, unknown, claim again with needs_lookup, posted -----------
reset role;
do $$ declare v ac_drafts; begin
  select * into v from ac_claim('aaaaaaa1-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
  if v.id is null or v.status <> 'pushing' or v.needs_lookup then raise exception 'VERIFY FAIL: 4 first claim'; end if;
  if (select count(*) from ac_claim('aaaaaaa1-aaaa-4aaa-8aaa-aaaaaaaaaaaa')) <> 0 then raise exception 'VERIFY FAIL: 4 claimed twice'; end if;
  perform ac_finish(v.id, 'unknown', null, null, 'timeout', null);
  if (select count(*) from ac_claim(v.id)) <> 0 then raise exception 'VERIFY FAIL: 4 unknown claimed before its wait'; end if;
  update ac_drafts set next_attempt_at = now() - interval '1 second' where id = v.id;
  select * into v from ac_claim('aaaaaaa1-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
  if v.id is null or not v.needs_lookup or v.push_attempts <> 2 then raise exception 'VERIFY FAIL: 4 second claim'; end if;
  perform ac_finish(v.id, 'posted', 'JV-000999', 'https://x/journalentry?docNo=JV-000999', null, null);
  select * into v from ac_drafts where id = v.id;
  if v.status <> 'posted' or v.autocount_doc_no <> 'JV-000999' or v.needs_lookup then raise exception 'VERIFY FAIL: 4 posted'; end if;
  if (select count(*) from ac_events where draft_id = v.id) < 5 then raise exception 'VERIFY FAIL: 4 events'; end if;
end $$;

-- ---- 5. reject sends it back to the creator, who edits it into a draft again ------
select pg_temp.act_as(staff_id) from _v;
set local role authenticated;
select ac_save_draft('aaaaaaa3-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'journal', '{"master":{},"details":[]}', '2026-12-09', null, 10, 'verify three');
select ac_submit('aaaaaaa3-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
reset role;
select pg_temp.act_as(owner_id) from _v;
set local role authenticated;
select ac_reject('aaaaaaa3-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'Wrong account');
reset role;
select pg_temp.act_as(staff_id) from _v;
set local role authenticated;
select ac_save_draft('aaaaaaa3-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'journal', '{"master":{},"details":[]}', '2026-12-09', null, 11, 'verify three b');
do $$ begin
  if (select status || ':' || coalesce(reject_reason, '-') from ac_drafts where id = 'aaaaaaa3-aaaa-4aaa-8aaa-aaaaaaaaaaaa') <> 'draft:-' then
    raise exception 'VERIFY FAIL: 5 edit after reject';
  end if;
end $$;

-- ---- 6. auth failure can be retried by an approver; validation failure cannot -----
select ac_submit('aaaaaaa3-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
reset role;
select pg_temp.act_as(owner_id) from _v;
set local role authenticated;
select ac_approve('aaaaaaa3-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
reset role;
do $$ declare v ac_drafts; begin
  select * into v from ac_claim('aaaaaaa3-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
  perform ac_finish(v.id, 'failed_auth', null, null, '401 Unauthorized.', null);
end $$;
select pg_temp.act_as(owner_id) from _v;
set local role authenticated;
select ac_retry('aaaaaaa3-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
reset role;
do $$ declare v ac_drafts; begin
  select * into v from ac_claim('aaaaaaa3-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
  if v.id is null then raise exception 'VERIFY FAIL: 6 retry did not requeue'; end if;
  perform ac_finish(v.id, 'failed_validation', null, null, 'Account not found', null);
end $$;
select pg_temp.act_as(owner_id) from _v;
set local role authenticated;
select pg_temp.expect_error($q$select ac_retry('aaaaaaa3-aaaa-4aaa-8aaa-aaaaaaaaaaaa')$q$,
  'Only a push that failed on the API key can be retried. Edit and resubmit this one.', '6 retry a validation failure');

-- ---- 6b. a refusal after an unknown answer keeps needs_lookup, through retry -------
reset role;
select pg_temp.act_as(staff_id) from _v;
set local role authenticated;
select ac_save_draft('aaaaaaa4-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'journal', '{"master":{},"details":[]}', '2026-12-09', null, 7, 'verify four');
select ac_submit('aaaaaaa4-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
reset role;
select pg_temp.act_as(owner_id) from _v;
set local role authenticated;
select ac_approve('aaaaaaa4-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
reset role;
do $$ declare v ac_drafts; begin
  select * into v from ac_claim('aaaaaaa4-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
  perform ac_finish(v.id, 'unknown', null, null, 'timeout', null);
  update ac_drafts set next_attempt_at = now() - interval '1 second' where id = v.id;
  select * into v from ac_claim('aaaaaaa4-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
  perform ac_finish(v.id, 'failed_auth', null, null, '401 Unauthorized.', null);
  if not (select needs_lookup from ac_drafts where id = v.id) then raise exception 'VERIFY FAIL: 6b failed_auth cleared needs_lookup'; end if;
  begin
    perform ac_finish(v.id, 'posted', null, null, null, null);
    raise exception 'VERIFY FAIL: 6b finish accepted on a document that is not being pushed';
  exception when others then
    if sqlerrm like 'VERIFY FAIL%' then raise; end if;
  end;
end $$;
select pg_temp.act_as(owner_id) from _v;
set local role authenticated;
select ac_retry('aaaaaaa4-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
reset role;
do $$ declare v ac_drafts; begin
  select * into v from ac_claim('aaaaaaa4-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
  if v.id is null or not v.needs_lookup then raise exception 'VERIFY FAIL: 6b retry lost needs_lookup'; end if;
  begin
    perform ac_finish(v.id, 'posted', ' ', null, null, null);
    raise exception 'VERIFY FAIL: 6b posted without a document number';
  exception when others then
    if sqlerrm like 'VERIFY FAIL%' then raise; end if;
    if sqlerrm <> 'ac_finish: a posted document needs its AutoCount number' then raise exception 'VERIFY FAIL: 6b unexpected error: %', sqlerrm; end if;
  end;
end $$;
select pg_temp.act_as(owner_id) from _v;
set local role authenticated;

-- ---- 7. master data: manual rows by approvers only, synced rows by no user --------
insert into ac_master (kind, code, name, source) values ('journal_type', 'VERIFY', 'Verify', 'manual');
select pg_temp.expect_error($q$insert into ac_master (kind, code, name, source) values ('account', '999-VERIFY', 'x', 'autocount')$q$,
  'new row violates row-level security policy for table "ac_master"', '7 user writes a synced row');
reset role;
select pg_temp.act_as(staff_id) from _v;
set local role authenticated;
select pg_temp.expect_error($q$insert into ac_master (kind, code, name, source) values ('journal_type', 'VERIFY2', 'x', 'manual')$q$,
  'new row violates row-level security policy for table "ac_master"', '7 entry user writes a manual row');
do $$ begin
  if (select count(*) from ac_master where kind = 'journal_type' and code = 'VERIFY') <> 1 then
    raise exception 'VERIFY FAIL: 7 entry user cannot read master data';
  end if;
end $$;

reset role;
rollback;
select 'VERIFY accounts OK' as result;
