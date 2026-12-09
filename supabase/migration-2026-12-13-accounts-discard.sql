-- Accounts: discard a draft that AutoCount never took.
-- Run after migration-2026-12-12-accounts-plan4.sql. Safe to run again.
--
-- A draft that is still a draft, was rejected, or was refused by AutoCount (failed) could only sit in the lists
-- for ever. ac_discard hides it: the row stays for the record (with its events) but nobody sees it and nothing
-- can change it again. A discarded row holds status 'rejected', which every "already entered" guard ignores.
-- Never for submitted, approved, pushing, unknown, needs_review or posted: those are in someone's hands or may
-- exist in AutoCount.

do $$ begin
  if to_regclass('public.ac_drafts') is null then raise exception 'STOP: run the accounts migrations first'; end if;
end $$;

alter table ac_drafts add column if not exists discarded_at timestamptz;
alter table ac_drafts add column if not exists discarded_by uuid;

drop policy if exists ac_drafts_select on ac_drafts;
create policy ac_drafts_select on ac_drafts for select to authenticated
  using (discarded_at is null and (has_accounts_cap('accounts_entry') or has_accounts_cap('accounts_approve')));

create or replace function ac_drafts_discarded_guard() returns trigger
language plpgsql set search_path = public, pg_temp as $$
begin
  if old.discarded_at is not null then raise exception 'This document was discarded.'; end if;
  return new;
end $$;
drop trigger if exists ac_drafts_discarded_guard on ac_drafts;
create trigger ac_drafts_discarded_guard before update on ac_drafts
  for each row execute function ac_drafts_discarded_guard();

create or replace function ac_discard(p_id uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v ac_drafts;
  v_was text;
begin
  if not (has_accounts_cap('accounts_entry') or has_accounts_cap('accounts_approve')) then
    raise exception 'You need an accounts permission to do this.';
  end if;
  select * into v from ac_drafts where id = p_id for update;
  if not found or v.discarded_at is not null then raise exception 'Document not found.'; end if;
  if v.status not in ('draft', 'rejected', 'failed') then
    raise exception 'Only a draft, a rejected document or one AutoCount refused can be discarded.';
  end if;
  if v.created_by is distinct from auth.uid() and not (v.status = 'failed' and has_accounts_cap('accounts_approve')) then
    raise exception 'Only the person who entered this can discard it.';
  end if;
  v_was := v.status;
  update ac_drafts set status = 'rejected', discarded_at = now(), discarded_by = auth.uid(), updated_at = now() where id = p_id;
  perform ac_log(p_id, 'discarded', jsonb_build_object('was', v_was));
end $$;
revoke all on function ac_discard(uuid) from public, anon;
grant execute on function ac_discard(uuid) to authenticated;

select 'accounts discard applied' as result;
