-- ============================================================================
-- Craft OS — Accounts on AutoCount, Plan 2: Cash Book and Knock Off (2026-12-10). Run on craft-os-dev after
-- migration-2026-12-09-accounts.sql. Idempotent: safe to re-run.
-- Plan: docs/superpowers/plans/2026-12-10-accounts-cashbook-knockoff.md
--
-- C1  ac_drafts.parent_id: the receipt or payment a knock-off draft settles.
-- C2  ac_save_draft: a receipt's, payment's and knock-off's date, total, description and party are read from the
--     payload, never from the caller's arguments (as Plan 1 did for journals).
-- C3  ac_spawn_knock_off: when a receipt or payment that lists what it settles (payload.settle) is posted, its
--     knock-off draft is created, already approved: the approver saw the settlement lines on the receipt.
--     Called by ac_finish ('posted') and ac_resolve ('mark_posted'). At most one per parent.
-- ============================================================================

do $$ begin
  if to_regprocedure('ac_finish(uuid,text,text,text,text,timestamptz,integer)') is null or to_regclass('public.ac_drafts') is null then
    raise exception 'STOP: run migration-2026-12-09-accounts.sql first (ac_finish with a claim token is missing)';
  end if;
end $$;

-- ── C1 ──────────────────────────────────────────────────────────────────────
alter table ac_drafts add column if not exists parent_id uuid references ac_drafts (id);
create unique index if not exists ac_drafts_parent_uidx on ac_drafts (parent_id) where parent_id is not null;

-- ── C3 (defined before the functions that call it) ─────────────────────────
-- Signs follow AutoCount (checked on the test book 2026-12-09): invoices are debits (+) and the receipt a credit (-);
-- supplier bills are credits (-) and the payment a debit (+). Debits must equal credits.
create or replace function ac_spawn_knock_off(p_parent uuid, p_doc_no text) returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v        ac_drafts;
  v_id     uuid := gen_random_uuid();
  v_sign   integer;
  v_own    text;
  v_sum    numeric;
  v_lines  jsonb;
begin
  select * into v from ac_drafts where id = p_parent;
  if not found or v.doc_type not in ('receipt', 'payment') or v.party_code is null
     or jsonb_typeof(v.payload -> 'settle') is distinct from 'array' or jsonb_array_length(v.payload -> 'settle') = 0
     or length(trim(coalesce(p_doc_no, ''))) = 0
     or exists (select 1 from ac_drafts c where c.parent_id = p_parent) then
    return null;
  end if;
  v_sign := case v.doc_type when 'receipt' then 1 else -1 end;
  v_own  := case v.doc_type when 'receipt' then 'OR' else 'PV' end;
  select coalesce(sum((e ->> 'amount')::numeric), 0),
         coalesce(jsonb_agg(jsonb_build_object('docNo', e ->> 'docNo', 'docType', e ->> 'docType',
                                               'knockOffAmount', v_sign * (e ->> 'amount')::numeric)), '[]'::jsonb)
    into v_sum, v_lines
    from jsonb_array_elements(v.payload -> 'settle') e;
  v_lines := v_lines || jsonb_build_array(jsonb_build_object('docNo', trim(p_doc_no), 'docType', v_own, 'knockOffAmount', -v_sign * v_sum));
  insert into ac_drafts (id, push_ref, doc_type, status, payload, doc_date, party_code, total, description,
                         created_by, submitted_at, approved_by, approved_at, next_attempt_at, parent_id)
  values (v_id, 'CO-' || substr(replace(v_id::text, '-', ''), 1, 20), 'knock_off', 'approved',
          jsonb_build_object('master', jsonb_build_object('accNo', v.party_code, 'docDate', to_char(v.doc_date, 'YYYY-MM-DD')),
                             'details', v_lines),
          v.doc_date, v.party_code, v_sum, left('Knock-off ' || v.party_code || ' (settles ' || trim(p_doc_no) || ')', 200),
          v.created_by, now(), v.approved_by, coalesce(v.approved_at, now()), now(), p_parent);
  insert into ac_events (draft_id, actor, action, detail)
  values (v_id, auth.uid(), 'created_from_parent', jsonb_build_object('parent', p_parent, 'doc_no', trim(p_doc_no)));
  return v_id;
end $$;
revoke all on function ac_spawn_knock_off(uuid, text) from public, anon, authenticated;

-- ── C2 ──────────────────────────────────────────────────────────────────────
-- Whole function restated from migration-2026-12-09-accounts.sql with the cash book and knock-off branches added.
create or replace function ac_save_draft(p_id uuid, p_doc_type text, p_payload jsonb, p_doc_date date,
                                         p_party_code text, p_total numeric, p_description text) returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v ac_drafts;
  v_date  date := p_doc_date;
  v_total numeric := coalesce(p_total, 0);
  v_desc  text := coalesce(p_description, '');
  v_party text := nullif(trim(coalesce(p_party_code, '')), '');
