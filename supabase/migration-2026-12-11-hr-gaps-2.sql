-- HR gaps, part 2 (2026-12-11). Idempotent; safe to re-run.
--   1. Half-day leave                (leave_requests.half_day, fractional days)
--   2. Emergency Leave comes out of annual leave; the shortfall is unpaid
--                                    (leave_requests.al_days)
--   3. Maternity / paternity days    (system_rules, checked on insert)
--   4. MC attachments become private (leave-attachments bucket)
--   5. Staff documents               (staff_documents + staff-documents bucket)
-- Run after migration-2026-12-10-hr-gaps.sql.

-- ───────────────────────── 1 + 2. FRACTIONAL LEAVE DAYS ─────────────────────────
alter table leave_requests     alter column total_days     type numeric using total_days::numeric;
alter table leave_entitlements alter column annual_used    type numeric using annual_used::numeric;
alter table leave_entitlements alter column medical_used   type numeric using medical_used::numeric;
alter table leave_entitlements alter column emergency_used type numeric using emergency_used::numeric;
alter table leave_entitlements alter column unpaid_used    type numeric using unpaid_used::numeric;

alter table leave_requests add column if not exists half_day text;
alter table leave_requests add column if not exists al_days  numeric not null default 0;
comment on column leave_requests.half_day is 'am / pm when the request is half a day; null = full days';
comment on column leave_requests.al_days  is 'Emergency Leave only: days taken out of annual leave at approval. The rest of total_days is unpaid.';

alter table leave_requests drop constraint if exists leave_requests_half_day_check;
alter table leave_requests add constraint leave_requests_half_day_check check (
  half_day is null
  or (half_day in ('am', 'pm') and start_date = end_date and total_days = 0.5
      and leave_type in ('annual', 'emergency', 'unpaid'))
);
alter table leave_requests drop constraint if exists leave_requests_al_days_check;
alter table leave_requests add constraint leave_requests_al_days_check check (
  al_days >= 0 and al_days <= total_days and (al_days = 0 or leave_type = 'emergency')
);

-- ───────────────────────── 3. MATERNITY / PATERNITY DAYS ─────────────────────────
-- Employment Act 1955: s.37 maternity 98 days, s.60FA paternity 7 days.
insert into system_rules (key, value, label, description) values
  ('leave_maternity_days', '98', 'Maternity leave (days)', 'Most days one maternity leave request may cover'),
  ('leave_paternity_days', '7',  'Paternity leave (days)', 'Most days one paternity leave request may cover')
on conflict (key) do nothing;

-- New requests are checked here as well as in the form, so the numbers hold
-- whatever sends the insert. Days are recounted from the dates.
create or replace function leave_requests_validate()
returns trigger language plpgsql
set search_path to 'public', 'pg_temp' as $$
declare
  v_max numeric;
begin
  if new.end_date < new.start_date then
    raise exception 'Leave end date is before the start date';
  end if;
  if new.half_day is not null then
    new.total_days := 0.5;
  else
    new.total_days := (new.end_date - new.start_date) + 1;
  end if;
  new.al_days := 0;   -- decided at approval, never by the applicant

  if new.leave_type in ('maternity', 'paternity') then
    select value::numeric into v_max from system_rules
    where key = 'leave_' || new.leave_type || '_days';
    if v_max is not null and new.total_days > v_max then
      raise exception '% leave is at most % days per request',
        initcap(new.leave_type), v_max;
    end if;
  end if;
  return new;
end $$;

drop trigger if exists leave_requests_validate_trg on leave_requests;
create trigger leave_requests_validate_trg
  before insert on leave_requests
  for each row execute function leave_requests_validate();

-- Year-end carryover must count the annual-leave part of Emergency Leave.
create or replace function process_leave_accruals()
returns void language plpgsql security definer
set search_path to 'public', 'pg_temp' as $$
declare
  v_carry numeric;
  v_days  numeric;
  r       record;
  n       int;
  d       date;
  y_sum   numeric;
  amt     numeric;
  jan1    date;
  bal     numeric;
  used    numeric;
