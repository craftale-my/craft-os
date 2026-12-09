-- ============================================================================
-- Craft OS — Accounts on AutoCount, Plan 5: change a posted document (2026-12-14). Run on craft-os-dev after
-- migration-2026-12-13-accounts-discard.sql. Idempotent: safe to re-run.
-- Plan: docs/superpowers/plans/2026-12-14-accounts-amend-statement-dashboard-tax.md (Task 1)
--
-- A1  ac_drafts.doc_type gains amend (shown to people as "Change"); ac_drafts.amended_at.
-- A2  One AutoCount number per document type does not apply to a change: its number is its target's, and one
--     document may be changed many times.
-- A3  ac_amend_waiting / ac_amend_taken: one waiting change per document, none while it is being voided or is void,
--     and no void while a change waits.
-- A4  ac_save_draft: the amend branch and both guards.
-- A5  ac_finish / ac_resolve: a posted change stamps the original draft (ac_stamp_amended). In ac_finish a stamp
--     that fails is logged (stamp_failed) and the change still finishes: AutoCount already holds it.
-- A6  ac_retry: a change is not put back in the queue while another change or a void of its document waits.
-- A7  A change of a purchase invoice gets the duplicate supplier bill check of a new one, its own original excepted.
-- ============================================================================

do $$ begin
  if to_regprocedure('ac_void_taken(uuid,text,text)') is null or to_regprocedure('ac_discard(uuid)') is null then
    raise exception 'STOP: run migration-2026-12-12-accounts-plan4.sql and migration-2026-12-13-accounts-discard.sql first';
  end if;
end $$;

-- ── A1 ──────────────────────────────────────────────────────────────────────
alter table ac_drafts drop constraint if exists ac_drafts_doc_type_check;
alter table ac_drafts add constraint ac_drafts_doc_type_check
  check (doc_type in ('receipt', 'payment', 'journal', 'purchase_invoice', 'quotation', 'invoice', 'credit_note', 'knock_off',
                      'purchase_order', 'purchase_return', 'void', 'customer', 'supplier', 'amend'));
alter table ac_drafts add column if not exists amended_at timestamptz;

-- ── A2 ──────────────────────────────────────────────────────────────────────
drop index if exists ac_drafts_doc_no_uidx;
create unique index ac_drafts_doc_no_uidx on ac_drafts (doc_type, autocount_doc_no)
  where autocount_doc_no is not null and doc_type not in ('customer', 'supplier', 'void', 'amend');

