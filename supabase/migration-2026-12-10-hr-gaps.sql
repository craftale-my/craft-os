-- ============================================================================
-- HR gaps (2026-12-10). Idempotent — safe to re-run.
--   1. Annual + medical leave days follow length of service (from staff.joined_at)
--   2. Leave / claim notifications: approvers on submit, applicant on decision
--   3. Missed clock-out: hourly flag + notification (no clock-out time is invented)
-- Run order on prod: this SQL first, then the front-end build.
-- ============================================================================

-- ───────────────────── 1. LEAVE DAYS BY LENGTH OF SERVICE ─────────────────────
-- Three bands: under 2 years, 2 to under 5 years, 5 years and over.
-- Defaults are the Employment Act 1955 minimums (s.60E annual 8/12/16,
-- s.60F sick 14/18/22). The under-2-years values keep their existing keys.

insert into system_rules (key, value, label, description) values
  ('leave_al_days_2y',      '12', 'AL per year, 2 to under 5 years (days)',      'Annual leave per year once service reaches 2 years'),
  ('leave_al_days_5y',      '16', 'AL per year, 5 years and over (days)',        'Annual leave per year once service reaches 5 years'),
  ('leave_medical_days_2y', '18', 'Medical leave per year, 2 to under 5 years (days)', 'Medical leave per year once service reaches 2 years'),
  ('leave_medical_days_5y', '22', 'Medical leave per year, 5 years and over (days)',   'Medical leave per year once service reaches 5 years')
on conflict (key) do nothing;

update system_rules set label = 'AL per year, under 2 years (days)',
  description = 'Annual leave per year in the first 2 years of service. Accrues monthly (one twelfth) from the confirmation date.'
  where key = 'leave_al_annual_cap';
update system_rules set label = 'Medical leave per year, under 2 years (days)',
  description = 'Medical leave per year in the first 2 years of service'
  where key = 'leave_medical_annual';

-- The monthly rate is now always one twelfth of the yearly days for the band.
delete from system_rules where key = 'leave_al_monthly_rate';

create or replace function leave_days_for_service(p_kind text, p_joined date, p_on date)
returns numeric language plpgsql stable security definer
set search_path to 'public', 'pg_temp' as $$
declare
  v_band     int;      -- 0: under 2 years, 1: 2 to under 5, 2: 5 and over
  v_key      text;
  v_fallback numeric;
  v_value    numeric;
begin
  v_band := case
    when p_joined is null or p_on is null                 then 0
    when p_on >= (p_joined + interval '5 years')::date    then 2
    when p_on >= (p_joined + interval '2 years')::date    then 1
    else 0 end;

  if p_kind = 'annual' then
    v_key      := (array['leave_al_annual_cap', 'leave_al_days_2y', 'leave_al_days_5y'])[v_band + 1];
    v_fallback := (array[8, 12, 16])[v_band + 1];
  elsif p_kind = 'medical' then
    v_key      := (array['leave_medical_annual', 'leave_medical_days_2y', 'leave_medical_days_5y'])[v_band + 1];
    v_fallback := (array[14, 18, 22])[v_band + 1];
  else
    raise exception 'leave_days_for_service: unknown kind %', p_kind;
  end if;

  begin
    select value::numeric into v_value from system_rules where key = v_key;
  exception when others then
    v_value := null;   -- a non-numeric setting falls back to the statutory figure
  end;
  return coalesce(v_value, v_fallback);
end $$;

revoke all on function leave_days_for_service(text, date, date) from public, anon;
grant execute on function leave_days_for_service(text, date, date) to authenticated;

-- Accrual engine: same as 2026-07-08, except the yearly days (and so the
-- monthly twelfth) come from the staff member's service band on each accrual
-- date, HR-role callers are allowed, and step 4 lifts this year's medical
-- entitlement when someone crosses into a higher band.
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
      select coalesce(sum(total_days), 0) into used from leave_requests
      where staff_id = r.id and leave_type = 'annual' and status = 'approved'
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

-- New entitlement rows get the medical days of the staff member's band. A staff
-- member creating their own row (the Leave page does this on first visit)
-- cannot choose their own numbers; a manager may still set a higher figure.
create or replace function leave_entitlements_set_defaults()
returns trigger language plpgsql security definer
set search_path to 'public', 'pg_temp' as $$
declare
  v_joined  date;
  v_days    int;
  v_manages boolean;