begin
  -- Callable by cron (no auth context) or whoever the leave RLS lets manage leave.
  if auth.uid() is not null then
    if not (
      coalesce(current_rank() in ('supervisor','manager'), false)
      or coalesce(current_system_role() in ('hr','supervisor','manager','admin','owner'), false)
    ) then
      raise exception 'process_leave_accruals: not allowed';
    end if;
  end if;

  select coalesce((select value::numeric from system_rules where key = 'leave_al_carryover_cap'), 4) into v_carry;

  for r in
    select id, confirmation_date, joined_at from staff
    where status = 'active' and is_active and confirmation_date is not null
  loop
    -- 1) Monthly accruals: anchor arithmetic avoids month-end drift
    n := 1;
    d := (r.confirmation_date + (n * interval '1 month'))::date;
    while d <= current_date loop
      if not exists (
        select 1 from leave_accrual_log
        where staff_id = r.id and entry_type = 'accrual' and period_month = d
      ) then
        v_days := leave_days_for_service('annual', r.joined_at, d);
        select coalesce(sum(amount), 0) into y_sum from leave_accrual_log
        where staff_id = r.id and entry_type = 'accrual'
          and extract(year from period_month) = extract(year from d);
        amt := least(v_days / 12.0, greatest(0, v_days - y_sum));
        if amt > 0 then
          insert into leave_accrual_log (staff_id, leave_type, entry_type, amount, period_month, note)
          values (r.id, 'annual', 'accrual', round(amt, 4), d, 'monthly accrual');
        end if;
      end if;
      n := n + 1;
      d := (r.confirmation_date + (n * interval '1 month'))::date;
    end loop;

    -- 2) Jan-1 carryover forfeit (once per year per staff)
    jan1 := date_trunc('year', current_date)::date;
    if not exists (
      select 1 from leave_accrual_log
      where staff_id = r.id and entry_type = 'forfeit' and period_month = jan1
    ) then
      select coalesce(sum(amount), 0) into bal from leave_accrual_log
      where staff_id = r.id and period_month < jan1;
      -- Annual leave spent = annual requests in full, plus the part of each
      -- Emergency Leave that was taken out of annual leave (al_days).
      select coalesce(sum(case when leave_type = 'annual' then total_days else al_days end), 0)
        into used from leave_requests
      where staff_id = r.id and leave_type in ('annual', 'emergency') and status = 'approved'
        and start_date < jan1;
      bal := bal - used;
      if bal > v_carry then
        insert into leave_accrual_log (staff_id, leave_type, entry_type, amount, period_month, note)
        values (r.id, 'annual', 'forfeit', -(round(bal - v_carry, 3)), jan1,
                'forfeited ' || extract(year from jan1)::text || ' carryover');
      end if;
    end if;
  end loop;

  -- 3) Expire PH replacements
  update ph_replacements set status = 'expired'
  where status = 'available' and expires_at < current_date;

  -- 4) Medical entitlement follows the service band (only ever raised)
  update leave_entitlements e set medical_entitled = t.days
  from (
    select s.id, leave_days_for_service('medical', s.joined_at, current_date)::int as days
    from staff s where s.status = 'active'
  ) t
  where e.staff_id = t.id
    and e.year = extract(year from current_date)::int
    and coalesce(e.medical_entitled, 0) < t.days;
end;
$$;

grant execute on function process_leave_accruals() to authenticated;

-- ───────────────────────── 4. MC ATTACHMENTS: PRIVATE ─────────────────────────
-- The bucket was public: anyone holding a link could open a medical
-- certificate without signing in. Now only the applicant and the people who
-- approve leave can read a file, through a short-lived signed link.
-- Files sit under <staff id>/..., which is also the uploader's auth id.
update storage.buckets
   set public = false,
       file_size_limit = 10485760,
       allowed_mime_types = array['image/jpeg','image/png','image/webp','image/heic','image/heif','application/pdf']
 where id = 'leave-attachments';

drop policy if exists leave_attachments_read  on storage.objects;
drop policy if exists leave_attachments_write on storage.objects;
create policy leave_attachments_read on storage.objects for select to authenticated
  using (
    bucket_id = 'leave-attachments'
    and (
      (storage.foldername(name))[1] = auth.uid()::text
      or coalesce(current_rank() in ('supervisor','manager'), false)
      or coalesce(current_system_role() in ('hr','supervisor','manager','admin','owner'), false)
    )
  );
create policy leave_attachments_write on storage.objects for insert to authenticated
  with check (
    bucket_id = 'leave-attachments'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

-- ───────────────────────── 5. STAFF DOCUMENTS ─────────────────────────
-- Onboarding paperwork (IC or passport, bank proof, permit, signed offer
-- letter, food handler certificate). Same audience as staff_private: the staff
-- member and hr / manager / admin / owner.
create table if not exists staff_documents (
  id          uuid primary key default gen_random_uuid(),
  staff_id    uuid not null references staff(id) on delete cascade,
  doc_type    text not null check (doc_type in ('ic','bank','work_permit','offer_letter','food_handler','other')),
  file_path   text not null unique,
  file_name   text not null,
  note        text,
  uploaded_by uuid references staff(id) on delete set null default auth.uid(),
  created_at  timestamptz not null default now()
);
create index if not exists staff_documents_staff_idx on staff_documents (staff_id, created_at desc);

alter table staff_documents enable row level security;
revoke all on staff_documents from anon;
grant select, insert, delete on staff_documents to authenticated;

drop policy if exists staff_documents_select on staff_documents;
drop policy if exists staff_documents_insert on staff_documents;
drop policy if exists staff_documents_delete on staff_documents;
create policy staff_documents_select on staff_documents for select to authenticated
  using (staff_id = auth.uid() or can_read_staff_private());
create policy staff_documents_insert on staff_documents for insert to authenticated
  with check (
    (staff_id = auth.uid() or can_read_staff_private())
    and uploaded_by = auth.uid()
    and split_part(file_path, '/', 1) = staff_id::text
  );
-- A staff member may take back a file they uploaded themselves; HR may remove any.
create policy staff_documents_delete on staff_documents for delete to authenticated
  using (can_read_staff_private() or (staff_id = auth.uid() and uploaded_by = auth.uid()));

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('staff-documents', 'staff-documents', false, 10485760,
        array['image/jpeg','image/png','image/webp','image/heic','image/heif','application/pdf'])
on conflict (id) do update
  set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists staff_documents_files_select on storage.objects;
drop policy if exists staff_documents_files_insert on storage.objects;
drop policy if exists staff_documents_files_delete on storage.objects;
create policy staff_documents_files_select on storage.objects for select to authenticated
  using (bucket_id = 'staff-documents'
         and ((storage.foldername(name))[1] = auth.uid()::text or can_read_staff_private()));
create policy staff_documents_files_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'staff-documents'
              and ((storage.foldername(name))[1] = auth.uid()::text or can_read_staff_private()));
create policy staff_documents_files_delete on storage.objects for delete to authenticated
  using (bucket_id = 'staff-documents'
         and ((storage.foldername(name))[1] = auth.uid()::text or can_read_staff_private()));

notify pgrst, 'reload schema';
