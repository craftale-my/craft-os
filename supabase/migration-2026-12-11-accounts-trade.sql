-- ============================================================================
-- Craft OS — Accounts on AutoCount, Plan 3: Purchase Invoice and Sales (2026-12-11). Run on craft-os-dev after
-- migration-2026-12-10-accounts-cashbook.sql. Idempotent: safe to re-run.
-- Plan: docs/superpowers/plans/2026-12-11-accounts-purchase-sales.md
--
-- T1  ac_save_draft: a purchase invoice's, quotation's, invoice's and credit note's date, total, description and
--     party are read from the payload. From now on the caller's p_doc_date / p_party_code / p_total /
--     p_description are ignored for every document type.
-- T2  One supplier bill number once: a second purchase-invoice draft for the same supplier with the same
--     supplierInvoiceNo is refused while the first is not rejected.
-- T3  ac_attachments: files (photo or PDF of the bill) that belong to a draft. The author adds and removes them
--     while the draft can still be edited; anyone with an Accounts capability can read them.
-- T4  Storage bucket ac-attachments (private, 10 MB, images and PDF) with the same rules on storage.objects.
-- ============================================================================

do $$ begin
  if not exists (select 1 from information_schema.columns
                  where table_schema = 'public' and table_name = 'ac_drafts' and column_name = 'parent_id') then
    raise exception 'STOP: run migration-2026-12-10-accounts-cashbook.sql first (ac_drafts.parent_id is missing)';
  end if;
end $$;

-- ── T1 + T2 ─────────────────────────────────────────────────────────────────
-- Restated whole from migration-2026-12-10-accounts-cashbook.sql. Changes: the date is read from the payload for
-- every type, a journal keeps no party, the branch for the four purchase and sales types, and the duplicate-bill
-- guard (after the checks on who may edit, so those refusals come first).
-- T2: does another purchase-invoice draft, not rejected, hold this supplier's bill number? Supplier and number are
-- compared without case or surrounding whitespace. The advisory lock makes two saves of the same bill at the same
-- moment wait for each other, so both cannot pass.
create or replace function ac_bill_taken(p_id uuid, p_party text, p_bill text) returns boolean
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if p_party is null or coalesce(p_bill, '') = '' then return false; end if;
  perform pg_advisory_xact_lock(hashtextextended('ac_bill|' || upper(p_party) || '|' || lower(p_bill), 0));
  return exists (
    select 1 from ac_drafts o
     where o.id <> p_id and o.doc_type = 'purchase_invoice' and o.status <> 'rejected' and upper(o.party_code) = upper(p_party)
       and lower(regexp_replace(coalesce(o.payload -> 'master' ->> 'supplierInvoiceNo', ''), '^\s+|\s+$', '', 'g')) = lower(p_bill));
end $$;
revoke all on function ac_bill_taken(uuid, text, text) from public, anon, authenticated;

create or replace function ac_save_draft(p_id uuid, p_doc_type text, p_payload jsonb, p_doc_date date,
                                         p_party_code text, p_total numeric, p_description text) returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v ac_drafts;
  v_date  date := p_doc_date;
  v_total numeric := coalesce(p_total, 0);
  v_desc  text := coalesce(p_description, '');
  v_party text := nullif(trim(coalesce(p_party_code, '')), '');
  v_bill  text;