begin
  select joined_at into v_joined from staff where id = new.staff_id;
  v_days := leave_days_for_service('medical', v_joined,
    case when new.year = extract(year from current_date)::int then current_date
         else make_date(new.year, 1, 1) end)::int;

  v_manages := auth.uid() is null
    or coalesce(current_rank() in ('supervisor','manager'), false)
    or coalesce(current_system_role() in ('hr','supervisor','manager','admin','owner'), false);

  if v_manages then
    new.medical_entitled := greatest(coalesce(new.medical_entitled, 0), v_days);
  else
    new.medical_entitled   := v_days;
    new.annual_entitled    := 0;
    new.annual_used        := 0;
    new.medical_used       := 0;
    new.emergency_entitled := 3;
    new.emergency_used     := 0;
    new.unpaid_used        := 0;
  end if;
  return new;
end $$;

drop trigger if exists leave_entitlements_set_defaults_trg on leave_entitlements;
create trigger leave_entitlements_set_defaults_trg
  before insert on leave_entitlements
  for each row execute function leave_entitlements_set_defaults();

-- Bring this year's existing rows up to the band now (only ever raised).
update leave_entitlements e set medical_entitled = t.days
from (
  select s.id, leave_days_for_service('medical', s.joined_at, current_date)::int as days
  from staff s where s.status = 'active'
) t
where e.staff_id = t.id
  and e.year = extract(year from current_date)::int
  and coalesce(e.medical_entitled, 0) < t.days;

-- ─────────────────────── 2. LEAVE / CLAIM NOTIFICATIONS ───────────────────────

insert into notification_settings (event_type, label, enabled, notify_staff, notify_supervisor, notify_manager) values
  ('leave_request',    'Leave Request',    true, true, true, true),
  ('claim_request',    'Claim Request',    true, true, true, true),
  ('missed_clock_out', 'Missed Clock-out', true, true, true, true)
on conflict (event_type) do nothing;

-- Who hears about a staff member's request.
--   p_supervisor: the assigned supervisor — or, when none is assigned, the
--                 branch's manager tier (same fallback as notify_late).
--   p_manager:    the branch's manager tier, plus everyone with the HR role.
-- Branch match mirrors notify_late: branch_id when both sides have one,
-- otherwise the legacy text column.
create or replace function hr_approver_ids(p_staff_id uuid, p_supervisor boolean, p_manager boolean)
returns uuid[] language plpgsql stable security definer
set search_path to 'public', 'pg_temp' as $$
declare
  v_staff  staff%rowtype;
  v_orphan boolean;
  v_ids    uuid[];
begin
  select * into v_staff from staff where id = p_staff_id;
  if v_staff.id is null then return null; end if;

  v_orphan := v_staff.supervisor_id is null or v_staff.supervisor_id = v_staff.id
    or not exists (select 1 from staff where id = v_staff.supervisor_id and status = 'active');

  select array_agg(distinct r.id) into v_ids
  from (
    select v_staff.supervisor_id as id where p_supervisor and not v_orphan
    union
    select s.id from staff s
    where (p_manager or (p_supervisor and v_orphan))
      and s.status = 'active'
      and (s.system_role in ('manager','admin','owner') or s.rank = 'manager')
      and (
        (s.branch_id is not null and v_staff.branch_id is not null and s.branch_id = v_staff.branch_id)
        or (
          (s.branch_id is null or v_staff.branch_id is null)
          and s.branch is not null and s.branch = v_staff.branch
        )
      )
    union
    select s.id from staff s
    where p_manager and s.status = 'active' and s.system_role = 'hr'
  ) r
  where r.id is not null and r.id <> p_staff_id;

  return v_ids;
end $$;

-- One notification per (recipient, event, subject staff, subject date): a
-- newer one replaces the older and comes back unread. DELETE-then-INSERT for
-- the same reason as notify_late (the BEFORE UPDATE guard on notifications).
create or replace function hr_notify(
  p_recipients uuid[], p_event text, p_title text, p_body text, p_link text,
  p_subject uuid, p_date date
) returns void language plpgsql security definer
set search_path to 'public', 'pg_temp' as $$
begin
  if p_recipients is null or array_length(p_recipients, 1) is null then return; end if;

  delete from notifications
   where event_type = p_event and subject_staff_id = p_subject and subject_date = p_date
     and recipient_id = any(p_recipients);

  insert into notifications (recipient_id, event_type, title, body, link, subject_staff_id, subject_date)
  select distinct rid, p_event, p_title, p_body, p_link, p_subject, p_date
  from unnest(p_recipients) as rid
  on conflict (recipient_id, event_type, subject_staff_id, subject_date) do nothing;
end $$;

revoke all on function hr_approver_ids(uuid, boolean, boolean) from public, anon, authenticated;
revoke all on function hr_notify(uuid[], text, text, text, text, uuid, date) from public, anon, authenticated;

