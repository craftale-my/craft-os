-- ============================================================================
-- Craft OS — Accounts on AutoCount Cloud (2026-12-09). Run on craft-os-dev. Idempotent: safe to re-run.
-- Plan: docs/superpowers/plans/2026-12-09-accounts-foundation-journal.md
-- Design: docs/superpowers/specs/2026-12-04-accounts-frontend-design.md
--
-- A1  has_accounts_cap: accounts_entry / accounts_approve, the Owner's System Roles setting wins over the default.
--     Mirrors DEFAULT_SYSTEM_ROLE_CAPS in src/shared/types/index.ts — change the two together.
-- A2  ac_master: master data copied from AutoCount (source 'autocount', written by the Edge Function only) and
--     three lists AutoCount's API does not expose (tax_code, journal_type, credit_term; source 'manual').
-- A3  ac_drafts + ac_events: a document's life in Craft OS before and after it reaches AutoCount.
-- A4  Status functions. Users: ac_save_draft, ac_submit, ac_approve, ac_reject, ac_retry, ac_resolve.
--     Service role (the Edge Function): ac_claim, ac_finish.
--     needs_review = the system cannot tell whether AutoCount has the document and will not retry it by itself;
--     an approver checks AutoCount and calls ac_resolve (mark_posted with its number, or send_again).
-- ============================================================================

do $$ begin
  if to_regclass('public.system_role_permissions') is null or to_regclass('public.staff') is null then
    raise exception 'STOP: this database has no staff / system_role_permissions tables';
  end if;
end $$;

-- ── A1 ──────────────────────────────────────────────────────────────────────
create or replace function has_accounts_cap(p_cap text) returns boolean
language sql security definer stable set search_path = public, pg_temp as $$
  select coalesce((
    select coalesce(
      (select (srp.permissions ->> p_cap)::boolean
         from system_role_permissions srp
        where srp.system_role = s.system_role),
      case p_cap
        when 'accounts_entry'   then s.system_role in ('owner', 'admin')
        when 'accounts_approve' then s.system_role in ('owner')
        else false
      end)
    from staff s
    where s.id = auth.uid() and s.is_active and s.status = 'active'
  ), false)
$$;
revoke all on function has_accounts_cap(text) from public, anon;
grant execute on function has_accounts_cap(text) to authenticated, service_role;

-- ── A2 ──────────────────────────────────────────────────────────────────────
create table if not exists ac_master (
  kind      text not null check (kind in ('account', 'debtor', 'creditor', 'product', 'payment_method',
                                          'department', 'location', 'tax_code', 'journal_type', 'credit_term')),
  code      text not null check (length(trim(code)) > 0),
  name      text not null default '',
  is_active boolean not null default true,
  source    text not null check (source in ('autocount', 'manual')),
  raw       jsonb not null default '{}'::jsonb,
  synced_at timestamptz not null default now(),
  primary key (kind, code),
  constraint ac_master_source_by_kind check ((kind in ('tax_code', 'journal_type', 'credit_term')) = (source = 'manual'))
);
alter table ac_master enable row level security;
revoke all on table ac_master from anon;
grant select, insert, update, delete on table ac_master to authenticated;

drop policy if exists ac_master_select on ac_master;
create policy ac_master_select on ac_master for select to authenticated
  using (has_accounts_cap('accounts_entry') or has_accounts_cap('accounts_approve'));
drop policy if exists ac_master_manual_insert on ac_master;
create policy ac_master_manual_insert on ac_master for insert to authenticated
  with check (source = 'manual' and has_accounts_cap('accounts_approve'));
drop policy if exists ac_master_manual_update on ac_master;
create policy ac_master_manual_update on ac_master for update to authenticated
  using (source = 'manual' and has_accounts_cap('accounts_approve'))
  with check (source = 'manual' and has_accounts_cap('accounts_approve'));
drop policy if exists ac_master_manual_delete on ac_master;
create policy ac_master_manual_delete on ac_master for delete to authenticated
  using (source = 'manual' and has_accounts_cap('accounts_approve'));