begin
  if not has_accounts_cap('accounts_entry') then
    raise exception 'You need Enter accounting documents to do this.';
  end if;
  -- A null or unknown document type gets the same friendly refusal as Plan 1 (not a NOT NULL / check error).
  if p_id is null or p_payload is null or jsonb_typeof(p_payload) <> 'object' or p_doc_type is null
     or p_doc_type not in ('receipt', 'payment', 'journal', 'purchase_invoice', 'quotation', 'invoice', 'credit_note', 'knock_off') then
    raise exception 'A draft needs an id, a date and a document.';
  end if;
  -- Every type's date is the payload's: the caller's p_doc_date is ignored.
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
  if p_doc_type in ('purchase_invoice', 'quotation', 'invoice', 'credit_note') then
    v_desc := coalesce(p_payload -> 'master' ->> 'description', '');
    v_party := nullif(trim(coalesce(p_payload -> 'master' ->> (case when p_doc_type = 'purchase_invoice'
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
  -- A journal has no party: nothing from the caller is kept.
  if p_doc_type = 'journal' then v_party := null; end if;
  select * into v from ac_drafts where id = p_id for update;
  if found and v.parent_id is not null then
    raise exception 'This knock-off was created by Craft OS and cannot be edited.';
  end if;
  if not found then
    if v_date is null then raise exception 'The document has no date.'; end if;
    if ac_bill_taken(p_id, v_party, v_bill) then
      raise exception 'Bill % from this supplier is already entered in Craft OS.', v_bill;
    end if;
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
  if ac_bill_taken(p_id, v_party, v_bill) then
    raise exception 'Bill % from this supplier is already entered in Craft OS.', v_bill;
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

-- ── T3 ──────────────────────────────────────────────────────────────────────
create table if not exists ac_attachments (
  id          uuid primary key default gen_random_uuid(),
  draft_id    uuid not null references ac_drafts (id) on delete cascade,
  path        text not null unique,
  file_name   text not null check (length(trim(file_name)) > 0),
  mime_type   text not null,
  size_bytes  integer not null check (size_bytes > 0),
  uploaded_by uuid not null default auth.uid(),
  created_at  timestamptz not null default now(),
  constraint ac_attachments_path_in_draft check (path like draft_id::text || '/%')
);
create index if not exists ac_attachments_draft_idx on ac_attachments (draft_id, created_at);

-- The caller entered this draft and it can still be edited: the only time its files may change.
create or replace function ac_can_attach(p_draft uuid) returns boolean
language sql security definer stable set search_path = public, pg_temp as $$
  select has_accounts_cap('accounts_entry') and exists (
    select 1 from ac_drafts d
     where d.id = p_draft and d.created_by = auth.uid() and d.status in ('draft', 'rejected', 'failed'))
$$;
-- The same for a Storage object name "<draft id>/<file>". A first folder that is not a uuid is refused, not an error.
create or replace function ac_can_attach_object(p_name text) returns boolean
language sql security definer stable set search_path = public, pg_temp as $$
  select case when p_name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[^/]+$'
              then ac_can_attach(split_part(p_name, '/', 1)::uuid) else false end
$$;
revoke all on function ac_can_attach(uuid) from public, anon;
revoke all on function ac_can_attach_object(text) from public, anon;
grant execute on function ac_can_attach(uuid) to authenticated;
grant execute on function ac_can_attach_object(text) to authenticated;

alter table ac_attachments enable row level security;
revoke all on table ac_attachments from anon;
revoke all on table ac_attachments from authenticated;
grant select, insert, delete on table ac_attachments to authenticated;
drop policy if exists ac_attachments_select on ac_attachments;
create policy ac_attachments_select on ac_attachments for select to authenticated
  using (has_accounts_cap('accounts_entry') or has_accounts_cap('accounts_approve'));
drop policy if exists ac_attachments_insert on ac_attachments;
create policy ac_attachments_insert on ac_attachments for insert to authenticated
  with check (ac_can_attach(draft_id) and uploaded_by = auth.uid());
drop policy if exists ac_attachments_delete on ac_attachments;
create policy ac_attachments_delete on ac_attachments for delete to authenticated
  using (ac_can_attach(draft_id));

-- ── T4 ──────────────────────────────────────────────────────────────────────
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('ac-attachments', 'ac-attachments', false, 10485760,
        array['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'application/pdf'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit,
                               allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists ac_attachments_objects_select on storage.objects;
create policy ac_attachments_objects_select on storage.objects for select to authenticated
  using (bucket_id = 'ac-attachments' and (has_accounts_cap('accounts_entry') or has_accounts_cap('accounts_approve')));
drop policy if exists ac_attachments_objects_insert on storage.objects;
create policy ac_attachments_objects_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'ac-attachments' and ac_can_attach_object(name));
drop policy if exists ac_attachments_objects_delete on storage.objects;
create policy ac_attachments_objects_delete on storage.objects for delete to authenticated
  using (bucket_id = 'ac-attachments' and ac_can_attach_object(name));

notify pgrst, 'reload schema';
select 'accounts trade applied' as result;
