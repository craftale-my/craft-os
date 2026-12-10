-- Self-check for migration-2026-12-15-product-launch.sql. Run on craft-os-dev after it.
-- Uses the dev test logins (docs/dev-test-data.md). Everything is rolled back.
-- Success = a result row "VERIFY OK".
begin;

do $$
declare
  v_mgr uuid; v_sup uuid; v_staff uuid; v_staff2 uuid;
  v_slot uuid; v_slot2 uuid; v_idea uuid; v_idea2 uuid; v_launch uuid; v_launch2 uuid;
  v_round uuid; v_task uuid; v_other uuid; v_n int; v_txt text; v_date date; v_j jsonb;
  v_today date := (now() at time zone 'Asia/Kuala_Lumpur')::date;
begin
  select id into v_mgr    from staff where name = 'Test Manager Cheras';
  select id into v_sup    from staff where name = 'Test Supervisor Cheras';
  select id into v_staff  from staff where name = 'Test Staff Cheras';
  select id into v_staff2 from staff where name = 'Test Staff Puchong';
  if v_mgr is null or v_sup is null or v_staff is null or v_staff2 is null then
    raise exception 'STOP: needs the dev test logins';
  end if;

  perform set_config('role', 'authenticated', true);

  -- A. manager: slots every 42 days, twice is harmless
  perform set_config('request.jwt.claims', json_build_object('sub', v_mgr, 'role', 'authenticated')::text, true);
  if not has_launch_cap('manage_launches') then raise exception 'FAIL A: manager lacks manage_launches'; end if;
  select launch_generate_slots('2031-01-06', 3) into v_n;
  if v_n <> 3 then raise exception 'FAIL A: expected 3 slots, got %', v_n; end if;
  select launch_generate_slots('2031-01-06', 3) into v_n;
  if v_n <> 0 then raise exception 'FAIL A: slots were duplicated'; end if;
  select id into v_slot  from launch_slots where launch_date = '2031-01-06';
  select id into v_slot2 from launch_slots where launch_date = '2031-02-17';
  if v_slot2 is null then raise exception 'FAIL A: the second slot is not 42 days later'; end if;

  -- B. supervisor: may propose an idea, may not manage; status is not theirs to set
  perform set_config('request.jwt.claims', json_build_object('sub', v_sup, 'role', 'authenticated')::text, true);
  if has_launch_cap('manage_launches') then raise exception 'FAIL B: supervisor has manage_launches'; end if;
  insert into launch_ideas (title, category, status, proposed_by)
    values ('[VERIFY] Pandan burnt cheesecake', 'dessert', 'selected', v_mgr) returning id into v_idea;
  select status, proposed_by::text into v_txt, v_txt from launch_ideas where id = v_idea;
  if (select status from launch_ideas where id = v_idea) <> 'open' then raise exception 'FAIL B: a client chose the idea status'; end if;
  if (select proposed_by from launch_ideas where id = v_idea) <> v_sup then raise exception 'FAIL B: proposed_by not stamped'; end if;
  update launch_ideas set status = 'dropped' where id = v_idea;
  if (select status from launch_ideas where id = v_idea) <> 'open' then raise exception 'FAIL B: a non-manager dropped an idea'; end if;
  begin
    perform launch_select_idea(v_idea, v_slot, null, v_sup, v_mgr, v_mgr, null);
    raise exception 'FAIL B: supervisor selected an idea';
  exception when insufficient_privilege then null; end;
  begin
    perform launch_generate_slots('2032-01-05', 1);
    raise exception 'FAIL B: supervisor generated slots';
  exception when insufficient_privilege then null; end;

  -- C. manager selects the idea; approvers are required
  perform set_config('request.jwt.claims', json_build_object('sub', v_mgr, 'role', 'authenticated')::text, true);
  update launch_settings set concept_approver_id = null, testing_approver_id = null;
  begin
    perform launch_select_idea(v_idea, v_slot, null, v_sup, null, null, null);
    raise exception 'FAIL C: a launch without approvers was accepted';
  exception when invalid_parameter_value then null; end;
  select launch_select_idea(v_idea, v_slot, null, v_sup, v_mgr, v_sup, 'Agreed at the meeting') into v_launch;
  if (select stage from launches where id = v_launch) <> 'approval' then raise exception 'FAIL C: stage'; end if;
  if (select status from launch_ideas where id = v_idea) <> 'selected' then raise exception 'FAIL C: idea not selected'; end if;
  insert into launch_ideas (title, category) values ('[VERIFY] Yuzu soda', 'drink') returning id into v_idea2;
  begin
    perform launch_select_idea(v_idea2, v_slot, null, v_sup, v_mgr, v_sup, null);
    raise exception 'FAIL C: two products in one slot';
  exception when unique_violation then null; end;

  -- D. a plain table write cannot move a stage
  update launches set stage = 'live', launched_on = v_today, name = '[VERIFY] Renamed' where id = v_launch;
  if (select stage from launches where id = v_launch) <> 'approval' then raise exception 'FAIL D: stage moved by a table write'; end if;
  if (select name from launches where id = v_launch) <> '[VERIFY] Renamed' then raise exception 'FAIL D: the name was not saved'; end if;

  -- E. only the concept approver decides; a rejection frees the slot and the idea
  perform set_config('request.jwt.claims', json_build_object('sub', v_sup, 'role', 'authenticated')::text, true);
  begin
    perform launch_decide_concept(v_launch, true, null);
    raise exception 'FAIL E: someone else approved the concept';
  exception when insufficient_privilege then null; end;
  perform set_config('request.jwt.claims', json_build_object('sub', v_mgr, 'role', 'authenticated')::text, true);
  begin
    perform launch_decide_concept(v_launch, false, '  ');
    raise exception 'FAIL E: sent back without a reason';
  exception when invalid_parameter_value then null; end;
  perform launch_decide_concept(v_launch, false, 'Too close to the last dessert');
  if (select stage from launches where id = v_launch) <> 'cancelled' then raise exception 'FAIL E: not cancelled'; end if;
  if (select status from launch_ideas where id = v_idea) <> 'open' then raise exception 'FAIL E: idea not reopened'; end if;
  select launch_select_idea(v_idea, v_slot, null, v_sup, v_mgr, v_sup, null) into v_launch2;
  perform launch_decide_concept(v_launch2, true, null);
  if (select stage from launches where id = v_launch2) <> 'development' then raise exception 'FAIL E: not in development'; end if;
  -- (a notification is readable only by its recipient)
  perform set_config('request.jwt.claims', json_build_object('sub', v_sup, 'role', 'authenticated')::text, true);
  select count(*) into v_n from notifications where event_type = 'launch_concept_decided';
  if v_n <> 2 then raise exception 'FAIL E: the lead was not told (%).', v_n; end if;
  perform set_config('request.jwt.claims', json_build_object('sub', v_mgr, 'role', 'authenticated')::text, true);

  -- F. testing rounds: one pending at a time; only the testing approver decides
  select launch_add_test_round(v_launch2, 'First try') into v_round;
  begin
    perform launch_add_test_round(v_launch2, 'Second try');
    raise exception 'FAIL F: two pending rounds';
  exception when invalid_parameter_value then null; end;
  begin
    perform launch_decide_test(v_round, true, null);
    raise exception 'FAIL F: someone else passed the testing';
  exception when insufficient_privilege then null; end;
  perform set_config('request.jwt.claims', json_build_object('sub', v_sup, 'role', 'authenticated')::text, true);
  begin
    perform launch_decide_test(v_round, false, null);
    raise exception 'FAIL F: not passed without feedback';
  exception when invalid_parameter_value then null; end;
  perform launch_decide_test(v_round, false, 'Too sweet');
  if (select stage from launches where id = v_launch2) <> 'development' then raise exception 'FAIL F: a failed round moved the stage'; end if;
  select launch_add_test_round(v_launch2, 'Less sugar') into v_round;
  if (select round_no from launch_test_rounds where id = v_round) <> 2 then raise exception 'FAIL F: round number'; end if;
  perform launch_decide_test(v_round, true, null);
  if (select stage from launches where id = v_launch2) <> 'preparation' then raise exception 'FAIL F: not in preparation'; end if;

  -- G. tasks came from the template, due dates counted back from the slot
  select count(*) into v_n from launch_tasks where launch_id = v_launch2;
  if v_n <> (select count(*) from launch_task_templates where is_active) or v_n = 0 then
    raise exception 'FAIL G: % tasks generated', v_n;
  end if;
  select t.id, t.due_date into v_task, v_date from launch_tasks t where t.launch_id = v_launch2 and t.title = 'Poster';
  if v_date <> date '2031-01-06' - (select days_before from launch_task_templates where title = 'Poster') then
    raise exception 'FAIL G: Poster due %', v_date;
  end if;
  select id into v_other from launch_tasks where launch_id = v_launch2 and title = 'Product photo';
  update launch_tasks set assigned_to = v_staff where id = v_task;

  -- H. frontline assignee: sees only their own task, nothing of the launch tables
  perform set_config('request.jwt.claims', json_build_object('sub', v_staff, 'role', 'authenticated')::text, true);
  select count(*) into v_n from notifications where event_type = 'launch_task_assigned';
  if v_n <> 1 then raise exception 'FAIL H: the assignee was not told'; end if;
  select count(*) into v_n from launches;              if v_n <> 0 then raise exception 'FAIL H: staff reads launches'; end if;
  select count(*) into v_n from launch_ideas;          if v_n <> 0 then raise exception 'FAIL H: staff reads ideas'; end if;
  select count(*) into v_n from launch_slots;          if v_n <> 0 then raise exception 'FAIL H: staff reads slots'; end if;
  select count(*) into v_n from launch_test_rounds;    if v_n <> 0 then raise exception 'FAIL H: staff reads testing rounds'; end if;
  select count(*) into v_n from launch_tasks;          if v_n <> 1 then raise exception 'FAIL H: staff sees % tasks', v_n; end if;
  select count(*) into v_n from my_launch_tasks();     if v_n <> 1 then raise exception 'FAIL H: my_launch_tasks gave %', v_n; end if;
  if (select launch_name from my_launch_tasks()) <> (select name from launches where id = v_launch2) then
    null; -- launches is hidden from this caller; the name came from the RPC, which is the point
  end if;
  if (select launch_name from my_launch_tasks()) is null then raise exception 'FAIL H: no launch name for the assignee'; end if;
  update launch_tasks set title = '[VERIFY] hacked' where id = v_task;
  get diagnostics v_n = row_count;
  if v_n <> 0 then raise exception 'FAIL H: staff edited a task row'; end if;
  begin
    perform launch_task_set_done(v_other, true);
    raise exception 'FAIL H: staff ticked someone else''s task';
  exception when insufficient_privilege then null; end;
  perform launch_task_set_done(v_task, true);
  insert into launch_task_comments (task_id, comment, staff_id) values (v_task, 'Printed', v_mgr);
  begin
    insert into launch_task_comments (task_id, comment) values (v_other, 'Not mine');
    raise exception 'FAIL H: staff commented on someone else''s task';
  exception when insufficient_privilege then null; end;
  insert into launch_files (owner_kind, owner_id, storage_path, file_name)
    values ('task', v_task, 'task/' || v_task || '/a.jpg', 'a.jpg');
  begin
    insert into launch_files (owner_kind, owner_id, storage_path) values ('idea', v_idea, 'idea/' || v_idea || '/a.jpg');
    raise exception 'FAIL H: staff attached a file to an idea';
  exception when insufficient_privilege then null; end;
  if not launch_can_touch_path('task/' || v_task || '/a.jpg') then raise exception 'FAIL H: own task file path refused'; end if;
  if launch_can_touch_path('task/' || v_other || '/a.jpg') then raise exception 'FAIL H: another task''s file path allowed'; end if;
  if launch_can_touch_path('idea/' || v_idea || '/a.jpg') then raise exception 'FAIL H: idea file path allowed'; end if;
  if launch_can_touch_path('../x') then raise exception 'FAIL H: junk path allowed'; end if;

  -- another frontline member sees nothing at all
  perform set_config('request.jwt.claims', json_build_object('sub', v_staff2, 'role', 'authenticated')::text, true);
  select count(*) into v_n from launch_tasks;      if v_n <> 0 then raise exception 'FAIL H: other staff reads tasks'; end if;
  select count(*) into v_n from launch_task_comments; if v_n <> 0 then raise exception 'FAIL H: other staff reads comments'; end if;
  select count(*) into v_n from launch_files;      if v_n <> 0 then raise exception 'FAIL H: other staff reads files'; end if;

  -- I. the server stamped the tick and the comment
  perform set_config('request.jwt.claims', json_build_object('sub', v_mgr, 'role', 'authenticated')::text, true);
  if (select done_by from launch_tasks where id = v_task) <> v_staff then raise exception 'FAIL I: done_by'; end if;
  if (select staff_id from launch_task_comments where task_id = v_task) <> v_staff then raise exception 'FAIL I: comment author'; end if;

  -- J. moving the slot shifts open tasks only
  perform launch_move_slot(v_slot, '2031-01-13', true);
  if (select due_date from launch_tasks where id = v_task) <> v_date then raise exception 'FAIL J: a finished task moved'; end if;
  if (select due_date from launch_tasks where id = v_other)
       <> date '2031-01-13' - (select days_before from launch_task_templates where title = 'Product photo') then
    raise exception 'FAIL J: an open task did not move';
  end if;
  begin
    perform launch_move_slot(v_slot, '2031-02-17', false);
    raise exception 'FAIL J: two slots on one date';
  exception when unique_violation then null; end;

  -- K. go live (lead may; not in the future), review, extend, close
  perform set_config('request.jwt.claims', json_build_object('sub', v_sup, 'role', 'authenticated')::text, true);
  begin
    perform launch_go_live(v_launch2, v_today + 1);
    raise exception 'FAIL K: went live in the future';
  exception when invalid_parameter_value then null; end;
  perform launch_go_live(v_launch2, v_today - 42);
  if (select review_due_on from launches where id = v_launch2) <> v_today then raise exception 'FAIL K: review date'; end if;
  insert into launch_reviews (launch_id, qty_sold, revenue_sen, decision, decided_by)
    values (v_launch2, 120, 180000, 'permanent', v_sup);
  if (select decision from launch_reviews where launch_id = v_launch2) is not null then
    raise exception 'FAIL K: a table write recorded the decision';
  end if;
  begin
    perform launch_close(v_launch2, 'permanent');
    raise exception 'FAIL K: the lead closed the launch';
  exception when insufficient_privilege then null; end;
  begin
    insert into launch_review_costs (launch_id, cost_sen) values (v_launch2, 1);
    raise exception 'FAIL K: a non-manager wrote the cost';
  exception when insufficient_privilege then null; end;

  -- the daily job (run as the database owner, as cron does)
  perform set_config('role', 'postgres', true);
  perform set_config('request.jwt.claims', '', true);
  update launch_tasks set due_date = v_today - 1 where id = v_other;
  select launch_daily() into v_j;
  if (v_j->>'reviews')::int < 1 then raise exception 'FAIL K: the daily job moved nothing to review (%)', v_j; end if;
  if (select stage from launches where id = v_launch2) <> 'review' then raise exception 'FAIL K: not in review'; end if;
  select count(*) into v_n from notifications where event_type = 'launch_review_due' and recipient_id in (v_mgr, v_sup);
  if v_n <> 2 then raise exception 'FAIL K: review reminders %', v_n; end if;
  select launch_daily() into v_j;
  if (v_j->>'reviews')::int <> 0 then raise exception 'FAIL K: the daily job repeated itself'; end if;

  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', v_mgr, 'role', 'authenticated')::text, true);
  perform launch_close(v_launch2, 'extend', 14);
  if (select stage from launches where id = v_launch2) <> 'live' then raise exception 'FAIL K: extend did not keep it live'; end if;
  if (select review_due_on from launches where id = v_launch2) <> v_today + 14 then raise exception 'FAIL K: extend date'; end if;
  perform launch_close(v_launch2, 'permanent');
  if (select stage from launches where id = v_launch2) <> 'closed' then raise exception 'FAIL K: not closed'; end if;
  if (select decided_by from launch_reviews where launch_id = v_launch2) <> v_mgr then raise exception 'FAIL K: decided_by'; end if;
  if (select qty_sold from launch_reviews where launch_id = v_launch2) <> 120 then raise exception 'FAIL K: the report was lost on close'; end if;

  -- L. sales need a linked POS item
  begin
    perform launch_sales(v_launch2);
    raise exception 'FAIL L: sales without a POS item';
  exception when invalid_parameter_value then null; end;
  update launches set menu_product_id = (select id from menu_products order by created_at limit 1) where id = v_launch2;
  select launch_sales(v_launch2) into v_j;
  if not (v_j ? 'qty' and v_j ? 'revenueSen' and v_j ? 'costSen') then raise exception 'FAIL L: sales shape %', v_j; end if;
  perform set_config('request.jwt.claims', json_build_object('sub', v_sup, 'role', 'authenticated')::text, true);
  select launch_sales(v_launch2) into v_j;
  if v_j->>'costSen' is not null then raise exception 'FAIL L: a non-manager got the cost'; end if;

  -- M. anon gets nothing
  if has_table_privilege('anon', 'launches', 'select') or has_table_privilege('anon', 'launch_tasks', 'select') then
    raise exception 'FAIL M: anon can read';
  end if;
  if has_function_privilege('anon', 'my_launch_tasks()', 'execute')
     or has_function_privilege('authenticated', 'launch_daily()', 'execute')
     or has_function_privilege('authenticated', 'launch_notify(uuid,text,text,text,text)', 'execute') then
    raise exception 'FAIL M: a function is too open';
  end if;
end $$;

select 'VERIFY OK' as result;
rollback;
