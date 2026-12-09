-- ============================================================================
-- Remove a PH credit (2026-12-09)
--
-- A manager can take back a PH Replacement credit that should not have been
-- granted. The row is kept with status 'removed' (who, when, why), never
-- deleted: a deleted automatic credit would be granted again by the nightly
-- grant_ph_credits() run, because nothing would be left to mark it as handled.
-- Idempotent: safe to run more than once.
-- ============================================================================

alter table ph_replacements add column if not exists removed_by uuid references staff(id) on delete set null;
alter table ph_replacements add column if not exists removed_at timestamptz;
alter table ph_replacements add column if not exists removed_reason text;

alter table ph_replacements drop constraint if exists ph_replacements_status_check;
alter table ph_replacements add constraint ph_replacements_status_check
  check (status in ('available','used','expired','removed'));

create or replace function remove_ph_credit(p_id uuid, p_reason text)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_status text;
begin
  if auth.uid() is null or not is_manager_tier() then
    raise exception 'Only a manager can remove a PH credit.' using errcode = '42501';
  end if;
  if length(btrim(coalesce(p_reason, ''))) = 0 then
    raise exception 'Give a reason for removing this PH credit.' using errcode = '23514';
  end if;

  select status into v_status from ph_replacements where id = p_id for update;
  if v_status is null then
    raise exception 'PH credit not found.' using errcode = 'P0002';
  end if;
  if v_status = 'used' then
    raise exception 'This PH credit is already used. Clear the day that uses it first.' using errcode = '22023';
  end if;
  if v_status <> 'available' then
    raise exception 'This PH credit is no longer available.' using errcode = '22023';
  end if;

  update ph_replacements
     set status = 'removed', removed_by = auth.uid(), removed_at = now(), removed_reason = btrim(p_reason)
   where id = p_id;
end;
$$;

revoke all on function remove_ph_credit(uuid, text) from public, anon;
grant execute on function remove_ph_credit(uuid, text) to authenticated;
