-- ============================================================================
-- Public Holiday Replacement on the schedule uses a PH credit (2026-12-01)
--
-- A schedule day marked public_holiday used to be a bare label: it checked no
-- credit, used none, and did not say which holiday it replaced. Now:
--
--   * scheduled_shifts.ph_replacement_id names the ph_replacements credit the
--     day uses. A new or changed public_holiday day must name one: the staff
--     member's own credit, still available (or already used by this same
--     row), and not expired on that date.
--   * Saving the day marks the credit used (used_in_scheduled_shift_id,
--     used_on). Changing the day to something else, or deleting it, gives the
--     credit back (available again, or expired if its date has passed).
--   * Rows made before this change keep a null ph_replacement_id until someone
--     links them; the trigger leaves untouched rows alone.
--
-- Idempotent: safe to run more than once.
-- ============================================================================

alter table scheduled_shifts
  add column if not exists ph_replacement_id uuid references ph_replacements(id) on delete set null;

alter table ph_replacements
  add column if not exists used_in_scheduled_shift_id uuid references scheduled_shifts(id) on delete set null;
alter table ph_replacements
  add column if not exists used_on date;

create unique index if not exists scheduled_shifts_one_day_per_ph_credit
  on scheduled_shifts (ph_replacement_id) where ph_replacement_id is not null;

-- 1. Check the credit before the row is saved.
create or replace function scheduled_shifts_ph_credit_check()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_credit ph_replacements%rowtype;
begin
  if new.leave_type is distinct from 'public_holiday' then
    new.ph_replacement_id := null;
    return new;
  end if;

  -- Old row left as it was (legacy days without a credit stay editable for
  -- other columns).
  if tg_op = 'UPDATE'
     and old.leave_type = 'public_holiday'
     and new.ph_replacement_id is not distinct from old.ph_replacement_id
     and new.date = old.date and new.staff_id = old.staff_id then
    return new;
  end if;

  if new.ph_replacement_id is null then
    raise exception 'Pick which PH credit this Public Holiday Replacement uses.'
      using errcode = '23514';
  end if;

  select * into v_credit from ph_replacements where id = new.ph_replacement_id for update;
  if v_credit.id is null or v_credit.staff_id <> new.staff_id then
    raise exception 'That PH credit does not belong to this staff member.' using errcode = '23514';
  end if;
  -- "Used by this same day" also covers the app's upsert, whose INSERT pass
  -- carries a fresh id before it turns into an UPDATE of the existing row.
  if not (v_credit.status = 'available'
          or (v_credit.status = 'used' and exists (
                select 1 from scheduled_shifts x
                where x.id = v_credit.used_in_scheduled_shift_id
                  and x.staff_id = new.staff_id and x.date = new.date))) then
    raise exception 'That PH credit is already used.' using errcode = '23514';
  end if;
  if new.date > v_credit.expires_at then
    raise exception 'That PH credit expires on % — it cannot be used on %.', v_credit.expires_at, new.date
      using errcode = '23514';
  end if;
  return new;
end;
$$;

drop trigger if exists scheduled_shifts_ph_credit_check_trg on scheduled_shifts;
create trigger scheduled_shifts_ph_credit_check_trg
  before insert or update on scheduled_shifts
  for each row execute function scheduled_shifts_ph_credit_check();

-- 2. Use / give back credits after the row changes.
create or replace function scheduled_shifts_ph_credit_sync()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_today date := (now() at time zone 'Asia/Kuala_Lumpur')::date;
begin
  -- Give back the credit the old row held, if the new row no longer holds it.
  if tg_op in ('UPDATE','DELETE') and old.ph_replacement_id is not null
     and (tg_op = 'DELETE' or new.ph_replacement_id is distinct from old.ph_replacement_id) then
    update ph_replacements
       set status = case when expires_at < v_today then 'expired' else 'available' end,
           used_in_scheduled_shift_id = null,
           used_on = null
     where id = old.ph_replacement_id
       and used_in_leave_request_id is null
       -- On DELETE the foreign key may already have nulled the link.
       and (used_in_scheduled_shift_id = old.id or used_in_scheduled_shift_id is null);
  end if;

  if tg_op in ('INSERT','UPDATE') and new.ph_replacement_id is not null then
    update ph_replacements
       set status = 'used', used_in_scheduled_shift_id = new.id, used_on = new.date
     where id = new.ph_replacement_id;
  end if;

  return null;
end;
$$;

drop trigger if exists scheduled_shifts_ph_credit_sync_trg on scheduled_shifts;
create trigger scheduled_shifts_ph_credit_sync_trg
  after insert or update or delete on scheduled_shifts
  for each row execute function scheduled_shifts_ph_credit_sync();

-- ============================================================================
-- VERIFY (read-only)
-- ============================================================================
-- select column_name from information_schema.columns
--  where (table_name, column_name) in (('scheduled_shifts','ph_replacement_id'),
--        ('ph_replacements','used_in_scheduled_shift_id'), ('ph_replacements','used_on'));  -- 3 rows
-- select tgname from pg_trigger where tgname in
--   ('scheduled_shifts_ph_credit_check_trg','scheduled_shifts_ph_credit_sync_trg');            -- 2 rows
-- Unlinked schedule PH days (made before this change):
-- select s.name, ss.date from scheduled_shifts ss join staff s on s.id = ss.staff_id
--  where ss.leave_type = 'public_holiday' and ss.ph_replacement_id is null order by ss.date;
