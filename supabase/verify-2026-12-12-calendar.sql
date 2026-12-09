-- Self-check for migration-2026-12-12-calendar.sql. Run on craft-os-dev after it.
-- Uses the dev test logins (docs/dev-test-data.md). Everything is rolled back.
-- Success = a result row "VERIFY OK".
begin;

do $$
declare
  v_mgr uuid; v_staff uuid; v_ev uuid; v_n int; v_by uuid; v_sig text; v_created timestamptz;
begin
  select id into v_mgr   from staff where name = 'Test Manager Cheras';
  select id into v_staff from staff where name = 'Test Staff Cheras';
  if v_mgr is null or v_staff is null then
    raise exception 'STOP: needs the dev test logins';
  end if;

  -- The RPC's result must not be able to carry a year of birth.
  select pg_get_function_result('calendar_staff_dates()'::regprocedure) into v_sig;
  if v_sig ~* 'date_of_birth|birth_year|year' then
    raise exception 'FAIL 0: calendar_staff_dates exposes a year (%)', v_sig;
  end if;

  perform set_config('role', 'authenticated', true);

  -- A. manager writes; created_by is stamped by the server
  perform set_config('request.jwt.claims', json_build_object('sub', v_mgr, 'role', 'authenticated')::text, true);
  if not has_calendar_cap('manage_calendar') then raise exception 'FAIL A: manager lacks manage_calendar'; end if;
  insert into calendar_events (kind, title, starts_on, repeat_rule, created_by, created_at)
    values ('meeting', '[VERIFY] Ops', '2027-01-04', 'biweekly', v_staff, '2000-01-01') returning id into v_ev;
  select created_by, created_at into v_by, v_created from calendar_events where id = v_ev;
  if v_by is distinct from v_mgr then raise exception 'FAIL A: created_by not stamped by the server'; end if;
  if v_created < now() - interval '1 hour' then raise exception 'FAIL A: created_at was chosen by the client'; end if;
  insert into calendar_event_exceptions (event_id, occurrence_date, is_cancelled) values (v_ev, '2027-01-18', true);

  -- B. check constraints
  begin
    insert into calendar_events (kind, title, starts_on, ends_on, repeat_rule)
      values ('outlet_event', '[VERIFY] bad', '2027-01-04', '2027-01-06', 'weekly');
    raise exception 'FAIL B1: a repeating multi-day event was accepted';
  exception when check_violation then null; end;
  begin
    insert into calendar_events (kind, title, starts_on, all_day) values ('meeting', '[VERIFY] bad', '2027-01-04', false);
    raise exception 'FAIL B2: a timed event without a start time was accepted';
  exception when check_violation then null; end;
  begin
    insert into calendar_events (kind, title, starts_on, repeat_until) values ('meeting', '[VERIFY] bad', '2027-01-04', '2027-02-01');
    raise exception 'FAIL B3: repeat_until without a repeat rule was accepted';
  exception when check_violation then null; end;
  begin
    insert into calendar_event_exceptions (event_id, occurrence_date, is_cancelled, moved_to)
      values (v_ev, '2027-02-01', true, '2027-02-02');
    raise exception 'FAIL B4: an exception both cancelled and moved was accepted';
  exception when check_violation then null; end;

  -- C. staff: reads everything, writes nothing
  perform set_config('request.jwt.claims', json_build_object('sub', v_staff, 'role', 'authenticated')::text, true);
  if has_calendar_cap('manage_calendar') then raise exception 'FAIL C: staff has manage_calendar'; end if;
  select count(*) into v_n from calendar_events where id = v_ev;
  if v_n <> 1 then raise exception 'FAIL C: staff cannot read the event'; end if;
  select count(*) into v_n from calendar_event_exceptions where event_id = v_ev;
  if v_n <> 1 then raise exception 'FAIL C: staff cannot read the exception'; end if;
  begin
    insert into calendar_events (kind, title, starts_on) values ('meeting', '[VERIFY] by staff', '2027-01-05');
    raise exception 'FAIL C: staff inserted an event';
  exception when insufficient_privilege then null; end;
  update calendar_events set title = '[VERIFY] hacked' where id = v_ev;
  get diagnostics v_n = row_count;
  if v_n <> 0 then raise exception 'FAIL C: staff updated an event'; end if;
  begin
    insert into calendar_event_exceptions (event_id, occurrence_date, is_cancelled) values (v_ev, '2027-02-01', true);
    raise exception 'FAIL C: staff inserted an exception';
  exception when insufficient_privilege then null; end;
  update calendar_event_exceptions set is_cancelled = false where event_id = v_ev;
  get diagnostics v_n = row_count;
  if v_n <> 0 then raise exception 'FAIL C: staff updated an exception'; end if;
  delete from calendar_events where id = v_ev;
  get diagnostics v_n = row_count;
  if v_n <> 0 then raise exception 'FAIL C: staff deleted an event'; end if;
  delete from calendar_event_exceptions where event_id = v_ev;
  get diagnostics v_n = row_count;
  if v_n <> 0 then raise exception 'FAIL C: staff deleted an exception'; end if;

  -- D. the staff-dates RPC answers a live staff member
  select count(*) into v_n from calendar_staff_dates();
  if v_n = 0 then raise exception 'FAIL D: calendar_staff_dates returned nothing to live staff'; end if;

  -- E. a signed-in user with no live staff row gets nothing
  perform set_config('request.jwt.claims', json_build_object('sub', gen_random_uuid(), 'role', 'authenticated')::text, true);
  select count(*) into v_n from calendar_staff_dates();
  if v_n <> 0 then raise exception 'FAIL E: calendar_staff_dates answered a non-staff caller'; end if;
  select count(*) into v_n from calendar_events;
  if v_n <> 0 then raise exception 'FAIL E: a non-staff caller read events'; end if;

  -- E2. a deactivated or resigned staff member gets nothing
  perform set_config('role', 'postgres', true);
  perform set_config('request.jwt.claims', '', true);  -- no caller: staff guards treat this as the database itself
  update staff set is_active = false where id = v_staff;
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', v_staff, 'role', 'authenticated')::text, true);
  select count(*) into v_n from calendar_staff_dates();
  if v_n <> 0 then raise exception 'FAIL E2: calendar_staff_dates answered a deactivated staff member'; end if;
  select count(*) into v_n from calendar_events;
  if v_n <> 0 then raise exception 'FAIL E2: a deactivated staff member read events'; end if;
  if has_calendar_cap('manage_calendar') then raise exception 'FAIL E2: a deactivated staff member has manage_calendar'; end if;

  perform set_config('role', 'postgres', true);
  perform set_config('request.jwt.claims', '', true);  -- no caller: staff guards treat this as the database itself
  update staff set is_active = true, status = 'resigned' where id = v_staff;
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', v_staff, 'role', 'authenticated')::text, true);
  select count(*) into v_n from calendar_staff_dates();
  if v_n <> 0 then raise exception 'FAIL E2: calendar_staff_dates answered a resigned staff member'; end if;
  select count(*) into v_n from calendar_events;
  if v_n <> 0 then raise exception 'FAIL E2: a resigned staff member read events'; end if;
  if has_calendar_cap('manage_calendar') then raise exception 'FAIL E2: a resigned staff member has manage_calendar'; end if;

  -- E3. a deactivated manager cannot write
  perform set_config('role', 'postgres', true);
  perform set_config('request.jwt.claims', '', true);  -- no caller: staff guards treat this as the database itself
  update staff set is_active = false where id = v_mgr;
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', v_mgr, 'role', 'authenticated')::text, true);
  if has_calendar_cap('manage_calendar') then raise exception 'FAIL E3: a deactivated manager has manage_calendar'; end if;
  begin
    insert into calendar_events (kind, title, starts_on) values ('meeting', '[VERIFY] by deactivated manager', '2027-01-05');
    raise exception 'FAIL E3: a deactivated manager inserted an event';
  exception when insufficient_privilege then null; end;

  -- F. anon reads nothing
  perform set_config('role', 'anon', true);
  begin
    select count(*) into v_n from calendar_events;
    raise exception 'FAIL F: anon read calendar_events';
  exception when insufficient_privilege then null; end;
  begin
    perform calendar_staff_dates();
    raise exception 'FAIL F: anon called calendar_staff_dates';
  exception when insufficient_privilege then null; end;
end $$;

select 'VERIFY OK' as result;
rollback;