create or replace function leave_type_label(p_type text)
returns text language sql immutable as $$
  select case p_type
    when 'annual'         then 'Annual Leave'
    when 'medical'        then 'Medical Leave'
    when 'emergency'      then 'Emergency Leave'
    when 'unpaid'         then 'Unpaid Leave'
    when 'maternity'      then 'Maternity Leave'
    when 'paternity'      then 'Paternity Leave'
    when 'public_holiday' then 'PH Replacement'
    else initcap(replace(coalesce(p_type, 'leave'), '_', ' '))
  end
$$;

-- A notification problem must never undo the leave request or claim itself,
-- so both triggers catch their own errors and only warn.
create or replace function leave_requests_notify()
returns trigger language plpgsql security definer
set search_path to 'public', 'pg_temp' as $$
declare
  v_settings notification_settings%rowtype;
  v_name     text;
  v_when     text;
begin
  select * into v_settings from notification_settings where event_type = 'leave_request';
  if v_settings.event_type is null or not v_settings.enabled or new.staff_id is null then
    return new;
  end if;

  v_when := leave_type_label(new.leave_type) || ' · ' || to_char(new.start_date, 'FMDD Mon')
    || case when new.end_date <> new.start_date then ' to ' || to_char(new.end_date, 'FMDD Mon') else '' end
    || ' (' || new.total_days || case when new.total_days = 1 then ' day)' else ' days)' end;

  if tg_op = 'INSERT' and new.status = 'pending' then
    select name into v_name from staff where id = new.staff_id;
    perform hr_notify(
      hr_approver_ids(new.staff_id, v_settings.notify_supervisor, v_settings.notify_manager),
      'leave_request', 'Leave request — ' || coalesce(v_name, 'Staff'),
      v_when || '.' || coalesce(' Reason: ' || nullif(btrim(new.reason), '') || '.', ''),
      '/hr/leave', new.staff_id, new.start_date);

  elsif tg_op = 'UPDATE' and old.status = 'pending' and new.status <> 'pending' then
    -- Settled: the approvers' unread "please review" notices are now stale.
    delete from notifications
     where event_type = 'leave_request' and subject_staff_id = new.staff_id
       and subject_date = new.start_date and read_at is null
       and not exists (
         select 1 from leave_requests lr
         where lr.staff_id = new.staff_id and lr.start_date = new.start_date
           and lr.status = 'pending' and lr.id <> new.id);

    if new.status in ('approved', 'rejected') and v_settings.notify_staff then
      perform hr_notify(
        array[new.staff_id], 'leave_decision',
        case new.status when 'approved' then 'Leave approved' else 'Leave rejected' end,
        v_when || '.' || case when new.status = 'rejected'
          then coalesce(' Reason: ' || nullif(btrim(new.rejection_reason), '') || '.', '') else '' end,
        '/hr/leave', new.staff_id, new.start_date);
    end if;
  end if;
  return new;
exception when others then
  raise warning 'leave_requests_notify failed: %', sqlerrm;
  return new;
end $$;

drop trigger if exists leave_requests_notify_trg on leave_requests;
create trigger leave_requests_notify_trg
  after insert or update of status on leave_requests
  for each row execute function leave_requests_notify();

-- Claims: staff-submitted ones only (source 'manual' or 'scan'); Taobao rows
-- come from Claim Desk and are not a request to a supervisor.
create or replace function claims_notify()
returns trigger language plpgsql security definer
set search_path to 'public', 'pg_temp' as $$
declare
  v_settings notification_settings%rowtype;
  v_name     text;
  v_what     text;
  v_pending  int;
begin
  select * into v_settings from notification_settings where event_type = 'claim_request';
  if v_settings.event_type is null or not v_settings.enabled
     or new.staff_id is null or new.source = 'taobao' then
    return new;
  end if;

  v_what := initcap(new.claim_type) || ' · RM ' || to_char(new.amount, 'FM999,999,990.00')
    || ' · ' || to_char(new.claim_date, 'FMDD Mon');

  if tg_op = 'INSERT' and new.status = 'pending' then
    select name into v_name from staff where id = new.staff_id;
    select count(*) into v_pending from claims
     where staff_id = new.staff_id and status = 'pending' and source <> 'taobao';
    perform hr_notify(
      hr_approver_ids(new.staff_id, v_settings.notify_supervisor, v_settings.notify_manager),
      'claim_request', 'Claim submitted — ' || coalesce(v_name, 'Staff'),
      v_what || '.' || coalesce(' ' || nullif(btrim(new.description), '') || '.', '')
        || case when v_pending > 1 then ' ' || v_pending || ' claims from them are waiting.' else '' end,
      '/hr/claims', new.staff_id, new.claim_date);

  elsif tg_op = 'UPDATE' and old.status = 'pending' and new.status in ('approved', 'rejected') then
    delete from notifications
     where event_type = 'claim_request' and subject_staff_id = new.staff_id
       and subject_date = new.claim_date and read_at is null
       and not exists (
         select 1 from claims c
         where c.staff_id = new.staff_id and c.claim_date = new.claim_date
           and c.status = 'pending' and c.id <> new.id);

    if v_settings.notify_staff then
      perform hr_notify(
        array[new.staff_id], 'claim_decision',
        case new.status when 'approved' then 'Claim approved' else 'Claim rejected' end,
        v_what || '.' || case when new.status = 'rejected'
          then coalesce(' Reason: ' || nullif(btrim(new.rejection_reason), '') || '.', '') else '' end,
        '/hr/claims', new.staff_id, new.claim_date);
    end if;
  end if;
  return new;
