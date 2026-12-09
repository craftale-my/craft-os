-- VERIFY for migration-2026-12-09-ph-credit-remove.sql. Run on DEV only.
-- Always ends with an exception (that is the rollback); read its message.
do $$
declare
  v_today date := (now() at time zone 'Asia/Kuala_Lumpur')::date;
  v_day   date := v_today - 2;
  v_mgr uuid; v_sup uuid; v_staff uuid; v_branch uuid; v_hol uuid; v_credit uuid; v_used uuid;
  v_n int; v_pass int := 0; v_fail text := '';
begin
  select id into v_mgr from staff where rank = 'manager' and is_active is not false limit 1;
  select id into v_sup from staff where rank = 'supervisor' and coalesce(system_role, 'supervisor') = 'supervisor' and is_active is not false limit 1;
  select id, branch_id into v_staff, v_branch from staff
   where branch_id is not null and needs_schedule is not false and is_active is not false
     and status is distinct from 'resigned' limit 1;
  if v_mgr is null or v_sup is null or v_staff is null then
    raise exception 'VERIFY ABORT: need a manager, a supervisor and a rostered staff member';
  end if;

  delete from attendance where staff_id = v_staff and date = v_day;
  delete from public_holidays where date = v_day;
  insert into public_holidays (date, name) values (v_day, '[TEST] Holiday') returning id into v_hol;
  insert into public_holiday_branches values (v_hol, v_branch);
  insert into attendance (staff_id, date, clock_in, status)
    values (v_staff, v_day, v_day::timestamp at time zone 'Asia/Kuala_Lumpur' + interval '9 hours', 'present');
  perform grant_ph_credits();
  select id into v_credit from ph_replacements where staff_id = v_staff and public_holiday_id = v_hol;
  insert into ph_replacements (staff_id, expires_at, reason, status) values (v_staff, v_today + 30, '[TEST] used', 'used')
    returning id into v_used;

  perform set_config('role', 'authenticated', true);
  -- 1: a supervisor cannot remove
  perform set_config('request.jwt.claims', json_build_object('sub', v_sup, 'role', 'authenticated')::text, true);
  begin
    perform remove_ph_credit(v_credit, 'test');
    v_fail := v_fail || ' [1 supervisor removed a credit]';
  exception when insufficient_privilege then v_pass := v_pass + 1;
  end;
  perform set_config('request.jwt.claims', json_build_object('sub', v_mgr, 'role', 'authenticated')::text, true);
  -- 2: a reason is required
  begin
    perform remove_ph_credit(v_credit, '   ');
    v_fail := v_fail || ' [2 blank reason accepted]';
  exception when check_violation then v_pass := v_pass + 1;
  end;
  -- 3: a used credit cannot be removed
  begin
    perform remove_ph_credit(v_used, 'test');
    v_fail := v_fail || ' [3 used credit removed]';
  exception when sqlstate '22023' then v_pass := v_pass + 1;
  end;
  -- 4: a manager removes an available credit; who/when/why are kept
  perform remove_ph_credit(v_credit, '  Paid holiday pay instead  ');
  perform set_config('role', 'postgres', true);
  perform set_config('request.jwt.claims', '', true);
  if exists (select 1 from ph_replacements where id = v_credit and status = 'removed' and removed_by = v_mgr
              and removed_at is not null and removed_reason = 'Paid holiday pay instead') then
    v_pass := v_pass + 1;
  else v_fail := v_fail || ' [4 credit not marked removed]';
  end if;
  -- 5: the nightly job does not grant it again
  v_n := grant_ph_credits();
  if v_n = 0 and (select count(*) from ph_replacements where staff_id = v_staff and public_holiday_id = v_hol) = 1 then
    v_pass := v_pass + 1;
  else v_fail := v_fail || format(' [5 re-granted %s]', v_n);
  end if;
  -- 6: removing it twice is refused
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', v_mgr, 'role', 'authenticated')::text, true);
  begin
    perform remove_ph_credit(v_credit, 'again');
    v_fail := v_fail || ' [6 removed twice]';
  exception when sqlstate '22023' then v_pass := v_pass + 1;
  end;

  if v_fail = '' then raise exception 'VERIFY PASS %/6', v_pass;
  else raise exception 'VERIFY FAIL %/6:%', v_pass, v_fail;
  end if;
end $$;
