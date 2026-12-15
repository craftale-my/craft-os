-- Accounts: a quotation needs no approval.
-- Run after migration-2026-12-14-accounts-plan5.sql. Safe to run again.
--
-- A quotation changes no ledger figure: it is an offer to a customer, and waiting for a second person only delays
-- sending it. So a quotation, a change to a quotation and the void of a quotation go straight from the person who
-- entered them to the push queue. Every other document still needs someone else's approval.
--
-- Such a document is 'approved' with approved_by null: nobody approved it, and its 'submitted' event says so.
-- Documents already waiting (status 'submitted') are left as they are: an approver approves or rejects them.

do $$ begin
  if to_regclass('public.ac_drafts') is null then raise exception 'STOP: run the accounts migrations first'; end if;
end $$;

-- Whether a document of this type, with this payload, skips approval. The Edge Function holds the same rule
-- (functions/autocount/access.ts skipsApproval): keep the two in step.
create or replace function ac_skips_approval(p_doc_type text, p_payload jsonb) returns boolean
language sql immutable set search_path = public, pg_temp as $$
  select coalesce(
    p_doc_type = 'quotation'
    or (p_doc_type in ('void', 'amend')
        and jsonb_typeof(p_payload #> '{target,docType}') = 'string'
        and p_payload #>> '{target,docType}' = 'quotation'),
    false);
$$;
revoke all on function ac_skips_approval(text, jsonb) from public, anon;
grant execute on function ac_skips_approval(text, jsonb) to authenticated, service_role;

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
  if ac_skips_approval(v.doc_type, v.payload) then
    update ac_drafts set status = 'approved', submitted_at = now(), approved_by = null, approved_at = now(),
                         next_attempt_at = now(), updated_at = now() where id = p_id;
    perform ac_log(p_id, 'submitted', jsonb_build_object('approval', 'not needed'));
  else
    update ac_drafts set status = 'submitted', submitted_at = now(), updated_at = now() where id = p_id;
    perform ac_log(p_id, 'submitted');
  end if;
end $$;

revoke all on function ac_submit(uuid) from public, anon;
grant execute on function ac_submit(uuid) to authenticated;
