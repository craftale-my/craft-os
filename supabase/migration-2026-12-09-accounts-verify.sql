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
select ac_save_draft('aaaaaaa1-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'journal', '{"master":{"docDate":"2026-12-09","description":"verify one"},"details":[{"accNo":"904-0000","dr":100},{"accNo":"410-0000","cr":100}]}', '2026-12-09', null, 100, 'verify one');
do $$ begin
  if (select push_ref from ac_drafts where id = 'aaaaaaa1-aaaa-4aaa-8aaa-aaaaaaaaaaaa') <> 'CO-aaaaaaa1aaaa4aaa8aaa' then
    raise exception 'VERIFY FAIL: 1 push_ref is %', (select push_ref from ac_drafts where id = 'aaaaaaa1-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
  end if;
end $$;
select ac_submit('aaaaaaa1-aaaa-4aaa-8aaa-aaaaaaaaaaaa');

-- ---- 2. a submitted draft cannot be edited; staff cannot approve -----------------
select pg_temp.expect_error($q$select ac_save_draft('aaaaaaa1-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'journal', '{"master":{"docDate":"2026-12-09","description":"x"},"details":[{"accNo":"904-0000","dr":1},{"accNo":"410-0000","cr":1}]}', '2026-12-09', null, 1, 'x')$q$,
  'This document can no longer be edited.', '2 edit after submit');
select pg_temp.expect_error($q$select ac_approve('aaaaaaa1-aaaa-4aaa-8aaa-aaaaaaaaaaaa')$q$,
  'You need Approve accounting documents to do this.', '2 staff approves');
select pg_temp.expect_error($q$select * from ac_claim()$q$,
  'permission denied for function ac_claim', '2 staff claims');

-- ---- 3. the owner cannot approve their own draft, but approves the staff's -------
reset role;
select pg_temp.act_as(owner_id) from _v;
set local role authenticated;
select ac_save_draft('aaaaaaa2-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'journal', '{"master":{"docDate":"2026-12-09","description":"verify two"},"details":[{"accNo":"904-0000","dr":50},{"accNo":"410-0000","cr":50}]}', '2026-12-09', null, 50, 'verify two');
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
  perform ac_finish(v.id, 'unknown', null, null, 'timeout', null, v.push_attempts);
  if (select count(*) from ac_claim(v.id)) <> 0 then raise exception 'VERIFY FAIL: 4 unknown claimed before its wait'; end if;
  update ac_drafts set next_attempt_at = now() - interval '1 second' where id = v.id;
  select * into v from ac_claim('aaaaaaa1-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
  if v.id is null or not v.needs_lookup or v.push_attempts <> 2 then raise exception 'VERIFY FAIL: 4 second claim'; end if;
  perform ac_finish(v.id, 'posted', 'JV-000999', 'https://x/journalentry?docNo=JV-000999', null, null, v.push_attempts);
  select * into v from ac_drafts where id = v.id;
  if v.status <> 'posted' or v.autocount_doc_no <> 'JV-000999' or v.needs_lookup then raise exception 'VERIFY FAIL: 4 posted'; end if;
  if (select count(*) from ac_events where draft_id = v.id) < 5 then raise exception 'VERIFY FAIL: 4 events'; end if;
end $$;

-- ---- 5. reject sends it back to the creator, who edits it into a draft again ------
select pg_temp.act_as(staff_id) from _v;
set local role authenticated;
select ac_save_draft('aaaaaaa3-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'journal', '{"master":{"docDate":"2026-12-09","description":"verify three"},"details":[{"accNo":"904-0000","dr":10},{"accNo":"410-0000","cr":10}]}', '2026-12-09', null, 10, 'verify three');
select ac_submit('aaaaaaa3-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
reset role;
select pg_temp.act_as(owner_id) from _v;
set local role authenticated;
select ac_reject('aaaaaaa3-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'Wrong account');
reset role;
select pg_temp.act_as(staff_id) from _v;
set local role authenticated;
select ac_save_draft('aaaaaaa3-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'journal', '{"master":{"docDate":"2026-12-09","description":"verify three b"},"details":[{"accNo":"904-0000","dr":11},{"accNo":"410-0000","cr":11}]}', '2026-12-09', null, 11, 'verify three b');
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
  perform ac_finish(v.id, 'failed_auth', null, null, '401 Unauthorized.', null, v.push_attempts);
end $$;
select pg_temp.act_as(owner_id) from _v;
set local role authenticated;
select ac_retry('aaaaaaa3-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
reset role;
do $$ declare v ac_drafts; begin
  select * into v from ac_claim('aaaaaaa3-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
  if v.id is null then raise exception 'VERIFY FAIL: 6 retry did not requeue'; end if;
  perform ac_finish(v.id, 'failed_validation', null, null, 'Account not found', null, v.push_attempts);
end $$;
select pg_temp.act_as(owner_id) from _v;
set local role authenticated;
select pg_temp.expect_error($q$select ac_retry('aaaaaaa3-aaaa-4aaa-8aaa-aaaaaaaaaaaa')$q$,
  'Only a push that failed on the API key can be retried. Edit and resubmit this one.', '6 retry a validation failure');

-- ---- 6b. a refusal after an unknown answer keeps needs_lookup, through retry -------
reset role;
select pg_temp.act_as(staff_id) from _v;
set local role authenticated;
select ac_save_draft('aaaaaaa4-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'journal', '{"master":{"docDate":"2026-12-09","description":"verify four"},"details":[{"accNo":"904-0000","dr":7},{"accNo":"410-0000","cr":7}]}', '2026-12-09', null, 7, 'verify four');
select ac_submit('aaaaaaa4-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
reset role;
select pg_temp.act_as(owner_id) from _v;
set local role authenticated;
select ac_approve('aaaaaaa4-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
reset role;
do $$ declare v ac_drafts; begin
  select * into v from ac_claim('aaaaaaa4-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
  perform ac_finish(v.id, 'unknown', null, null, 'timeout', null, v.push_attempts);
  update ac_drafts set next_attempt_at = now() - interval '1 second' where id = v.id;
  select * into v from ac_claim('aaaaaaa4-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
  perform ac_finish(v.id, 'failed_auth', null, null, '401 Unauthorized.', null, v.push_attempts);
  if not (select needs_lookup from ac_drafts where id = v.id) then raise exception 'VERIFY FAIL: 6b failed_auth cleared needs_lookup'; end if;
  begin
    perform ac_finish(v.id, 'posted', null, null, null, null, v.push_attempts);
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
    perform ac_finish(v.id, 'posted', ' ', null, null, null, v.push_attempts);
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

-- ---- 8. a journal's date, description and total come from its payload, not the arguments ----
reset role;
select pg_temp.act_as(staff_id) from _v;
set local role authenticated;
select ac_save_draft('aaaaaaa7-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'journal',
  '{"master":{"docDate":"2026-12-08","description":"From payload"},"details":[{"accNo":"a","dr":12.5},{"accNo":"b","dr":7.5},{"accNo":"c","cr":20}]}',
  '2001-01-01', null, 1, 'ignored');
do $$ begin
  if (select doc_date::text || '|' || description || '|' || total::text from ac_drafts where id = 'aaaaaaa7-aaaa-4aaa-8aaa-aaaaaaaaaaaa')
     <> '2026-12-08|From payload|20.00' then
    raise exception 'VERIFY FAIL: 8 fields not from payload: %',
      (select doc_date::text || '|' || description || '|' || total::text from ac_drafts where id = 'aaaaaaa7-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
  end if;
end $$;
select ac_save_draft('aaaaaaa7-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'journal',
  '{"master":{"docDate":"2026-12-07","description":"Edited"},"details":[{"accNo":"a","dr":3},{"accNo":"c","cr":3}]}',
  '2001-01-01', null, 999, 'ignored');
do $$ begin
  if (select doc_date::text || '|' || description || '|' || total::text from ac_drafts where id = 'aaaaaaa7-aaaa-4aaa-8aaa-aaaaaaaaaaaa')
     <> '2026-12-07|Edited|3.00' then
    raise exception 'VERIFY FAIL: 8 edit did not take its fields from the payload';
  end if;
end $$;
select pg_temp.expect_error($q$select ac_save_draft('aaaaaaa8-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'journal', '{"master":{},"details":[]}', '2026-12-09', null, 1, 'x')$q$,
  'The document has no date.', '8 journal without a date');
select pg_temp.expect_error($q$select ac_save_draft('aaaaaaa8-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'journal', '{"master":{"docDate":"not-a-date"},"details":[]}', '2026-12-09', null, 1, 'x')$q$,
  'The document has no date.', '8 journal with a bad date');

-- ---- 9. a stale push is reclaimed after 15 minutes with needs_lookup; a stale finish is refused ----
select ac_save_draft('aaaaaaa5-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'journal', '{"master":{"docDate":"2026-12-09","description":"verify five"},"details":[{"accNo":"904-0000","dr":5},{"accNo":"410-0000","cr":5}]}', '2026-12-09', null, 5, 'verify five');
select ac_submit('aaaaaaa5-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
reset role;
select pg_temp.act_as(owner_id) from _v;
set local role authenticated;
select ac_approve('aaaaaaa5-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
reset role;
do $$ declare v ac_drafts; v2 ac_drafts; begin
  select * into v from ac_claim('aaaaaaa5-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
  if v.id is null or v.needs_lookup or v.push_attempts <> 1 then raise exception 'VERIFY FAIL: 9 first claim'; end if;
  update ac_drafts set push_started_at = now() - interval '14 minutes' where id = v.id;
  if (select count(*) from ac_claim(v.id)) <> 0 then raise exception 'VERIFY FAIL: 9 reclaimed before 15 minutes'; end if;
  update ac_drafts set push_started_at = now() - interval '16 minutes' where id = v.id;
  select * into v2 from ac_claim('aaaaaaa5-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
  if v2.id is null or not v2.needs_lookup or v2.push_attempts <> 2 then raise exception 'VERIFY FAIL: 9 stale reclaim'; end if;
  begin
    perform ac_finish(v.id, 'posted', 'JV-STALE', null, null, null, v.push_attempts);
    raise exception 'VERIFY FAIL: 9 finish with an old attempt was accepted';
  exception when others then
    if sqlerrm like 'VERIFY FAIL%' then raise; end if;
    if sqlerrm not like 'ac_finish: attempt 1 of document % is no longer the current one' then
      raise exception 'VERIFY FAIL: 9 unexpected error: %', sqlerrm;
    end if;
  end;
  begin
    perform ac_finish(v.id, 'posted', 'JV-NULL', null, null, null, null);
    raise exception 'VERIFY FAIL: 9 finish without an attempt was accepted';
  exception when others then
    if sqlerrm like 'VERIFY FAIL%' then raise; end if;
  end;
  if (select status from ac_drafts where id = v.id) <> 'pushing' then raise exception 'VERIFY FAIL: 9 old attempt changed the row'; end if;
  perform ac_finish(v2.id, 'posted', 'JV-000555', null, null, null, v2.push_attempts);
  if (select status || ':' || autocount_doc_no from ac_drafts where id = v.id) <> 'posted:JV-000555' then
    raise exception 'VERIFY FAIL: 9 current attempt not accepted';
  end if;
end $$;

-- ---- 10. the 6th unknown answer becomes needs_review, which is never claimed --------
select pg_temp.act_as(staff_id) from _v;
set local role authenticated;
select ac_save_draft('aaaaaaa6-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'journal', '{"master":{"docDate":"2026-12-09","description":"verify six"},"details":[{"accNo":"904-0000","dr":6},{"accNo":"410-0000","cr":6}]}', '2026-12-09', null, 6, 'verify six');
select ac_submit('aaaaaaa6-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
reset role;
select pg_temp.act_as(owner_id) from _v;
set local role authenticated;
select ac_approve('aaaaaaa6-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
reset role;
do $$ declare v ac_drafts; i integer; begin
  for i in 1..6 loop
    select * into v from ac_claim('aaaaaaa6-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
    if v.id is null or v.push_attempts <> i then raise exception 'VERIFY FAIL: 10 claim %', i; end if;
    perform ac_finish(v.id, 'unknown', null, null, 'timeout', null, v.push_attempts);
    if i < 6 and (select status from ac_drafts where id = v.id) <> 'unknown' then raise exception 'VERIFY FAIL: 10 attempt % not unknown', i; end if;
    update ac_drafts set next_attempt_at = now() - interval '1 second' where id = v.id;
  end loop;
  select * into v from ac_drafts where id = 'aaaaaaa6-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  if v.status <> 'needs_review' or not v.needs_lookup or v.last_error <> 'timeout' then
    raise exception 'VERIFY FAIL: 10 sixth unknown is %', v.status;
  end if;
  if (select count(*) from ac_claim(v.id)) <> 0 then raise exception 'VERIFY FAIL: 10 needs_review was claimed'; end if;
  if not exists (select 1 from ac_events where draft_id = v.id and action = 'push_needs_review') then
    raise exception 'VERIFY FAIL: 10 no push_needs_review event';
  end if;
end $$;

-- ---- 11. ac_resolve: approvers only, a number to mark posted, send_again requeues without a lookup ----
select pg_temp.act_as(staff_id) from _v;
set local role authenticated;
select pg_temp.expect_error($q$select ac_resolve('aaaaaaa6-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'mark_posted', 'JV-1')$q$,
  'You need Approve accounting documents to do this.', '11 entry user resolves');
reset role;
select pg_temp.act_as(owner_id) from _v;
set local role authenticated;
select pg_temp.expect_error($q$select ac_resolve('aaaaaaa6-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'mark_posted', '  ')$q$,
  'Enter the AutoCount document number.', '11 mark_posted without a number');
select pg_temp.expect_error($q$select ac_resolve('aaaaaaa6-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'delete', null)$q$,
  'Unknown action.', '11 unknown action');
select pg_temp.expect_error($q$select ac_resolve('aaaaaaa5-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'send_again', null)$q$,
  'Only a document that needs checking can be resolved.', '11 resolve a posted document');
select ac_resolve('aaaaaaa6-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'send_again', null);
reset role;
do $$ declare v ac_drafts; begin
  select * into v from ac_claim('aaaaaaa6-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
  if v.id is null or v.needs_lookup then raise exception 'VERIFY FAIL: 11 send_again did not requeue without a lookup'; end if;
  -- push_attempts is kept, so one more unknown answer goes straight back to needs_review.
  perform ac_finish(v.id, 'unknown', null, null, 'timeout again', null, v.push_attempts);
  if (select status from ac_drafts where id = v.id) <> 'needs_review' then raise exception 'VERIFY FAIL: 11 unknown after send_again'; end if;
end $$;
select pg_temp.act_as(owner_id) from _v;
set local role authenticated;
select ac_resolve('aaaaaaa6-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'mark_posted', ' JV-000777 ');
do $$ begin
  if (select status || ':' || autocount_doc_no || ':' || needs_lookup::text from ac_drafts where id = 'aaaaaaa6-aaaa-4aaa-8aaa-aaaaaaaaaaaa')
     <> 'posted:JV-000777:false' then
    raise exception 'VERIFY FAIL: 11 mark_posted';
  end if;
  if (select actor from ac_events where draft_id = 'aaaaaaa6-aaaa-4aaa-8aaa-aaaaaaaaaaaa' and action = 'resolve_mark_posted')
     is distinct from (select owner_id from _v) then
    raise exception 'VERIFY FAIL: 11 resolve event has no actor';
  end if;
end $$;

reset role;
rollback;
select 'VERIFY accounts OK' as result;
