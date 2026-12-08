-- VERIFY for migration-2026-12-08-public-holidays.sql. Run on DEV only.
-- Always ends with an exception (that is the rollback); read its message:
--   "VERIFY PASS 11/11" or "VERIFY FAIL n/11: <failed checks>".
do $$
declare
  v_today  date := (now() at time zone 'Asia/Kuala_Lumpur')::date;
  v_day    date := v_today - 2;          -- the test holiday
  v_week   date := date_trunc('week', v_day::timestamp)::date;
  v_branches uuid[];                     -- outlets the test holiday lists
  v_ids    uuid[];                         -- five staff of those outlets
  v_out    uuid;                           -- one staff of another outlet (may be null)
  v_shift  uuid;
  v_hol    uuid;
  v_n      int;
  v_pass   int := 0;
  v_fail   text := '';
  v_ok     boolean;
begin
  -- Five rostered staff, taken from the fullest outlets first. The test
  -- holiday lists exactly their outlets.
  select array_agg(id) into v_ids from (
    select s.id
      from staff s
      join (select branch_id, count(*) as c from staff
             where branch_id is not null and is_active is not false
               and status is distinct from 'resigned' and needs_schedule is not false
             group by branch_id) k on k.branch_id = s.branch_id
     where s.is_active is not false and s.status is distinct from 'resigned'
       and s.needs_schedule is not false
     order by k.c desc, s.branch_id, s.id limit 5) t;
  if coalesce(cardinality(v_ids), 0) < 5 then
    raise exception 'VERIFY ABORT: this database has fewer than 5 rostered staff';
  end if;
  select array_agg(distinct branch_id) into v_branches from staff where id = any (v_ids);
  -- A rostered staff member of an outlet the holiday does not list (may be none).
  select s.id into v_out
    from staff s
   where s.branch_id is not null and s.branch_id <> all (v_branches) and s.is_active is not false
     and s.status is distinct from 'resigned' and s.needs_schedule is not false
   limit 1;
  select id into v_shift from shift_types limit 1;

  -- Clean slate for the people involved (rolled back at the end).
  -- Attendance first: its rows point at scheduled_shifts.
  delete from attendance
   where staff_id = any (v_ids || v_out) and date between v_week and v_week + 6;
  delete from scheduled_shifts
   where staff_id = any (v_ids || v_out) and date between v_week and v_week + 6;
  delete from public_holidays where date in (v_day, v_day + 30);

  insert into public_holidays (date, name) values (v_day, '[TEST] Holiday') returning id into v_hol;
  insert into public_holiday_branches select v_hol, unnest(v_branches);

  -- 1: worked   2: Rest Day   3: ph_off   4: medical leave   5: shift, no clock-in
  insert into attendance (staff_id, date, clock_in, status)
    values (v_ids[1], v_day, v_day::timestamp at time zone 'Asia/Kuala_Lumpur' + interval '9 hours', 'present');
  insert into scheduled_shifts (staff_id, leave_type, date) values (v_ids[2], 'rest_day', v_day);
  insert into scheduled_shifts (staff_id, leave_type, date) values (v_ids[3], 'ph_off', v_day);
  insert into attendance (staff_id, date, status) values (v_ids[3], v_day, 'public_holiday');
  insert into scheduled_shifts (staff_id, leave_type, date) values (v_ids[4], 'medical', v_day);
  insert into attendance (staff_id, date, status) values (v_ids[4], v_day, 'on_leave');
  insert into scheduled_shifts (staff_id, shift_type_id, date) values (v_ids[5], v_shift, v_day);
  -- Another outlet's staff worked that day; the holiday does not list their outlet.
  if v_out is not null then
    insert into attendance (staff_id, date, clock_in, status)
      values (v_out, v_day, v_day::timestamp at time zone 'Asia/Kuala_Lumpur' + interval '9 hours', 'present');
  end if;

  v_n := grant_ph_credits();

  -- 1
  v_ok := v_n = 2;
  if v_ok then v_pass := v_pass + 1; else v_fail := v_fail || format(' [1 first run granted %s, want 2]', v_n); end if;
  -- 2
  v_ok := exists (select 1 from ph_replacements where staff_id = v_ids[1] and public_holiday_id = v_hol
                   and grant_source = 'worked' and status = 'available' and granted_by is null);
  if v_ok then v_pass := v_pass + 1; else v_fail := v_fail || ' [2 worked credit missing]'; end if;
  -- 3
  v_ok := exists (select 1 from ph_replacements where staff_id = v_ids[2] and public_holiday_id = v_hol
                   and grant_source = 'rest_day');
  if v_ok then v_pass := v_pass + 1; else v_fail := v_fail || ' [3 rest-day credit missing]'; end if;
  -- 4
  v_ok := not exists (select 1 from ph_replacements
                       where public_holiday_id = v_hol and staff_id in (v_ids[3], v_ids[4], v_ids[5]));
  if v_ok then v_pass := v_pass + 1; else v_fail := v_fail || ' [4 ph_off/leave/absent got a credit]'; end if;
  -- 5
  v_ok := v_out is null or not exists (select 1 from ph_replacements where public_holiday_id = v_hol and staff_id = v_out);
  if v_ok then v_pass := v_pass + 1; else v_fail := v_fail || ' [5 other outlet got a credit]'; end if;
  -- 6
  v_ok := (select expires_at = (v_day + interval '3 months')::date and reason = '[TEST] Holiday ' || to_char(v_day, 'YYYY-MM-DD')
             from ph_replacements where staff_id = v_ids[1] and public_holiday_id = v_hol);
  if coalesce(v_ok, false) then v_pass := v_pass + 1; else v_fail := v_fail || ' [6 expiry or reason wrong]'; end if;
  -- 7: a second run grants nothing
  v_n := grant_ph_credits();
  v_ok := v_n = 0;
  if v_ok then v_pass := v_pass + 1; else v_fail := v_fail || format(' [7 second run granted %s]', v_n); end if;
  -- 8: a clock-in corrected later is picked up
  insert into attendance (staff_id, date, clock_in, status)
    values (v_ids[5], v_day, v_day::timestamp at time zone 'Asia/Kuala_Lumpur' + interval '10 hours', 'late');
  v_n := grant_ph_credits();
  v_ok := v_n = 1 and exists (select 1 from ph_replacements where staff_id = v_ids[5]
                               and public_holiday_id = v_hol and grant_source = 'worked');
  if v_ok then v_pass := v_pass + 1; else v_fail := v_fail || format(' [8 late clock-in granted %s]', v_n); end if;
  -- 9: ph_off on a day that is not a holiday is rejected
  begin
    insert into scheduled_shifts (staff_id, leave_type, date) values (v_ids[4], 'ph_off', v_day + 1);
    v_fail := v_fail || ' [9 ph_off accepted on a normal day]';
  exception when check_violation then v_pass := v_pass + 1;
  end;
  -- 10: a holiday with credits cannot be deleted
  begin
    delete from public_holidays where id = v_hol;
    v_fail := v_fail || ' [10 holiday with credits was deleted]';
  exception when foreign_key_violation then v_pass := v_pass + 1;
  end;
  -- 11: nor moved to another date
  begin
    update public_holidays set date = v_day + 30 where id = v_hol;
    v_fail := v_fail || ' [11 holiday with credits changed date]';
  exception when check_violation then v_pass := v_pass + 1;
  end;

  if v_fail = '' then
    raise exception 'VERIFY PASS %/11', v_pass;
  else
    raise exception 'VERIFY FAIL %/11:%', v_pass, v_fail;
  end if;
end $$;
