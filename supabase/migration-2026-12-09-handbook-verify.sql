-- Self-check for migration-2026-12-09-handbook.sql. Run on craft-os-dev after it.
-- Uses the dev test logins (docs/dev-test-data.md). Everything is rolled back.
-- Success = a result row "VERIFY OK".
begin;

do $$
declare
  v_owner uuid; v_mgr uuid; v_sup uuid; v_staff uuid;
  v_cat uuid; v_all uuid; v_mgronly uuid; v_draft uuid;
  v_n int; v_by uuid;
begin
  select id into v_owner from staff where system_role = 'owner' and is_active order by created_at limit 1;
  select id into v_mgr   from staff where name = 'Test Manager Cheras';
  select id into v_sup   from staff where name = 'Test Supervisor Cheras';
  select id into v_staff from staff where name = 'Test Staff Cheras';
  if v_owner is null or v_mgr is null or v_sup is null or v_staff is null then
    raise exception 'STOP: needs the dev test logins';
  end if;

  -- A. seed categories are there
  select count(*) into v_n from handbook_categories where name in ('Outlet Compliance', 'HR');
  if v_n <> 2 then raise exception 'FAIL A: starting categories missing (%)', v_n; end if;

  -- From here on, act through RLS as a signed-in user.
  perform set_config('role', 'authenticated', true);

  -- B. owner writes
  perform set_config('request.jwt.claims', json_build_object('sub', v_owner, 'role', 'authenticated')::text, true);
  if not has_handbook_cap('manage_handbook') then raise exception 'FAIL B: owner lacks manage_handbook'; end if;
  insert into handbook_categories (name, sort_order) values ('[VERIFY] Cat', 99) returning id into v_cat;
  insert into handbook_articles (category_id, title_en, body_en, audience, status, created_by)
    values (v_cat, '[VERIFY] all',      '<p>a</p>', 'all',      'published', v_staff) returning id into v_all;
  insert into handbook_articles (category_id, title_en, body_en, audience, status)
    values (v_cat, '[VERIFY] managers', '<p>m</p>', 'managers', 'published') returning id into v_mgronly;
  insert into handbook_articles (category_id, title_en, body_en, audience, status)
    values (v_cat, '[VERIFY] draft',    '<p>d</p>', 'all',      'draft') returning id into v_draft;
  select created_by into v_by from handbook_articles where id = v_all;
  if v_by is distinct from v_owner then raise exception 'FAIL B: created_by not stamped by the server'; end if;
  select count(*) into v_n from handbook_articles where category_id = v_cat;
  if v_n <> 3 then raise exception 'FAIL B: owner sees % of 3', v_n; end if;

  -- C. staff: published + all only; no writes
  perform set_config('request.jwt.claims', json_build_object('sub', v_staff, 'role', 'authenticated')::text, true);
  select count(*) into v_n from handbook_articles where category_id = v_cat;
  if v_n <> 1 then raise exception 'FAIL C: staff sees % (expected 1)', v_n; end if;
  if not exists (select 1 from handbook_articles where id = v_all) then raise exception 'FAIL C: staff cannot read the all-staff article'; end if;
  select count(*) into v_n from handbook_categories where id = v_cat;
  if v_n <> 1 then raise exception 'FAIL C: staff cannot read categories'; end if;
  begin
    insert into handbook_articles (category_id, title_en) values (v_cat, '[VERIFY] by staff');
    raise exception 'FAIL C: staff inserted an article';
  exception when insufficient_privilege then null;
  end;
  update handbook_articles set title_en = '[VERIFY] hacked' where id = v_all;
  get diagnostics v_n = row_count;
  if v_n <> 0 then raise exception 'FAIL C: staff updated an article'; end if;
  delete from handbook_articles where id = v_all;
  get diagnostics v_n = row_count;
  if v_n <> 0 then raise exception 'FAIL C: staff deleted an article'; end if;
  begin
    insert into handbook_categories (name) values ('[VERIFY] by staff');
    raise exception 'FAIL C: staff inserted a category';
  exception when insufficient_privilege then null;
  end;

  -- D. supervisor and manager: published, both audiences; no drafts; no writes
  perform set_config('request.jwt.claims', json_build_object('sub', v_sup, 'role', 'authenticated')::text, true);
  select count(*) into v_n from handbook_articles where category_id = v_cat;
  if v_n <> 2 then raise exception 'FAIL D: supervisor sees % (expected 2)', v_n; end if;
  perform set_config('request.jwt.claims', json_build_object('sub', v_mgr, 'role', 'authenticated')::text, true);
  select count(*) into v_n from handbook_articles where category_id = v_cat;
  if v_n <> 2 then raise exception 'FAIL D: manager sees % (expected 2)', v_n; end if;
  if has_handbook_cap('manage_handbook') then raise exception 'FAIL D: manager has manage_handbook by default'; end if;
  update handbook_articles set status = 'draft' where id = v_all;
  get diagnostics v_n = row_count;
  if v_n <> 0 then raise exception 'FAIL D: manager updated an article'; end if;

  -- E. the owner's override in system_role_permissions wins
  perform set_config('role', 'postgres', true);
  update system_role_permissions
     set permissions = permissions || '{"manage_handbook": true}'::jsonb
   where system_role = 'manager';
  perform set_config('role', 'authenticated', true);
  select count(*) into v_n from handbook_articles where category_id = v_cat;
  if v_n <> 3 then raise exception 'FAIL E: manager with the override sees % (expected 3)', v_n; end if;
  update handbook_articles set title_zh = '[VERIFY] 已改' where id = v_draft;
  get diagnostics v_n = row_count;
  if v_n <> 1 then raise exception 'FAIL E: manager with the override could not edit'; end if;
  select updated_by into v_by from handbook_articles where id = v_draft;
  if v_by is distinct from v_mgr then raise exception 'FAIL E: updated_by not stamped'; end if;

  -- F. a category with articles cannot be deleted; nobody signed in reads nothing
  perform set_config('request.jwt.claims', json_build_object('sub', v_owner, 'role', 'authenticated')::text, true);
  begin
    delete from handbook_categories where id = v_cat;
    raise exception 'FAIL F: category with articles was deleted';
  exception when foreign_key_violation then null;
  end;
  begin
    insert into handbook_articles (category_id, title_en, audience) values (v_cat, '[VERIFY] bad', 'everyone');
    raise exception 'FAIL F: bad audience accepted';
  exception when check_violation then null;
  end;
  begin
    insert into handbook_articles (category_id, body_zh) values (v_cat, '<p>no title in either language</p>');
    raise exception 'FAIL F: article with no title accepted';
  exception when check_violation then null;
  end;
  insert into handbook_articles (category_id, title_zh) values (v_cat, '[VERIFY] 只有中文');
  perform set_config('request.jwt.claims', '', true);
  select count(*) into v_n from handbook_articles;
  if v_n <> 0 then raise exception 'FAIL F: signed-out caller reads % articles', v_n; end if;
  select count(*) into v_n from handbook_categories;
  if v_n <> 0 then raise exception 'FAIL F: signed-out caller reads % categories', v_n; end if;

  perform set_config('role', 'postgres', true);
  if has_table_privilege('anon', 'handbook_articles', 'select')
     or has_table_privilege('anon', 'handbook_categories', 'select') then
    raise exception 'FAIL F: anon has table grants';
  end if;
end $$;

select 'VERIFY OK' as result;
rollback;