exception when others then
  raise warning 'claims_notify failed: %', sqlerrm;
  return new;
end $$;

drop trigger if exists claims_notify_trg on claims;
create trigger claims_notify_trg
  after insert or update of status on claims
  for each row execute function claims_notify();

-- ─────────────────────────── 3. MISSED CLOCK-OUT ───────────────────────────
-- A session that was clocked in and never clocked out stays open for ever and
-- nobody is told. This flags it and tells the staff member and their
-- supervisor. It does NOT write a clock-out time: the real time is not known,
-- and a guessed one would be read as fact by payroll. A supervisor enters it.

alter table attendance add column if not exists missed_clock_out boolean not null default false;

create or replace function flag_missed_clock_outs()
returns integer language plpgsql security definer
set search_path to 'public', 'pg_temp' as $$
declare
  v_now_myt  timestamp := now() at time zone 'Asia/Kuala_Lumpur';
  v_settings notification_settings%rowtype;
  v_count    int := 0;
  r          record;
  v_day      text;
begin
  if auth.uid() is not null then
    if not (
      coalesce(current_rank() in ('supervisor','manager'), false)
      or coalesce(current_system_role() in ('hr','supervisor','manager','admin','owner'), false)
    ) then
      raise exception 'flag_missed_clock_outs: not allowed';
    end if;
  end if;

  select * into v_settings from notification_settings where event_type = 'missed_clock_out';

  for r in
    select a.id, a.staff_id, a.date, a.clock_in, s.name
    from attendance a
    join staff s on s.id = a.staff_id
    left join scheduled_shifts ss on ss.staff_id = a.staff_id and ss.date = a.date
    left join shift_types st on st.id = ss.shift_type_id
    where a.clock_in is not null and a.clock_out is null and not a.missed_clock_out
      and a.date >= (v_now_myt::date - 7)
      -- Overdue: 3 hours past the scheduled end (overnight shifts end the next
      -- day), or 16 hours after clock-in when there is no shift to go by.
      and coalesce(
            a.date + st.end_time
              + case when st.end_time <= st.start_time then interval '1 day' else interval '0 hours' end
              + interval '3 hours',
            (a.clock_in at time zone 'Asia/Kuala_Lumpur') + interval '16 hours'
          ) < v_now_myt
  loop
    update attendance set missed_clock_out = true where id = r.id;
    v_count := v_count + 1;

    if v_settings.event_type is not null and v_settings.enabled then
      v_day := to_char(r.date, 'FMDD Mon');
      if v_settings.notify_staff then
        perform hr_notify(array[r.staff_id], 'missed_clock_out',
          'You did not clock out on ' || v_day,
          'No clock-out was recorded for that shift. Tell your supervisor what time you left so they can enter it.',
          '/hr/attendance', r.staff_id, r.date);
      end if;
      perform hr_notify(
        hr_approver_ids(r.staff_id, v_settings.notify_supervisor, v_settings.notify_manager),
        'missed_clock_out', 'No clock-out — ' || r.name,
        'Clocked in at ' || to_char(r.clock_in at time zone 'Asia/Kuala_Lumpur', 'FMHH12:MIam')
          || ' on ' || v_day || ' and never clocked out. Enter the clock-out time in Attendance.',
        '/hr/attendance', r.staff_id, r.date);
    end if;
  end loop;

  return v_count;
end $$;

revoke all on function flag_missed_clock_outs() from public, anon;
grant execute on function flag_missed_clock_outs() to authenticated;

-- Hourly at :20 (the absent job runs at :10). Re-running replaces the job.
select cron.schedule('missed-clock-out-hourly', '20 * * * *', $$select flag_missed_clock_outs()$$);