-- ── A3 ──────────────────────────────────────────────────────────────────────
create table if not exists ac_drafts (
  id                 uuid primary key,
  push_ref           text not null unique,
  doc_type           text not null check (doc_type in ('receipt', 'payment', 'journal', 'purchase_invoice',
                                                       'quotation', 'invoice', 'credit_note', 'knock_off')),
  status             text not null default 'draft'
                     check (status in ('draft', 'submitted', 'approved', 'pushing', 'posted', 'failed', 'unknown', 'needs_review', 'rejected')),
  payload            jsonb not null,
  doc_date           date not null,
  party_code         text,
  total              numeric(14, 2) not null default 0,
  description        text not null default '',
  created_by         uuid not null references staff (id),
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  submitted_at       timestamptz,
  approved_by        uuid references staff (id),
  approved_at        timestamptz,
  reject_reason      text,
  fail_kind          text check (fail_kind in ('validation', 'auth')),
  autocount_doc_no   text,
  autocount_location text,
  push_attempts      integer not null default 0,
  push_started_at    timestamptz,
  last_attempt_at    timestamptz,
  next_attempt_at    timestamptz,
  needs_lookup       boolean not null default false,
  last_error         text
);
-- The table may already exist with the older status list: replace the check so it allows needs_review.
alter table ac_drafts drop constraint if exists ac_drafts_status_check;
alter table ac_drafts add constraint ac_drafts_status_check
  check (status in ('draft', 'submitted', 'approved', 'pushing', 'posted', 'failed', 'unknown', 'needs_review', 'rejected'));
create index if not exists ac_drafts_status_idx on ac_drafts (status, approved_at);
create index if not exists ac_drafts_type_date_idx on ac_drafts (doc_type, doc_date desc);
alter table ac_drafts enable row level security;
revoke all on table ac_drafts from anon;
revoke all on table ac_drafts from authenticated;
grant select on table ac_drafts to authenticated;
drop policy if exists ac_drafts_select on ac_drafts;
create policy ac_drafts_select on ac_drafts for select to authenticated
  using (has_accounts_cap('accounts_entry') or has_accounts_cap('accounts_approve'));

