-- Self-check for migration-2026-12-09-staff-exit.sql. Run on craft-os-dev after it.
-- Uses the dev test logins (docs/dev-test-data.md). Everything is rolled back.
-- Success = a result row "VERIFY OK".
begin;

create function pg_temp.expect_error(p_sql text, p_message text, p_label text) returns void
language plpgsql as $$
begin
  execute p_sql;
  raise exception 'FAIL %: no error (expected "%")', p_label, p_message;
exception when others then
  if sqlerrm like 'FAIL %' then raise; end if;
  if p_message <> '*' and sqlerrm not like p_message then
    raise exception 'FAIL %: got "%" (expected "%")', p_label, sqlerrm, p_message;
  end if;
end $$;

create function pg_temp.act_as(p_id uuid) returns void language sql as $$
  select set_config('request.jwt.claims',
    case when p_id is null then '' else json_build_object('sub', p_id, 'role', 'authenticated')::text end, true);
$$;

do $$
declare
  v_today date := (now() at time zone 'Asia/Kuala_Lumpur')::date;
  v_owner uuid; v_mgr uuid; v_sup uuid; v_staff uuid;
  v_type uuid; v_j jsonb; v_n int; f text;
begin
  select id into v_owner from staff where system_role = 'owner' order by created_at limit 1;
  select id into v_mgr   from staff where name = 'Test Manager Cheras';
  select id into v_sup   from staff where name = 'Test Supervisor Cheras';
  select id into v_staff from staff where name = 'Test Staff Cheras';
  select id into v_type  from shift_types order by start_time limit 1;
  if v_owner is null or v_mgr is null or v_sup is null or v_staff is null or v_type is null then
    raise exception 'STOP: needs the dev test logins and a shift type';
  end if;

  -- A. objects, grants, job
  if not exists (select 1 from information_schema.columns
                  where table_schema = 'public' and table_name = 'staff'
                    and column_name = 'last_working_date' and data_type = 'date') then
    raise exception 'FAIL A: staff.last_working_date';
  end if;
  foreach f in array array['set_staff_exit(uuid,date,text,text)', 'clear_staff_exit(uuid)'] loop
    if has_function_privilege('anon', f, 'execute') or not has_function_privilege('authenticated', f, 'execute') then
      raise exception 'FAIL A grants: %', f;
    end if;
  end loop;
  if has_function_privilege('authenticated', 'process_staff_exits()', 'execute') then
    raise exception 'FAIL A grants: process_staff_exits is callable by staff';
  end if;
  if has_table_privilege('anon', 'staff_exit', 'select')
     or has_table_privilege('authenticated', 'staff_exit', 'insert')
     or has_table_privilege('authenticated', 'staff_exit', 'update')
     or has_table_privilege('authenticated', 'staff_exit', 'delete') then
    raise exception 'FAIL A grants: staff_exit';
  end if;
  if not exists (select 1 from cron.job where jobname = 'staff-exit-daily' and schedule = '5 16 * * *') then
    raise exception 'FAIL A: cron job staff-exit-daily';
  end if;

  -- Clean slate for the subject (rolled back with everything else).
  delete from attendance where staff_id = v_staff;
  delete from scheduled_shifts where staff_id = v_staff;
  update staff set status = 'active', last_working_date = null, joined_at = v_today - 30 where id = v_staff;
  delete from staff_exit where staff_id = v_staff;

  insert into scheduled_shifts (staff_id, shift_type_id, date) values
    (v_staff, v_type, v_today - 3), (v_staff, v_type, v_today + 5),
    (v_staff, v_type, v_today + 11);
  insert into scheduled_shifts (staff_id, leave_type, date) values (v_staff, 'unpaid', v_today + 12);
  insert into attendance (staff_id, date, status) values (v_staff, v_today + 12, 'on_leave');

  -- B. who may call, and input checks
  perform pg_temp.act_as(v_sup);
  perform pg_temp.expect_error(format('select set_staff_exit(%L, %L, %L)', v_staff, v_today + 10, 'resigned'),
    'Only a manager can record%', 'B supervisor refused');
  perform pg_temp.expect_error(format('select clear_staff_exit(%L)', v_staff),
    'Only a manager can change%', 'B supervisor clear refused');
  perform pg_temp.expect_error(format('update staff set last_working_date = %L where id = %L', v_today + 10, v_staff),
    'Only a manager can change a last working day.', 'B supervisor direct write refused');
  perform pg_temp.act_as(v_mgr);
  perform pg_temp.expect_error(format('select set_staff_exit(%L, %L, %L)', v_mgr, v_today + 10, 'resigned'),
    'You cannot record your own%', 'B self refused');
  perform pg_temp.expect_error(format('select set_staff_exit(%L, %L, %L)', v_owner, v_today + 10, 'resigned'),
    'Only the owner can change the owner%', 'B owner row refused');
  perform pg_temp.expect_error(format('select set_staff_exit(%L, %L, %L)', v_staff, v_today + 10, 'bored'),
    'Choose a reason.', 'B unknown reason');
  perform pg_temp.expect_error(format('select set_staff_exit(%L, null, %L)', v_staff, 'resigned'),
    'Choose the last working day.', 'B no date');
  perform pg_temp.expect_error(format('select set_staff_exit(%L, %L, %L)', v_staff, v_today - 31, 'resigned'),
    'The last working day cannot be before the join date%', 'B before join date');
  perform pg_temp.expect_error(format('select set_staff_exit(%L, %L, %L)', v_staff, v_today + 400, 'resigned'),
    'The last working day cannot be more than a year away.', 'B too far');
  perform pg_temp.expect_error(format('select set_staff_exit(%L, %L, %L)', gen_random_uuid(), v_today, 'resigned'),
    'Staff member not found.', 'B unknown staff');

  -- C. a future date: still active, later schedule removed, history kept
  v_j := set_staff_exit(v_staff, v_today + 10, 'resigned', '  Moving abroad  ');
  if v_j->>'status' <> 'active' or (v_j->>'cleared_shifts')::int <> 2 then
    raise exception 'FAIL C result: %', v_j;
  end if;
  if (select status || '/' || last_working_date from staff where id = v_staff) <> 'active/' || (v_today + 10) then
    raise exception 'FAIL C staff row';
  end if;
  select count(*) into v_n from scheduled_shifts where staff_id = v_staff;
  if v_n <> 2 or not exists (select 1 from scheduled_shifts where staff_id = v_staff and date = v_today - 3)
              or not exists (select 1 from scheduled_shifts where staff_id = v_staff and date = v_today + 5) then
    raise exception 'FAIL C schedule: % rows left', v_n;
  end if;
  if exists (select 1 from attendance where staff_id = v_staff and date = v_today + 12) then
    raise exception 'FAIL C: on_leave attendance after the last day was kept';
  end if;
  if (select exit_reason || '/' || exit_note || '/' || recorded_by from staff_exit where staff_id = v_staff)
       is distinct from 'resigned/Moving abroad/' || v_mgr then
    raise exception 'FAIL C staff_exit row';
  end if;

  -- D. the schedule refuses days after the last day, allows the day itself
  perform pg_temp.expect_error(
    format('insert into scheduled_shifts (staff_id, shift_type_id, date) values (%L, %L, %L)', v_staff, v_type, v_today + 11),
    '%last working day is%Nothing can be scheduled after it.', 'D after last day');
  perform pg_temp.expect_error(
    format('update scheduled_shifts set date = %L where staff_id = %L and date = %L', v_today + 11, v_staff, v_today + 5),
    '%last working day is%', 'D moved past last day');
  insert into scheduled_shifts (staff_id, shift_type_id, date) values (v_staff, v_type, v_today + 10);

  -- E. changing the date keeps one exit row
  v_j := set_staff_exit(v_staff, v_today + 7, 'contract_ended', null);
  if (v_j->>'cleared_shifts')::int <> 1 then raise exception 'FAIL E cleared: %', v_j; end if;
  if (select count(*) from staff_exit where staff_id = v_staff) <> 1
     or (select exit_reason from staff_exit where staff_id = v_staff) <> 'contract_ended'
     or (select exit_note from staff_exit where staff_id = v_staff) is not null then
    raise exception 'FAIL E staff_exit';
  end if;

  -- F. the nightly job: nothing while the day is ahead or is today, resigned once it has passed
  perform pg_temp.act_as(null);
  perform process_staff_exits();
  if (select status from staff where id = v_staff) <> 'active' then raise exception 'FAIL F: resigned early'; end if;
  update staff set last_working_date = v_today where id = v_staff;
  perform process_staff_exits();
  if (select status from staff where id = v_staff) <> 'active' then raise exception 'FAIL F: resigned on the last day'; end if;
  update staff set last_working_date = v_today - 1 where id = v_staff;
  perform process_staff_exits();
  if (select status from staff where id = v_staff) <> 'resigned' then raise exception 'FAIL F: not resigned after the last day'; end if;
  if not exists (select 1 from scheduled_shifts where staff_id = v_staff and date = v_today - 3) then
    raise exception 'FAIL F: past schedule removed';
  end if;

  -- G. reactivate through the function
  perform pg_temp.act_as(v_mgr);
  perform clear_staff_exit(v_staff);
  if (select status from staff where id = v_staff) <> 'active'
     or (select last_working_date from staff where id = v_staff) is not null
     or exists (select 1 from staff_exit where staff_id = v_staff) then
    raise exception 'FAIL G clear';
  end if;

  -- H. today or earlier: resigned at once
  v_j := set_staff_exit(v_staff, v_today, 'terminated', 'x');
  if v_j->>'status' <> 'resigned' or (select status from staff where id = v_staff) <> 'resigned' then
    raise exception 'FAIL H: %', v_j;
  end if;

  -- I. old bundle: direct status writes keep the date consistent
  update staff set status = 'active' where id = v_staff;
  if (select last_working_date from staff where id = v_staff) is not null
     or exists (select 1 from staff_exit where staff_id = v_staff) then
    raise exception 'FAIL I: direct reactivate left the date or the exit row';
  end if;
  update staff set status = 'resigned' where id = v_staff;
  if (select last_working_date from staff where id = v_staff) is distinct from v_today then
    raise exception 'FAIL I: direct resign did not stamp today';
  end if;

  -- J. row level security: the subject never reads their own exit record
  perform clear_staff_exit(v_staff);
  perform set_staff_exit(v_staff, v_today + 3, 'other', 'private note');
  perform set_config('role', 'authenticated', true);
  select count(*) into v_n from staff_exit where staff_id = v_staff;
  if v_n <> 1 then perform set_config('role', 'postgres', true); raise exception 'FAIL J: manager cannot read'; end if;
  perform pg_temp.act_as(v_staff);
  select count(*) into v_n from staff_exit;
  if v_n <> 0 then perform set_config('role', 'postgres', true); raise exception 'FAIL J: subject can read'; end if;
  perform pg_temp.act_as(v_sup);
  select count(*) into v_n from staff_exit;
  perform set_config('role', 'postgres', true);
  if v_n <> 0 then raise exception 'FAIL J: supervisor can read'; end if;
end $$;

select 'VERIFY OK' as result;
rollback;