-- ── A3 ──────────────────────────────────────────────────────────────────────
-- Does another change to this document wait (anything but posted, rejected or failed)? Type exact, number without
-- case or surrounding whitespace. Takes the same advisory lock as ac_void_taken, so a change and a void of one
-- document saved at the same moment wait for each other.
create or replace function ac_amend_waiting(p_id uuid, p_type text, p_no text) returns boolean
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if coalesce(p_type, '') = '' or coalesce(p_no, '') = '' then return false; end if;
  perform pg_advisory_xact_lock(hashtextextended('ac_void|' || p_type || '|' || lower(p_no), 0));
  return exists (
    select 1 from ac_drafts o
     where o.id <> p_id and o.doc_type = 'amend' and o.status not in ('posted', 'rejected', 'failed')
       and o.payload #>> '{target,docType}' = p_type
       and lower(regexp_replace(coalesce(o.payload #>> '{target,docNo}', ''), '^\s+|\s+$', '', 'g')) = lower(p_no));
end $$;
revoke all on function ac_amend_waiting(uuid, text, text) from public, anon, authenticated;

-- May a change to this document not be entered? True when another change waits, or a void of it is not rejected and
-- not failed (it is waiting, or the document is void).
create or replace function ac_amend_taken(p_id uuid, p_type text, p_doc_no text) returns boolean
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  return ac_amend_waiting(p_id, p_type, p_doc_no) or ac_void_taken(p_id, p_type, p_doc_no);
end $$;
revoke all on function ac_amend_taken(uuid, text, text) from public, anon, authenticated;

-- A7: ac_bill_taken for a change of purchase invoice p_doc_no: the draft that posted p_doc_no (the original, whose
-- payload the change replaces) does not count. Same advisory lock as ac_bill_taken.
create or replace function ac_amend_bill_taken(p_id uuid, p_doc_no text, p_party text, p_bill text) returns boolean
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if p_party is null or coalesce(p_bill, '') = '' then return false; end if;
  perform pg_advisory_xact_lock(hashtextextended('ac_bill|' || upper(p_party) || '|' || lower(p_bill), 0));
  return exists (
    select 1 from ac_drafts o
     where o.id <> p_id and o.doc_type = 'purchase_invoice' and o.status <> 'rejected' and o.voided_at is null
       and upper(o.party_code) = upper(p_party)
       and upper(coalesce(o.autocount_doc_no, '')) <> upper(coalesce(p_doc_no, ''))
       and lower(regexp_replace(coalesce(o.payload -> 'master' ->> 'supplierInvoiceNo', ''), '^\s+|\s+$', '', 'g')) = lower(p_bill));
end $$;
revoke all on function ac_amend_bill_taken(uuid, text, text, text) from public, anon, authenticated;

-- ── A4 ──────────────────────────────────────────────────────────────────────
-- Restated whole from migration-2026-12-12-accounts-plan4.sql. Changes: the amend type and branch, the amend guards,
-- a void refused while a change of its target waits, and a purchase invoice change's bill number check (A7).
create or replace function ac_save_draft(p_id uuid, p_doc_type text, p_payload jsonb, p_doc_date date,
                                         p_party_code text, p_total numeric, p_description text) returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v ac_drafts;
  v_date    date := p_doc_date;
  v_total   numeric := coalesce(p_total, 0);
  v_desc    text := coalesce(p_description, '');
  v_party   text := nullif(trim(coalesce(p_party_code, '')), '');
  v_bill    text;
  v_problem text;
  v_tgt     text;
  v_tgt_no  text;
  v_name    text;
  v_exists  boolean;
  v_record  jsonb;
  v_amend_party text;
  v_amend_bill  text;
begin
  if not has_accounts_cap('accounts_entry') then
    raise exception 'You need Enter accounting documents to do this.';
  end if;
  -- A null or unknown document type gets the same friendly refusal as Plan 1 (not a NOT NULL / check error).
  if p_id is null or p_payload is null or jsonb_typeof(p_payload) <> 'object' or p_doc_type is null
     or p_doc_type not in ('receipt', 'payment', 'journal', 'purchase_invoice', 'quotation', 'invoice', 'credit_note', 'knock_off',
                           'purchase_order', 'purchase_return', 'void', 'customer', 'supplier', 'amend') then
    raise exception 'A draft needs an id, a date and a document.';
  end if;
  -- Every document's date is the payload's: the caller's p_doc_date is ignored (a void, a change and a party record
  -- differ below).
  begin
    v_date := nullif(trim(coalesce(p_payload -> 'master' ->> 'docDate', '')), '')::date;
  exception when others then
    v_date := null;
  end;
  if p_doc_type in ('receipt', 'payment') then
    v_desc := coalesce(p_payload -> 'master' ->> 'description', '');
    v_party := nullif(trim(coalesce(p_payload ->> 'partyCode', '')), '');
    -- Casts sit inside CASE so they run only on JSON numbers, whatever order Postgres evaluates conditions in.
    select coalesce(sum(case when jsonb_typeof(e -> 'amount') = 'number' then (e ->> 'amount')::numeric end), 0) into v_total
      from jsonb_array_elements(case when jsonb_typeof(p_payload -> 'details') = 'array'
                                     then p_payload -> 'details' else '[]'::jsonb end) e;
  elsif p_doc_type = 'knock_off' then
    v_party := nullif(trim(coalesce(p_payload -> 'master' ->> 'accNo', '')), '');
    v_desc := 'Knock-off ' || coalesce(v_party, '');
    select coalesce(sum(greatest(case when jsonb_typeof(e -> 'knockOffAmount') = 'number'
                                      then (e ->> 'knockOffAmount')::numeric end, 0)), 0) into v_total
      from jsonb_array_elements(case when jsonb_typeof(p_payload -> 'details') = 'array'
                                     then p_payload -> 'details' else '[]'::jsonb end) e;
  end if;
  if p_doc_type = 'journal' then
    v_desc := coalesce(p_payload -> 'master' ->> 'description', '');
    select coalesce(sum(case when jsonb_typeof(e -> 'dr') = 'number' then (e ->> 'dr')::numeric end), 0) into v_total
      from jsonb_array_elements(case when jsonb_typeof(p_payload -> 'details') = 'array'
                                     then p_payload -> 'details' else '[]'::jsonb end) e;
  end if;
  if p_doc_type in ('purchase_invoice', 'quotation', 'invoice', 'credit_note', 'purchase_order', 'purchase_return') then
    v_desc := coalesce(p_payload -> 'master' ->> 'description', '');
    v_party := nullif(trim(coalesce(p_payload -> 'master' ->> (case when p_doc_type in ('purchase_invoice', 'purchase_order', 'purchase_return')
                                                                     then 'creditorCode' else 'debtorCode' end), '')), '');
    -- Before tax, each line rounded to the cent as AutoCount does.
    select coalesce(sum(case when jsonb_typeof(e -> 'qty') = 'number' and jsonb_typeof(e -> 'unitPrice') = 'number'
                             then round((e ->> 'qty')::numeric * (e ->> 'unitPrice')::numeric, 2) end), 0) into v_total
      from jsonb_array_elements(case when jsonb_typeof(p_payload -> 'details') = 'array'
                                     then p_payload -> 'details' else '[]'::jsonb end) e;
  end if;
  if p_doc_type = 'purchase_invoice' then
    v_bill := regexp_replace(coalesce(p_payload -> 'master' ->> 'supplierInvoiceNo', ''), '^\s+|\s+$', '', 'g');
  end if;
  if p_doc_type = 'void' then
    -- Text only when it is a JSON string, so a number or object never passes as a type or a reason.
    v_tgt := case when jsonb_typeof(p_payload #> '{target,docType}') = 'string' then p_payload #>> '{target,docType}' end;
    v_tgt_no := regexp_replace(case when jsonb_typeof(p_payload #> '{target,docNo}') = 'string'
                                    then p_payload #>> '{target,docNo}' else '' end, '^\s+|\s+$', '', 'g');
    if v_tgt is null or v_tgt not in ('journal', 'receipt', 'payment', 'purchase_invoice', 'quotation', 'invoice', 'credit_note',
                                      'knock_off', 'purchase_order', 'purchase_return')
       or v_tgt_no = ''
       or length(regexp_replace(case when jsonb_typeof(p_payload -> 'voidReason') = 'string'
                                     then p_payload ->> 'voidReason' else '' end, '^\s+|\s+$', '', 'g')) not between 1 and 300 then
      v_problem := 'A void needs the document and a reason.';
    end if;
    begin
      v_date := nullif(trim(coalesce(p_payload ->> 'docDate', '')), '')::date;
    exception when others then
      v_date := null;
    end;
    -- The target's total, which only the caller has read (from AutoCount); shown in lists, never sent.
    v_total := coalesce(p_total, 0);
    v_desc := 'Void ' || v_tgt_no;
    v_party := null;
  elsif p_doc_type = 'amend' then
    v_tgt := case when jsonb_typeof(p_payload #> '{target,docType}') = 'string' then p_payload #>> '{target,docType}' end;
    v_tgt_no := regexp_replace(case when jsonb_typeof(p_payload #> '{target,docNo}') = 'string'
                                    then p_payload #>> '{target,docNo}' else '' end, '^\s+|\s+$', '', 'g');
    v_record := p_payload -> 'record';
    if v_tgt is null or v_tgt not in ('journal', 'receipt', 'payment', 'purchase_invoice', 'quotation', 'invoice', 'credit_note',
                                      'purchase_order', 'purchase_return')
       or v_tgt_no = ''
       or jsonb_typeof(p_payload -> 'basis') is distinct from 'string'
       or regexp_replace(p_payload ->> 'basis', '^\s+|\s+$', '', 'g') = ''
       or jsonb_typeof(v_record) is distinct from 'object' then
      v_problem := 'A change needs the document, what it started from and the new record.';
    end if;
    begin
      v_date := nullif(trim(coalesce(p_payload ->> 'docDate', '')), '')::date;
    exception when others then
      v_date := null;
    end;
    -- The new total and the party, which only the caller has worked out; shown in lists, never sent. The total is
    -- never defaulted: a change posted without one would stamp 0.00 on the original.
    if p_total is null and v_problem is null then
      v_problem := 'A change needs its new total.';
    end if;
    v_total := coalesce(p_total, 0);
    v_desc := 'Change ' || v_tgt_no;
    v_party := nullif(trim(coalesce(p_party_code, '')), '');
    -- A7: the supplier and bill number the changed purchase invoice will carry (the record's, not the caller's).
    if v_tgt = 'purchase_invoice' and jsonb_typeof(v_record) = 'object' then
      v_amend_party := nullif(regexp_replace(case when jsonb_typeof(v_record #> '{master,creditorCode}') = 'string'
                                                  then v_record #>> '{master,creditorCode}' else '' end, '^\s+|\s+$', '', 'g'), '');
      v_amend_bill := regexp_replace(case when jsonb_typeof(v_record #> '{master,supplierInvoiceNo}') = 'string'
                                          then v_record #>> '{master,supplierInvoiceNo}' else '' end, '^\s+|\s+$', '', 'g');
    end if;
  elsif p_doc_type in ('customer', 'supplier') then
    v_party := upper(regexp_replace(case when jsonb_typeof(p_payload #> '{record,accNo}') = 'string'
                                         then p_payload #>> '{record,accNo}' else '' end, '^\s+|\s+$', '', 'g'));
    v_name := regexp_replace(case when jsonb_typeof(p_payload #> '{record,companyName}') = 'string'
                                  then p_payload #>> '{record,companyName}' else '' end, '^\s+|\s+$', '', 'g');
    if coalesce(p_payload ->> 'mode', '') not in ('create', 'edit') or length(v_party) not between 1 and 12 or v_name = '' then
      v_problem := 'A customer or supplier needs a code and a name.';
    end if;
    v_party := nullif(v_party, '');
    v_date := coalesce(p_doc_date, (now() at time zone 'Asia/Kuala_Lumpur')::date);
    v_total := 0;
    v_desc := v_name;
  end if;
  -- A journal has no party: nothing from the caller is kept.
  if p_doc_type = 'journal' then v_party := null; end if;
  select * into v from ac_drafts where id = p_id for update;
  v_exists := found;
  if v_exists and v.parent_id is not null then
    raise exception 'This knock-off was created by Craft OS and cannot be edited.';
  end if;
  if v_exists then
    if v.created_by <> auth.uid() then
      raise exception 'Only the person who entered this document can edit it.';
    end if;
    if v.status not in ('draft', 'rejected', 'failed') then
      raise exception 'This document can no longer be edited.';
    end if;
    if v.doc_type is distinct from p_doc_type then
      raise exception 'A draft cannot change its document type.';
    end if;
  end if;

  if v_problem is not null then raise exception '%', v_problem; end if;
  if v_date is null then raise exception 'The document has no date.'; end if;
  if ac_bill_taken(p_id, v_party, v_bill) then
    raise exception 'Bill % from this supplier is already entered in Craft OS.', v_bill;
  end if;
  -- Nested, not AND: SQL does not promise to skip the call (and its advisory lock) for other types.
  if p_doc_type = 'void' then
    if ac_void_taken(p_id, v_tgt, v_tgt_no) then
      raise exception 'A void of % is already entered in Craft OS.', v_tgt_no;
    end if;
    if ac_amend_waiting(p_id, v_tgt, v_tgt_no) then
      raise exception 'A change to % is waiting. Approve or reject it first.', v_tgt_no;
    end if;
  elsif p_doc_type = 'amend' then
    if ac_amend_taken(p_id, v_tgt, v_tgt_no) then
      if ac_void_taken(p_id, v_tgt, v_tgt_no) then
        raise exception '% is being voided or is void.', v_tgt_no;
      end if;
      raise exception 'A change to % is already waiting in Craft OS.', v_tgt_no;
    end if;
    if v_tgt = 'purchase_invoice' then
      if ac_amend_bill_taken(p_id, v_tgt_no, v_amend_party, v_amend_bill) then
        raise exception 'Bill % from this supplier is already entered in Craft OS.', v_amend_bill;
      end if;
    end if;
  elsif p_doc_type in ('customer', 'supplier') then
    if ac_party_taken(p_id, p_doc_type, v_party) then
      raise exception 'A change to % is already waiting in Craft OS.', v_party;
    end if;
  end if;

  if not v_exists then
    insert into ac_drafts (id, push_ref, doc_type, payload, doc_date, party_code, total, description, created_by)
    values (p_id, 'CO-' || substr(replace(p_id::text, '-', ''), 1, 20), p_doc_type, p_payload, v_date,
            v_party, v_total, left(v_desc, 200), auth.uid());
    perform ac_log(p_id, 'created');
    return p_id;
  end if;
  update ac_drafts set
    payload = p_payload, doc_date = v_date, party_code = v_party,
    total = v_total, description = left(v_desc, 200),
    status = 'draft', submitted_at = null, approved_by = null, approved_at = null, reject_reason = null,
    fail_kind = null, last_error = null, next_attempt_at = null, updated_at = now()
  where id = p_id;
  perform ac_log(p_id, 'edited', jsonb_build_object('from', v.status));
  return p_id;
end $$;

revoke all on function ac_save_draft(uuid, text, jsonb, date, text, numeric, text) from public, anon;
grant execute on function ac_save_draft(uuid, text, jsonb, date, text, numeric, text) to authenticated;

-- ── A5 ──────────────────────────────────────────────────────────────────────
-- A change just posted: the posted draft that made its target (same type, same AutoCount number, without case) now
-- holds what AutoCount holds. A discarded row is never posted, so the discard guard is never reached.
create or replace function ac_stamp_amended(p_amend uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v      ac_drafts;
  v_rec  jsonb;
  v_date date;
  v_orig uuid;
begin
  select * into v from ac_drafts where id = p_amend;
  if not found or v.doc_type <> 'amend' or jsonb_typeof(v.payload -> 'record') is distinct from 'object' then return; end if;
  v_rec := v.payload -> 'record';
  begin
    v_date := nullif(trim(coalesce(v_rec -> 'master' ->> 'docDate', '')), '')::date;
  exception when others then
    v_date := null;
  end;
  for v_orig in
    update ac_drafts o set amended_at = now(), payload = v_rec, total = coalesce(v.total, o.total),
                           doc_date = coalesce(v_date, o.doc_date),
                           description = case when jsonb_typeof(v_rec #> '{master,description}') = 'string'
                                              then left(v_rec #>> '{master,description}', 200) else o.description end,
                           updated_at = now()
     where o.id <> p_amend and o.doc_type = v.payload #>> '{target,docType}' and o.status = 'posted' and o.discarded_at is null
       and upper(o.autocount_doc_no) = upper(regexp_replace(coalesce(v.payload #>> '{target,docNo}', ''), '^\s+|\s+$', '', 'g'))
    returning o.id
  loop
    perform ac_log(v_orig, 'amended', jsonb_build_object('amend', p_amend));
  end loop;
end $$;
revoke all on function ac_stamp_amended(uuid) from public, anon, authenticated;

-- ac_finish and ac_resolve restated whole from migration-2026-12-12-accounts-plan4.sql. Changes: a change skips the
-- "number already used" check (its number is its target's), and a posted change stamps the original. In ac_finish a
-- stamp that fails is logged as stamp_failed (as a knock-off that cannot be spawned is) and the change still posts:
-- AutoCount already holds it, and an error here would leave the draft pushing.
create or replace function ac_finish(p_id uuid, p_outcome text, p_doc_no text, p_location text,
                                     p_error text, p_retry_at timestamptz, p_attempt integer) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v ac_drafts;
  v_outcome text := p_outcome;
  v_error   text := p_error;
  v_child   uuid;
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
    if v.doc_type not in ('customer', 'supplier', 'void', 'amend')
       and exists (select 1 from ac_drafts o where o.doc_type = v.doc_type and o.autocount_doc_no = p_doc_no and o.id <> p_id) then
      v_outcome := 'needs_review';
      v_error := 'AutoCount reported number ' || p_doc_no || ', which another Craft OS document already holds. '
                 || 'Find this document in AutoCount and enter its number, or send it again.';
    end if;
  end if;
  if v_outcome = 'posted' then
    update ac_drafts set status = 'posted', autocount_doc_no = p_doc_no, autocount_location = p_location,
                         needs_lookup = false, fail_kind = null, last_error = null, next_attempt_at = null, updated_at = now()
    where id = p_id;
    if v.doc_type = 'void' then
      perform ac_stamp_voided(p_id);
    elsif v.doc_type = 'amend' then
      begin
        perform ac_stamp_amended(p_id);
      exception when others then
        perform ac_log(p_id, 'stamp_failed', jsonb_build_object('doc_no', p_doc_no, 'error', left(sqlerrm, 500)));
      end;
    end if;
    begin
      v_child := ac_spawn_knock_off(p_id, p_doc_no, 'approved');
      if v_child is null and v.doc_type in ('receipt', 'payment')
         and coalesce(case when jsonb_typeof(v.payload -> 'settle') = 'array' then jsonb_array_length(v.payload -> 'settle') end, 0) > 0
         and not exists (select 1 from ac_drafts c where c.parent_id = p_id) then
        perform ac_log(p_id, 'settle_dropped', jsonb_build_object('doc_no', p_doc_no));
      end if;
    exception when others then
      perform ac_log(p_id, 'spawn_failed', jsonb_build_object('doc_no', p_doc_no, 'error', left(sqlerrm, 500)));
    end;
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
    update ac_drafts set status = 'needs_review', last_error = left(v_error, 1000),
                         next_attempt_at = null, updated_at = now() where id = p_id;
  else
    raise exception 'ac_finish: unknown outcome %', p_outcome;
  end if;
  perform ac_log(p_id, 'push_' || v_outcome, jsonb_strip_nulls(jsonb_build_object(
    'doc_no', p_doc_no, 'error', left(v_error, 1000), 'attempt', p_attempt,
    'reported', case when v_outcome <> p_outcome then p_outcome end)));
end $$;

create or replace function ac_resolve(p_id uuid, p_action text, p_doc_no text) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v ac_drafts;
  v_child uuid;
begin
  if not has_accounts_cap('accounts_approve') then
    raise exception 'You need Approve accounting documents to do this.';
  end if;
  select * into v from ac_drafts where id = p_id for update;
  if not found then raise exception 'Document not found.'; end if;
  if v.status <> 'needs_review' then raise exception 'Only a document that needs checking can be resolved.'; end if;
  if p_action = 'mark_posted' then
    if length(trim(coalesce(p_doc_no, ''))) = 0 then raise exception 'Enter the AutoCount document number.'; end if;
    if v.doc_type not in ('customer', 'supplier', 'void', 'amend')
       and exists (select 1 from ac_drafts o where o.doc_type = v.doc_type and o.autocount_doc_no = trim(p_doc_no) and o.id <> p_id) then
      raise exception 'Another Craft OS document already has AutoCount number %.', trim(p_doc_no);
    end if;
    update ac_drafts set status = 'posted', autocount_doc_no = trim(p_doc_no), needs_lookup = false, fail_kind = null,
                         last_error = null, next_attempt_at = null, updated_at = now()
    where id = p_id;
    if v.doc_type = 'void' then
      perform ac_stamp_voided(p_id);
    elsif v.doc_type = 'amend' then
      perform ac_stamp_amended(p_id);
    end if;
    -- A person typed this number, so its knock-off waits for an approver (submitted) instead of going out by itself.
    begin
      v_child := ac_spawn_knock_off(p_id, trim(p_doc_no), 'submitted');
      if v_child is null and v.doc_type in ('receipt', 'payment')
         and coalesce(case when jsonb_typeof(v.payload -> 'settle') = 'array' then jsonb_array_length(v.payload -> 'settle') end, 0) > 0
         and not exists (select 1 from ac_drafts c where c.parent_id = p_id) then
        perform ac_log(p_id, 'settle_dropped', jsonb_build_object('doc_no', trim(p_doc_no)));
      end if;
    exception when others then
      perform ac_log(p_id, 'spawn_failed', jsonb_build_object('doc_no', trim(p_doc_no), 'error', left(sqlerrm, 500)));
    end;
  elsif p_action = 'send_again' then
    update ac_drafts set status = 'approved', needs_lookup = false, fail_kind = null, last_error = null,
                         next_attempt_at = now(), updated_at = now()
    where id = p_id;
  else
    raise exception 'Unknown action.';
  end if;
  perform ac_log(p_id, 'resolve_' || p_action, jsonb_strip_nulls(jsonb_build_object('doc_no', nullif(trim(coalesce(p_doc_no, '')), ''))));
end $$;

-- ── A6 ──────────────────────────────────────────────────────────────────────
-- ac_retry restated whole from migration-2026-12-09-accounts.sql. Change: a change (amend) goes back to approved only
-- while no other change and no void of its document waits; while it was failed, neither guard counted it.
create or replace function ac_retry(p_id uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v ac_drafts;
  v_tgt    text;
  v_tgt_no text;
begin
  if not has_accounts_cap('accounts_approve') then
    raise exception 'You need Approve accounting documents to do this.';
  end if;
  select * into v from ac_drafts where id = p_id for update;
  if not found then raise exception 'Document not found.'; end if;
  if v.status <> 'failed' or v.fail_kind is distinct from 'auth' then
    raise exception 'Only a push that failed on the API key can be retried. Edit and resubmit this one.';
  end if;
  if v.doc_type = 'amend' then
    v_tgt := case when jsonb_typeof(v.payload #> '{target,docType}') = 'string' then v.payload #>> '{target,docType}' end;
    v_tgt_no := regexp_replace(case when jsonb_typeof(v.payload #> '{target,docNo}') = 'string'
                                    then v.payload #>> '{target,docNo}' else '' end, '^\s+|\s+$', '', 'g');
    if ac_amend_taken(p_id, v_tgt, v_tgt_no) then
      if ac_void_taken(p_id, v_tgt, v_tgt_no) then
        raise exception '% is being voided or is void.', v_tgt_no;
      end if;
      raise exception 'A change to % is already waiting in Craft OS.', v_tgt_no;
    end if;
  end if;
  update ac_drafts set status = 'approved', fail_kind = null, last_error = null, next_attempt_at = now(), updated_at = now()
  where id = p_id;
  perform ac_log(p_id, 'retry');
end $$;
revoke all on function ac_retry(uuid) from public, anon;
grant execute on function ac_retry(uuid) to authenticated;

revoke all on function ac_resolve(uuid, text, text) from public, anon;
grant execute on function ac_resolve(uuid, text, text) to authenticated;
revoke all on function ac_finish(uuid, text, text, text, text, timestamptz, integer) from public, anon, authenticated;
grant execute on function ac_finish(uuid, text, text, text, text, timestamptz, integer) to service_role;

notify pgrst, 'reload schema';
select 'accounts plan 5 applied' as result;