begin
  if not has_accounts_cap('accounts_entry') then
    raise exception 'You need Enter accounting documents to do this.';
  end if;
  if p_id is null or p_payload is null or jsonb_typeof(p_payload) <> 'object'
     or (p_doc_type not in ('journal', 'receipt', 'payment', 'knock_off') and p_doc_date is null) then
    raise exception 'A draft needs an id, a date and a document.';
  end if;
  if p_doc_type in ('journal', 'receipt', 'payment', 'knock_off') then
    begin
      v_date := nullif(trim(coalesce(p_payload -> 'master' ->> 'docDate', '')), '')::date;
    exception when others then
      v_date := null;
    end;
  end if;
  if p_doc_type in ('receipt', 'payment') then
    v_desc := coalesce(p_payload -> 'master' ->> 'description', '');
    v_party := nullif(trim(coalesce(p_payload ->> 'partyCode', '')), '');
    select coalesce(sum((e ->> 'amount')::numeric), 0) into v_total
      from jsonb_array_elements(case when jsonb_typeof(p_payload -> 'details') = 'array'
                                     then p_payload -> 'details' else '[]'::jsonb end) e
     where jsonb_typeof(e -> 'amount') = 'number';
  elsif p_doc_type = 'knock_off' then
    v_party := nullif(trim(coalesce(p_payload -> 'master' ->> 'accNo', '')), '');
    v_desc := 'Knock-off ' || coalesce(v_party, '');
    select coalesce(sum((e ->> 'knockOffAmount')::numeric), 0) into v_total
      from jsonb_array_elements(case when jsonb_typeof(p_payload -> 'details') = 'array'
                                     then p_payload -> 'details' else '[]'::jsonb end) e
     where jsonb_typeof(e -> 'knockOffAmount') = 'number' and (e ->> 'knockOffAmount')::numeric > 0;
  end if;
  if p_doc_type = 'journal' then
    v_desc := coalesce(p_payload -> 'master' ->> 'description', '');
    select coalesce(sum((e ->> 'dr')::numeric), 0) into v_total
      from jsonb_array_elements(case when jsonb_typeof(p_payload -> 'details') = 'array'
                                     then p_payload -> 'details' else '[]'::jsonb end) e
     where jsonb_typeof(e -> 'dr') = 'number';
  end if;
  select * into v from ac_drafts where id = p_id for update;
  if not found then
    if v_date is null then raise exception 'The document has no date.'; end if;
    insert into ac_drafts (id, push_ref, doc_type, payload, doc_date, party_code, total, description, created_by)
    values (p_id, 'CO-' || substr(replace(p_id::text, '-', ''), 1, 20), p_doc_type, p_payload, v_date,
            v_party, v_total, left(v_desc, 200), auth.uid());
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

  if v_date is null then raise exception 'The document has no date.'; end if;
  update ac_drafts set
    payload = p_payload, doc_date = v_date, party_code = v_party,
    total = v_total, description = left(v_desc, 200),
    status = 'draft', submitted_at = null, approved_by = null, approved_at = null, reject_reason = null,
    fail_kind = null, last_error = null, next_attempt_at = null, updated_at = now()
  where id = p_id;
  perform ac_log(p_id, 'edited', jsonb_build_object('from', v.status));
  return p_id;
end $$;

-- ac_finish and ac_resolve restated with one added line each: perform ac_spawn_knock_off(...) once the document is posted.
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
    perform ac_spawn_knock_off(p_id, p_doc_no);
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
    perform ac_spawn_knock_off(p_id, trim(p_doc_no));
  elsif p_action = 'send_again' then
    update ac_drafts set status = 'approved', needs_lookup = false, fail_kind = null, last_error = null,
                         next_attempt_at = now(), updated_at = now()
    where id = p_id;
  else
    raise exception 'Unknown action.';
  end if;
  perform ac_log(p_id, 'resolve_' || p_action, jsonb_strip_nulls(jsonb_build_object('doc_no', nullif(trim(coalesce(p_doc_no, '')), ''))));
end $$;

revoke all on function ac_save_draft(uuid, text, jsonb, date, text, numeric, text) from public, anon;
revoke all on function ac_resolve(uuid, text, text) from public, anon;
grant execute on function ac_save_draft(uuid, text, jsonb, date, text, numeric, text) to authenticated;
grant execute on function ac_resolve(uuid, text, text) to authenticated;
revoke all on function ac_finish(uuid, text, text, text, text, timestamptz, integer) from public, anon, authenticated;
grant execute on function ac_finish(uuid, text, text, text, text, timestamptz, integer) to service_role;

notify pgrst, 'reload schema';
select 'accounts cashbook applied' as result;