create table if not exists ac_events (
  id         bigint generated always as identity primary key,
  draft_id   uuid not null references ac_drafts (id) on delete cascade,
  actor      uuid,
  action     text not null,
  detail     jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists ac_events_draft_idx on ac_events (draft_id, id);
alter table ac_events enable row level security;
revoke all on table ac_events from anon;
revoke all on table ac_events from authenticated;
grant select on table ac_events to authenticated;
drop policy if exists ac_events_select on ac_events;
create policy ac_events_select on ac_events for select to authenticated
  using (has_accounts_cap('accounts_entry') or has_accounts_cap('accounts_approve'));

-- ── A4 ──────────────────────────────────────────────────────────────────────
create or replace function ac_log(p_draft uuid, p_action text, p_detail jsonb default '{}'::jsonb) returns void
language sql security definer set search_path = public, pg_temp as $$
  insert into ac_events (draft_id, actor, action, detail) values (p_draft, auth.uid(), p_action, coalesce(p_detail, '{}'::jsonb));
$$;
revoke all on function ac_log(uuid, text, jsonb) from public, anon, authenticated;

-- For a journal the date, description and total are read from the payload, never from the caller's arguments,
-- so the list and the approver see exactly what will be sent. Other document types keep the arguments for now.
create or replace function ac_save_draft(p_id uuid, p_doc_type text, p_payload jsonb, p_doc_date date,
                                         p_party_code text, p_total numeric, p_description text) returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v ac_drafts;
  v_date  date := p_doc_date;
  v_total numeric := coalesce(p_total, 0);
  v_desc  text := coalesce(p_description, '');
begin
  if not has_accounts_cap('accounts_entry') then
    raise exception 'You need Enter accounting documents to do this.';
  end if;
  if p_id is null or p_payload is null or jsonb_typeof(p_payload) <> 'object'
     or (p_doc_type is distinct from 'journal' and p_doc_date is null) then
    raise exception 'A draft needs an id, a date and a document.';
  end if;
  if p_doc_type = 'journal' then
    begin
      v_date := nullif(trim(coalesce(p_payload -> 'master' ->> 'docDate', '')), '')::date;
    exception when others then
      v_date := null;
    end;
    v_desc := coalesce(p_payload -> 'master' ->> 'description', '');
    select coalesce(sum((e ->> 'dr')::numeric), 0) into v_total
      from jsonb_array_elements(case when jsonb_typeof(p_payload -> 'details') = 'array'
                                     then p_payload -> 'details' else '[]'::jsonb end) e
     where jsonb_typeof(e -> 'dr') = 'number';
  end if;
  select * into v from ac_drafts where id = p_id for update;
  if not found then
    if v_date is null then raise exception 'The journal has no date.'; end if;
    insert into ac_drafts (id, push_ref, doc_type, payload, doc_date, party_code, total, description, created_by)
    values (p_id, 'CO-' || substr(replace(p_id::text, '-', ''), 1, 20), p_doc_type, p_payload, v_date,
            nullif(trim(coalesce(p_party_code, '')), ''), v_total, left(v_desc, 200), auth.uid());
    perform ac_log(p_id, 'created');
    return p_id;
  end if;
  if v.created_by <> auth.uid() then
    raise exception 'Only the person who entered this document can edit it.';
  end if;
  if v.status not in ('draft', 'rejected', 'failed') then
    raise exception 'This document can no longer be edited.';
  end if;
  if v.doc_type is distinct from p_doc_type then
    raise exception 'A draft cannot change its document type.';
  end if;
  if v_date is null then raise exception 'The journal has no date.'; end if;
  update ac_drafts set
    payload = p_payload, doc_date = v_date, party_code = nullif(trim(coalesce(p_party_code, '')), ''),
    total = v_total, description = left(v_desc, 200),
    status = 'draft', submitted_at = null, approved_by = null, approved_at = null, reject_reason = null,
    fail_kind = null, last_error = null, next_attempt_at = null, updated_at = now()
  where id = p_id;
  perform ac_log(p_id, 'edited', jsonb_build_object('from', v.status));
  return p_id;
end $$;

create or replace function ac_submit(p_id uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v ac_drafts;
begin
  if not has_accounts_cap('accounts_entry') then
    raise exception 'You need Enter accounting documents to do this.';
  end if;
  select * into v from ac_drafts where id = p_id for update;
  if not found then raise exception 'Document not found.'; end if;
  if v.created_by <> auth.uid() then raise exception 'Only the person who entered this document can submit it.'; end if;
  if v.status <> 'draft' then raise exception 'Only a draft can be submitted.'; end if;
  update ac_drafts set status = 'submitted', submitted_at = now(), updated_at = now() where id = p_id;
  perform ac_log(p_id, 'submitted');
end $$;

create or replace function ac_approve(p_id uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v ac_drafts;
begin
  if not has_accounts_cap('accounts_approve') then
    raise exception 'You need Approve accounting documents to do this.';
  end if;
  select * into v from ac_drafts where id = p_id for update;
  if not found then raise exception 'Document not found.'; end if;
  if v.status <> 'submitted' then raise exception 'Only a submitted document can be approved.'; end if;
  if v.created_by = auth.uid() then raise exception 'You cannot approve a document you entered.'; end if;
  update ac_drafts set status = 'approved', approved_by = auth.uid(), approved_at = now(),
                       next_attempt_at = now(), updated_at = now() where id = p_id;
  perform ac_log(p_id, 'approved');
end $$;

create or replace function ac_reject(p_id uuid, p_reason text) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v ac_drafts;
begin
  if not has_accounts_cap('accounts_approve') then
    raise exception 'You need Approve accounting documents to do this.';
  end if;
  if length(trim(coalesce(p_reason, ''))) = 0 then raise exception 'Give a reason for rejecting.'; end if;
  select * into v from ac_drafts where id = p_id for update;
  if not found then raise exception 'Document not found.'; end if;
  if v.status <> 'submitted' then raise exception 'Only a submitted document can be rejected.'; end if;
  update ac_drafts set status = 'rejected', reject_reason = left(trim(p_reason), 500), updated_at = now() where id = p_id;
  perform ac_log(p_id, 'rejected', jsonb_build_object('reason', left(trim(p_reason), 500)));
end $$;

create or replace function ac_retry(p_id uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v ac_drafts;
begin
  if not has_accounts_cap('accounts_approve') then
    raise exception 'You need Approve accounting documents to do this.';
  end if;
  select * into v from ac_drafts where id = p_id for update;
  if not found then raise exception 'Document not found.'; end if;
  if v.status <> 'failed' or v.fail_kind is distinct from 'auth' then
    raise exception 'Only a push that failed on the API key can be retried. Edit and resubmit this one.';
  end if;
  update ac_drafts set status = 'approved', fail_kind = null, last_error = null, next_attempt_at = now(), updated_at = now()
  where id = p_id;
  perform ac_log(p_id, 'retry');
end $$;

-- An approver settles a document the system could not settle itself (status needs_review):
--   mark_posted — AutoCount has it: record its number.
--   send_again  — AutoCount does not have it: queue it again with no lookup (the approver checked).
-- push_attempts is kept (it is the claim token ac_finish checks), so one more unknown answer comes straight back here.
create or replace function ac_resolve(p_id uuid, p_action text, p_doc_no text) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v ac_drafts;
begin
  if not has_accounts_cap('accounts_approve') then
    raise exception 'You need Approve accounting documents to do this.';
  end if;
  select * into v from ac_drafts where id = p_id for update;
  if not found then raise exception 'Document not found.'; end if;
  if v.status <> 'needs_review' then raise exception 'Only a document that needs checking can be resolved.'; end if;
  if p_action = 'mark_posted' then
    if length(trim(coalesce(p_doc_no, ''))) = 0 then raise exception 'Enter the AutoCount document number.'; end if;
    update ac_drafts set status = 'posted', autocount_doc_no = trim(p_doc_no), needs_lookup = false, fail_kind = null,
                         last_error = null, next_attempt_at = null, updated_at = now()
    where id = p_id;
  elsif p_action = 'send_again' then
    update ac_drafts set status = 'approved', needs_lookup = false, fail_kind = null, last_error = null,
                         next_attempt_at = now(), updated_at = now()
    where id = p_id;
  else
    raise exception 'Unknown action.';
  end if;
  perform ac_log(p_id, 'resolve_' || p_action, jsonb_strip_nulls(jsonb_build_object('doc_no', nullif(trim(coalesce(p_doc_no, '')), ''))));
end $$;

-- needs_lookup is cleared only by 'posted'. A refusal (validation, API key) says nothing about an EARLIER attempt
-- whose answer was never known, so the next claim must still look the document up before sending.
-- Claim one draft for pushing. needs_lookup turns true whenever the previous attempt's answer is not known
-- (status unknown, or a push that started over 15 minutes ago and never finished). needs_review is never claimed.
-- push_attempts doubles as the claim token: ac_finish only accepts the attempt number this claim returned.
create or replace function ac_claim(p_id uuid default null) returns setof ac_drafts
language sql security definer set search_path = public, pg_temp as $$
  update ac_drafts d set
    status = 'pushing', push_started_at = now(), last_attempt_at = now(), push_attempts = d.push_attempts + 1,
    needs_lookup = d.needs_lookup or d.status in ('unknown', 'pushing'), updated_at = now()
  where d.id = (
    select c.id from ac_drafts c
    where (p_id is null or c.id = p_id)
      and ((c.status in ('approved', 'unknown') and coalesce(c.next_attempt_at, now()) <= now())
           or (c.status = 'pushing' and c.push_started_at < now() - interval '15 minutes'))
    order by c.approved_at
    for update skip locked
    limit 1)
  returning d.*;
$$;

-- Outcomes: posted, failed_validation, failed_auth, rate_limited, unknown, needs_review.
-- unknown on the 6th attempt or later becomes needs_review: a lookup that never succeeds stops after about half an hour.
drop function if exists ac_finish(uuid, text, text, text, text, timestamptz);
create or replace function ac_finish(p_id uuid, p_outcome text, p_doc_no text, p_location text,
                                     p_error text, p_retry_at timestamptz, p_attempt integer) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v ac_drafts;
  v_outcome text := p_outcome;
begin
  select * into v from ac_drafts where id = p_id for update;
  if not found or v.status <> 'pushing' then
    raise exception 'ac_finish: document % is not being pushed', p_id;
  end if;
  if p_attempt is null or p_attempt <> v.push_attempts then
    raise exception 'ac_finish: attempt % of document % is no longer the current one', p_attempt, p_id;
  end if;
  if v_outcome = 'unknown' and v.push_attempts >= 6 then
    v_outcome := 'needs_review';
  end if;
  if v_outcome = 'posted' then
    if length(trim(coalesce(p_doc_no, ''))) = 0 then
      raise exception 'ac_finish: a posted document needs its AutoCount number';
    end if;
    update ac_drafts set status = 'posted', autocount_doc_no = p_doc_no, autocount_location = p_location,
                         needs_lookup = false, fail_kind = null, last_error = null, next_attempt_at = null, updated_at = now()
    where id = p_id;
  elsif v_outcome = 'failed_validation' then
    update ac_drafts set status = 'failed', fail_kind = 'validation', last_error = left(p_error, 1000),
                         next_attempt_at = null, updated_at = now() where id = p_id;
  elsif v_outcome = 'failed_auth' then
    update ac_drafts set status = 'failed', fail_kind = 'auth', last_error = left(p_error, 1000),
                         next_attempt_at = null, updated_at = now() where id = p_id;
  elsif v_outcome = 'rate_limited' then
    update ac_drafts set status = 'approved', next_attempt_at = coalesce(p_retry_at, now() + interval '1 minute'),
                         updated_at = now() where id = p_id;
  elsif v_outcome = 'unknown' then
    update ac_drafts set status = 'unknown', needs_lookup = true, last_error = left(p_error, 1000),
                         next_attempt_at = now() + interval '5 minutes', updated_at = now() where id = p_id;
  elsif v_outcome = 'needs_review' then
    update ac_drafts set status = 'needs_review', last_error = left(p_error, 1000),
                         next_attempt_at = null, updated_at = now() where id = p_id;
  else
    raise exception 'ac_finish: unknown outcome %', p_outcome;
  end if;
  perform ac_log(p_id, 'push_' || v_outcome, jsonb_strip_nulls(jsonb_build_object(
    'doc_no', p_doc_no, 'error', left(p_error, 1000), 'attempt', p_attempt,
    'reported', case when v_outcome <> p_outcome then p_outcome end)));
end $$;

revoke all on function ac_save_draft(uuid, text, jsonb, date, text, numeric, text) from public, anon;
revoke all on function ac_submit(uuid) from public, anon;
revoke all on function ac_approve(uuid) from public, anon;
revoke all on function ac_reject(uuid, text) from public, anon;
revoke all on function ac_retry(uuid) from public, anon;
revoke all on function ac_resolve(uuid, text, text) from public, anon;
grant execute on function ac_save_draft(uuid, text, jsonb, date, text, numeric, text) to authenticated;
grant execute on function ac_submit(uuid) to authenticated;
grant execute on function ac_approve(uuid) to authenticated;
grant execute on function ac_reject(uuid, text) to authenticated;
grant execute on function ac_retry(uuid) to authenticated;
grant execute on function ac_resolve(uuid, text, text) to authenticated;
revoke all on function ac_claim(uuid) from public, anon, authenticated;
revoke all on function ac_finish(uuid, text, text, text, text, timestamptz, integer) from public, anon, authenticated;
grant execute on function ac_claim(uuid) to service_role;
grant execute on function ac_finish(uuid, text, text, text, text, timestamptz, integer) to service_role;

notify pgrst, 'reload schema';
select 'accounts applied' as result;
