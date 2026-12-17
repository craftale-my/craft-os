-- ============================================================================
-- Product Launch: a slot every 6 weeks, an idea pool, two approval gates,
-- testing rounds, preparation tasks from a template, and a review report.
-- Spec: docs/superpowers/specs/2026-12-11-product-launch-design.md
-- Runs after migration-2026-08-14-tasks-projects.sql (has_task_cap) and the
-- POS / menu-costing migrations (bills, order_items, menu_variant_recipe_lines).
-- Safe to run twice.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- Who may do what
-- ---------------------------------------------------------------------------
create or replace function launch_staff_can_manage(p_staff uuid) returns boolean
language sql security definer stable set search_path = public, pg_temp as $$
  select coalesce((
    select coalesce(
      (select (srp.permissions ->> 'manage_launches')::boolean
         from system_role_permissions srp
        where srp.system_role = s.system_role),
      s.system_role in ('owner','admin','manager'))
    from staff s
    where s.id = p_staff and s.is_active and s.status = 'active'
  ), false)
$$;

create or replace function has_launch_cap(p_cap text) returns boolean
language sql security definer stable set search_path = public, pg_temp as $$
  select case p_cap when 'manage_launches' then launch_staff_can_manage(auth.uid()) else false end
$$;

-- Management: anyone who sees the team area. They read the whole module.
create or replace function launch_is_member() returns boolean
language sql security definer stable set search_path = public, pg_temp as $$
  select exists (select 1 from staff s where s.id = auth.uid() and s.is_active and s.status = 'active')
     and has_task_cap('view_team')
$$;

create or replace function launch_is_live_staff() returns boolean
language sql security definer stable set search_path = public, pg_temp as $$
  select exists (select 1 from staff s where s.id = auth.uid() and s.is_active and s.status = 'active')
$$;

-- True inside this module's own RPCs. The guard triggers below let only those
-- change a stage or a decision. PostgREST exposes no way to set it from a browser.
create or replace function launch_in_rpc() returns boolean
language sql stable as $$
  select coalesce(current_setting('launch.rpc', true), '') = '1'
$$;

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------
create table if not exists launch_settings (
  id                  boolean primary key default true check (id),
  concept_approver_id uuid references staff(id) on delete set null,
  testing_approver_id uuid references staff(id) on delete set null,
  updated_at          timestamptz not null default now()
);
insert into launch_settings (id) values (true) on conflict (id) do nothing;

create table if not exists launch_slots (
  id          uuid primary key default gen_random_uuid(),
  launch_date date not null unique,
  note        text,
  created_by  uuid references staff(id) on delete set null,
  created_at  timestamptz not null default now()
);

create table if not exists launch_ideas (
  id          uuid primary key default gen_random_uuid(),
  title       text not null check (length(btrim(title)) > 0),
  category    text not null check (category in ('dessert','drink','food')),
  notes       text,
  status      text not null default 'open' check (status in ('open','selected','dropped')),
  proposed_by uuid references staff(id) on delete set null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index if not exists launch_ideas_status_idx on launch_ideas (status, created_at desc);

create table if not exists launches (
  id                  uuid primary key default gen_random_uuid(),
  slot_id             uuid not null references launch_slots(id) on delete restrict,
  idea_id             uuid references launch_ideas(id) on delete set null,
  name                text not null check (length(btrim(name)) > 0),
  category            text not null check (category in ('dessert','drink','food')),
  stage               text not null default 'approval'
                      check (stage in ('approval','development','preparation','live','review','closed','cancelled')),
  discussion_notes    text,
  lead_id             uuid references staff(id) on delete set null,
  concept_approver_id uuid references staff(id) on delete set null,
  testing_approver_id uuid references staff(id) on delete set null,
  concept_decided_by  uuid references staff(id) on delete set null,
  concept_decided_at  timestamptz,
  concept_note        text,
  testing_approved_at timestamptz,
  launched_on         date,
  review_due_on       date,
  closed_at           timestamptz,
  menu_product_id     uuid references menu_products(id) on delete set null,
  created_by          uuid references staff(id) on delete set null,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);
-- One product per slot; a rejected one frees the slot.
create unique index if not exists launches_slot_active_idx on launches (slot_id) where stage <> 'cancelled';
create index if not exists launches_stage_idx on launches (stage);

create table if not exists launch_test_rounds (
  id          uuid primary key default gen_random_uuid(),
  launch_id   uuid not null references launches(id) on delete cascade,
  round_no    int  not null,
  notes       text,
  result      text not null default 'pending' check (result in ('pending','passed','failed')),
  feedback    text,
  decided_by  uuid references staff(id) on delete set null,
  decided_at  timestamptz,
  created_by  uuid references staff(id) on delete set null,
  created_at  timestamptz not null default now(),
  unique (launch_id, round_no)
);

create table if not exists launch_task_templates (
  id                  uuid primary key default gen_random_uuid(),
  team                text not null check (team in ('operation','marketing')),
  title               text not null check (length(btrim(title)) > 0),
  days_before         int  not null default 7 check (days_before between 0 and 120),
  default_assignee_id uuid references staff(id) on delete set null,
  position            int  not null default 0,
  is_active           boolean not null default true,
  created_at          timestamptz not null default now()
);

create table if not exists launch_tasks (
  id                  uuid primary key default gen_random_uuid(),
  launch_id           uuid not null references launches(id) on delete cascade,
  team                text not null check (team in ('operation','marketing')),
  title               text not null check (length(btrim(title)) > 0),
  notes               text,
  assigned_to         uuid references staff(id) on delete set null,
  due_date            date,
  done                boolean not null default false,
  done_at             timestamptz,
  done_by             uuid references staff(id) on delete set null,
  position            int not null default 0,
  overdue_notified_at timestamptz,
  created_by          uuid references staff(id) on delete set null,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);
create index if not exists launch_tasks_launch_idx   on launch_tasks (launch_id, team, position);
create index if not exists launch_tasks_assignee_idx on launch_tasks (assigned_to) where not done;

create table if not exists launch_task_comments (
  id         uuid primary key default gen_random_uuid(),
  task_id    uuid not null references launch_tasks(id) on delete cascade,
  staff_id   uuid references staff(id) on delete set null,
  comment    text not null check (length(btrim(comment)) > 0),
  created_at timestamptz not null default now()
);
create index if not exists launch_task_comments_task_idx on launch_task_comments (task_id, created_at);

-- A file belongs to an idea, a testing round, a task or a review. No FK on
-- owner_id (four possible parents); the storage path repeats kind and owner.
create table if not exists launch_files (
  id           uuid primary key default gen_random_uuid(),
  owner_kind   text not null check (owner_kind in ('idea','test_round','task','review')),
  owner_id     uuid not null,
  storage_path text not null unique,
  file_name    text,
  mime_type    text,
  size_bytes   bigint,
  uploaded_by  uuid references staff(id) on delete set null,
  created_at   timestamptz not null default now(),
  constraint launch_files_path_chk check (storage_path like owner_kind || '/' || owner_id::text || '/%')
);
create index if not exists launch_files_owner_idx on launch_files (owner_kind, owner_id, created_at);

create table if not exists launch_reviews (
  launch_id         uuid primary key references launches(id) on delete cascade,
  qty_sold          int    check (qty_sold is null or qty_sold >= 0),
  revenue_sen       bigint check (revenue_sen is null or revenue_sen >= 0),
  sales_source      text not null default 'manual' check (sales_source in ('manual','pos')),
  sales_from        date,
  sales_to          date,
  pulled_at         timestamptz,
  customer_feedback text,
  issues            text,
  conclusion        text,
  decision          text check (decision in ('permanent','retire','extend')),
  decided_by        uuid references staff(id) on delete set null,
  decided_at        timestamptz,
  updated_by        uuid references staff(id) on delete set null,
  updated_at        timestamptz not null default now()
);

-- Cost is kept apart so that only launch managers can read it.
create table if not exists launch_review_costs (
  launch_id  uuid primary key references launches(id) on delete cascade,
  cost_sen   bigint check (cost_sen is null or cost_sen >= 0),
  updated_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Triggers: the server stamps who and when, and keeps stages out of reach of
-- a plain table write.
-- ---------------------------------------------------------------------------
create or replace function launch_ideas_guard() returns trigger
language plpgsql set search_path = public, pg_temp as $$
begin
  if tg_op = 'INSERT' then
    new.proposed_by := coalesce(auth.uid(), new.proposed_by);
    new.created_at  := now();
    new.updated_at  := now();
    if not launch_in_rpc() then new.status := 'open'; end if;
  else
    new.proposed_by := old.proposed_by;
    new.created_at  := old.created_at;
    new.updated_at  := now();
    -- 'selected' is set and cleared only by choosing / rejecting a launch.
    if not launch_in_rpc() and new.status is distinct from old.status then
      if old.status = 'selected' or new.status = 'selected' or not has_launch_cap('manage_launches') then
        new.status := old.status;
      end if;
    end if;
  end if;
  return new;
end $$;
drop trigger if exists launch_ideas_guard_trg on launch_ideas;
create trigger launch_ideas_guard_trg before insert or update on launch_ideas
  for each row execute function launch_ideas_guard();

create or replace function launches_guard() returns trigger
language plpgsql set search_path = public, pg_temp as $$
begin
  new.updated_at := now();
  if launch_in_rpc() then return new; end if;
  -- Plain edits: name, category, notes, the POS product — and, for a launch
  -- manager, the lead and the approvers. Everything else belongs to the RPCs.
  new.slot_id             := old.slot_id;
  new.idea_id             := old.idea_id;
  new.stage               := old.stage;
  new.concept_decided_by  := old.concept_decided_by;
  new.concept_decided_at  := old.concept_decided_at;
  new.concept_note        := old.concept_note;
  new.testing_approved_at := old.testing_approved_at;
  new.launched_on         := old.launched_on;
  new.review_due_on       := old.review_due_on;
  new.closed_at           := old.closed_at;
  new.created_by          := old.created_by;
  new.created_at          := old.created_at;
  if not has_launch_cap('manage_launches') then
    new.lead_id             := old.lead_id;
    new.concept_approver_id := old.concept_approver_id;
    new.testing_approver_id := old.testing_approver_id;
  end if;
  return new;
end $$;
drop trigger if exists launches_guard_trg on launches;
create trigger launches_guard_trg before update on launches
  for each row execute function launches_guard();

create or replace function launch_tasks_stamp() returns trigger
language plpgsql set search_path = public, pg_temp as $$
begin
  if tg_op = 'INSERT' then
    new.created_by := coalesce(auth.uid(), new.created_by);
    new.created_at := now();
    new.updated_at := now();
    if new.done then
      new.done_at := now(); new.done_by := auth.uid();
    else
      new.done_at := null; new.done_by := null;
    end if;
    new.overdue_notified_at := null;
  else
    new.launch_id  := old.launch_id;
    new.created_by := old.created_by;
    new.created_at := old.created_at;
    new.updated_at := now();
    if new.done is distinct from old.done then
      if new.done then
        new.done_at := now(); new.done_by := auth.uid();
      else
        new.done_at := null; new.done_by := null;
      end if;
    else
      new.done_at := old.done_at; new.done_by := old.done_by;
    end if;
    -- A new due date earns a fresh overdue reminder.
    if new.due_date is distinct from old.due_date then
      new.overdue_notified_at := null;
    elsif not launch_in_rpc() then
      new.overdue_notified_at := old.overdue_notified_at;
    end if;
  end if;
  return new;
end $$;
drop trigger if exists launch_tasks_stamp_trg on launch_tasks;
create trigger launch_tasks_stamp_trg before insert or update on launch_tasks
  for each row execute function launch_tasks_stamp();

create or replace function launch_rows_stamp() returns trigger
language plpgsql set search_path = public, pg_temp as $$
begin
  if tg_table_name = 'launch_task_comments' then
    new.staff_id := coalesce(auth.uid(), new.staff_id); new.created_at := now();
  elsif tg_table_name = 'launch_files' then
    new.uploaded_by := coalesce(auth.uid(), new.uploaded_by); new.created_at := now();
  elsif tg_table_name = 'launch_slots' then
    new.created_by := coalesce(auth.uid(), new.created_by); new.created_at := now();
  end if;
  return new;
end $$;
drop trigger if exists launch_task_comments_stamp_trg on launch_task_comments;
create trigger launch_task_comments_stamp_trg before insert on launch_task_comments
  for each row execute function launch_rows_stamp();
drop trigger if exists launch_files_stamp_trg on launch_files;
create trigger launch_files_stamp_trg before insert on launch_files
  for each row execute function launch_rows_stamp();
drop trigger if exists launch_slots_stamp_trg on launch_slots;
create trigger launch_slots_stamp_trg before insert on launch_slots
  for each row execute function launch_rows_stamp();

create or replace function launch_reviews_guard() returns trigger
language plpgsql set search_path = public, pg_temp as $$
begin
  new.updated_at := now();
  new.updated_by := coalesce(auth.uid(), new.updated_by);
  if not launch_in_rpc() then
    if tg_op = 'INSERT' then
      new.decision := null; new.decided_by := null; new.decided_at := null;
    else
      new.decision := old.decision; new.decided_by := old.decided_by; new.decided_at := old.decided_at;
    end if;
  end if;
  return new;
end $$;
drop trigger if exists launch_reviews_guard_trg on launch_reviews;
create trigger launch_reviews_guard_trg before insert or update on launch_reviews
  for each row execute function launch_reviews_guard();

-- ---------------------------------------------------------------------------
-- Notifications
-- ---------------------------------------------------------------------------
create or replace function launch_notify(p_recipient uuid, p_event text, p_title text, p_body text, p_link text)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if p_recipient is null or p_recipient is not distinct from auth.uid() then return; end if;
  insert into notifications (recipient_id, event_type, title, body, link)
  select s.id, p_event, p_title, p_body, p_link
    from staff s where s.id = p_recipient and s.is_active and s.status = 'active';
end $$;
revoke execute on function launch_notify(uuid, text, text, text, text) from public, anon, authenticated;

-- A task tells its new assignee.
create or replace function launch_tasks_notify_assignee() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_name text;
begin
  if new.assigned_to is null or new.done then return new; end if;
  if tg_op = 'UPDATE' and new.assigned_to is not distinct from old.assigned_to then return new; end if;
  select name into v_name from launches where id = new.launch_id;
  perform launch_notify(new.assigned_to, 'launch_task_assigned',
    'New launch task: ' || new.title,
    v_name || case when new.due_date is not null then ' · due ' || to_char(new.due_date, 'DD Mon') else '' end,
    '/launches/my-tasks');
  return new;
end $$;
drop trigger if exists launch_tasks_notify_assignee_trg on launch_tasks;
create trigger launch_tasks_notify_assignee_trg after insert or update of assigned_to on launch_tasks
  for each row execute function launch_tasks_notify_assignee();

-- ---------------------------------------------------------------------------
-- Row level security
-- ---------------------------------------------------------------------------
create or replace function launch_can_see_task(p_task uuid) returns boolean
language sql security definer stable set search_path = public, pg_temp as $$
  select launch_is_member()
      or (launch_is_live_staff()
          and exists (select 1 from launch_tasks t where t.id = p_task and t.assigned_to = auth.uid()))
$$;

create or replace function launch_is_lead(p_launch uuid) returns boolean
language sql security definer stable set search_path = public, pg_temp as $$
  select launch_is_member()
     and exists (select 1 from launches l where l.id = p_launch and l.lead_id = auth.uid())
$$;

-- Storage objects are named <kind>/<owner uuid>/<file>.
create or replace function launch_can_touch_path(p_name text) returns boolean
language plpgsql security definer stable set search_path = public, pg_temp as $$
declare
  v_kind  text := split_part(p_name, '/', 1);
  v_owner text := split_part(p_name, '/', 2);
begin
  if v_kind not in ('idea','test_round','task','review') then return false; end if;
  if v_owner !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then return false; end if;
  if launch_is_member() then return true; end if;
  return v_kind = 'task' and launch_can_see_task(v_owner::uuid);
end $$;

do $$
declare t text;
begin
  foreach t in array array['launch_settings','launch_slots','launch_ideas','launches','launch_test_rounds',
                           'launch_task_templates','launch_tasks','launch_task_comments','launch_files',
                           'launch_reviews','launch_review_costs'] loop
    execute format('alter table %I enable row level security', t);
    execute format('revoke all on %I from anon', t);
    execute format('grant select, insert, update, delete on %I to authenticated', t);
  end loop;
end $$;

-- settings
drop policy if exists launch_settings_select on launch_settings;
create policy launch_settings_select on launch_settings for select to authenticated using (launch_is_member());
drop policy if exists launch_settings_update on launch_settings;
create policy launch_settings_update on launch_settings for update to authenticated
  using (has_launch_cap('manage_launches')) with check (has_launch_cap('manage_launches'));

-- slots
drop policy if exists launch_slots_select on launch_slots;
create policy launch_slots_select on launch_slots for select to authenticated using (launch_is_member());
drop policy if exists launch_slots_insert on launch_slots;
create policy launch_slots_insert on launch_slots for insert to authenticated with check (has_launch_cap('manage_launches'));
drop policy if exists launch_slots_update on launch_slots;
create policy launch_slots_update on launch_slots for update to authenticated
  using (has_launch_cap('manage_launches')) with check (has_launch_cap('manage_launches'));
drop policy if exists launch_slots_delete on launch_slots;
create policy launch_slots_delete on launch_slots for delete to authenticated using (has_launch_cap('manage_launches'));

-- ideas
drop policy if exists launch_ideas_select on launch_ideas;
create policy launch_ideas_select on launch_ideas for select to authenticated using (launch_is_member());
drop policy if exists launch_ideas_insert on launch_ideas;
create policy launch_ideas_insert on launch_ideas for insert to authenticated with check (launch_is_member());
drop policy if exists launch_ideas_update on launch_ideas;
create policy launch_ideas_update on launch_ideas for update to authenticated
  using (launch_is_member() and (has_launch_cap('manage_launches') or proposed_by = auth.uid()))
  with check (launch_is_member());
drop policy if exists launch_ideas_delete on launch_ideas;
create policy launch_ideas_delete on launch_ideas for delete to authenticated
  using (launch_is_member() and status <> 'selected' and (has_launch_cap('manage_launches') or proposed_by = auth.uid()));

-- launches: created and staged by RPC; edited by a launch manager or the lead
drop policy if exists launches_select on launches;
create policy launches_select on launches for select to authenticated using (launch_is_member());
drop policy if exists launches_update on launches;
create policy launches_update on launches for update to authenticated
  using (launch_is_member() and (has_launch_cap('manage_launches') or lead_id = auth.uid()))
  with check (launch_is_member());

-- testing rounds: read only; written by RPC
drop policy if exists launch_test_rounds_select on launch_test_rounds;
create policy launch_test_rounds_select on launch_test_rounds for select to authenticated using (launch_is_member());

-- templates
drop policy if exists launch_task_templates_select on launch_task_templates;
create policy launch_task_templates_select on launch_task_templates for select to authenticated using (launch_is_member());
drop policy if exists launch_task_templates_insert on launch_task_templates;
create policy launch_task_templates_insert on launch_task_templates for insert to authenticated with check (has_launch_cap('manage_launches'));
drop policy if exists launch_task_templates_update on launch_task_templates;
create policy launch_task_templates_update on launch_task_templates for update to authenticated
  using (has_launch_cap('manage_launches')) with check (has_launch_cap('manage_launches'));
drop policy if exists launch_task_templates_delete on launch_task_templates;
create policy launch_task_templates_delete on launch_task_templates for delete to authenticated using (has_launch_cap('manage_launches'));

-- tasks: management writes; an assignee outside management reads their own
-- and ticks them through launch_task_set_done()
drop policy if exists launch_tasks_select on launch_tasks;
create policy launch_tasks_select on launch_tasks for select to authenticated
  using (launch_is_member() or (launch_is_live_staff() and assigned_to = auth.uid()));
drop policy if exists launch_tasks_insert on launch_tasks;
create policy launch_tasks_insert on launch_tasks for insert to authenticated with check (launch_is_member());
drop policy if exists launch_tasks_update on launch_tasks;
create policy launch_tasks_update on launch_tasks for update to authenticated
  using (launch_is_member()) with check (launch_is_member());
drop policy if exists launch_tasks_delete on launch_tasks;
create policy launch_tasks_delete on launch_tasks for delete to authenticated using (launch_is_member());

-- comments
drop policy if exists launch_task_comments_select on launch_task_comments;
create policy launch_task_comments_select on launch_task_comments for select to authenticated
  using (launch_can_see_task(task_id));
drop policy if exists launch_task_comments_insert on launch_task_comments;
create policy launch_task_comments_insert on launch_task_comments for insert to authenticated
  with check (launch_can_see_task(task_id));
drop policy if exists launch_task_comments_delete on launch_task_comments;
create policy launch_task_comments_delete on launch_task_comments for delete to authenticated
  using (staff_id = auth.uid() and launch_can_see_task(task_id));

-- files
drop policy if exists launch_files_select on launch_files;
create policy launch_files_select on launch_files for select to authenticated
  using (launch_is_member() or (owner_kind = 'task' and launch_can_see_task(owner_id)));
drop policy if exists launch_files_insert on launch_files;
create policy launch_files_insert on launch_files for insert to authenticated
  with check (launch_is_member() or (owner_kind = 'task' and launch_can_see_task(owner_id)));
drop policy if exists launch_files_delete on launch_files;
create policy launch_files_delete on launch_files for delete to authenticated
  using ((uploaded_by = auth.uid() and (launch_is_member() or (owner_kind = 'task' and launch_can_see_task(owner_id))))
      or has_launch_cap('manage_launches'));

-- reviews
drop policy if exists launch_reviews_select on launch_reviews;
create policy launch_reviews_select on launch_reviews for select to authenticated using (launch_is_member());
drop policy if exists launch_reviews_insert on launch_reviews;
create policy launch_reviews_insert on launch_reviews for insert to authenticated
  with check (has_launch_cap('manage_launches') or launch_is_lead(launch_id));
drop policy if exists launch_reviews_update on launch_reviews;
create policy launch_reviews_update on launch_reviews for update to authenticated
  using (has_launch_cap('manage_launches') or launch_is_lead(launch_id))
  with check (has_launch_cap('manage_launches') or launch_is_lead(launch_id));

drop policy if exists launch_review_costs_select on launch_review_costs;
create policy launch_review_costs_select on launch_review_costs for select to authenticated
  using (has_launch_cap('manage_launches'));
drop policy if exists launch_review_costs_insert on launch_review_costs;
create policy launch_review_costs_insert on launch_review_costs for insert to authenticated
  with check (has_launch_cap('manage_launches'));
drop policy if exists launch_review_costs_update on launch_review_costs;
create policy launch_review_costs_update on launch_review_costs for update to authenticated
  using (has_launch_cap('manage_launches')) with check (has_launch_cap('manage_launches'));

-- ---------------------------------------------------------------------------
-- Files: private bucket, signed URLs only. A product is confidential before
-- it launches, so nothing here is public the way task-attachments is.
-- ---------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit)
values ('launch-files', 'launch-files', false, 26214400)
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit;

drop policy if exists "launch_files_obj_select" on storage.objects;
create policy "launch_files_obj_select" on storage.objects for select to authenticated
  using (bucket_id = 'launch-files' and public.launch_can_touch_path(name));
drop policy if exists "launch_files_obj_insert" on storage.objects;
create policy "launch_files_obj_insert" on storage.objects for insert to authenticated
  with check (bucket_id = 'launch-files' and public.launch_can_touch_path(name));
drop policy if exists "launch_files_obj_delete" on storage.objects;
create policy "launch_files_obj_delete" on storage.objects for delete to authenticated
  using (bucket_id = 'launch-files' and public.launch_can_touch_path(name));

-- ---------------------------------------------------------------------------
-- RPCs
-- ---------------------------------------------------------------------------
create or replace function launch_generate_slots(p_first date, p_count int) returns int
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_n int;
begin
  if not has_launch_cap('manage_launches') then
    raise exception 'You cannot manage product launches.' using errcode = '42501';
  end if;
  if p_first is null or p_count is null or p_count < 1 or p_count > 20 then
    raise exception 'Choose a first date and between 1 and 20 slots.' using errcode = '22023';
  end if;
  insert into launch_slots (launch_date)
  select p_first + (g * 42) from generate_series(0, p_count - 1) g
  on conflict (launch_date) do nothing;
  get diagnostics v_n = row_count;
  return v_n;
end $$;

create or replace function launch_move_slot(p_slot uuid, p_new_date date, p_shift_tasks boolean) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_old date; v_delta int;
begin
  if not has_launch_cap('manage_launches') then
    raise exception 'You cannot manage product launches.' using errcode = '42501';
  end if;
  if p_new_date is null then raise exception 'Choose a date.' using errcode = '22023'; end if;
  select launch_date into v_old from launch_slots where id = p_slot for update;
  if not found then raise exception 'Slot not found.' using errcode = 'P0002'; end if;
  if exists (select 1 from launch_slots where launch_date = p_new_date and id <> p_slot) then
    raise exception 'Another slot already has that date.' using errcode = '23505';
  end if;
  if exists (select 1 from launches where slot_id = p_slot and stage in ('live','review','closed')) then
    raise exception 'This product has already launched.' using errcode = '22023';
  end if;
  v_delta := p_new_date - v_old;
  update launch_slots set launch_date = p_new_date where id = p_slot;
  if coalesce(p_shift_tasks, false) and v_delta <> 0 then
    perform set_config('launch.rpc', '1', true);
    update launch_tasks t set due_date = t.due_date + v_delta
      from launches l
     where l.id = t.launch_id and l.slot_id = p_slot and l.stage <> 'cancelled'
       and not t.done and t.due_date is not null;
    perform set_config('launch.rpc', '', true);
  end if;
end $$;

create or replace function launch_select_idea(
  p_idea uuid, p_slot uuid, p_name text, p_lead uuid,
  p_concept_approver uuid, p_testing_approver uuid, p_discussion text
) returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_idea launch_ideas%rowtype; v_set launch_settings%rowtype; v_id uuid;
  v_name text; v_ca uuid; v_ta uuid; v_date date;
begin
  if not has_launch_cap('manage_launches') then
    raise exception 'You cannot manage product launches.' using errcode = '42501';
  end if;
  select * into v_idea from launch_ideas where id = p_idea for update;
  if not found then raise exception 'Idea not found.' using errcode = 'P0002'; end if;
  if v_idea.status <> 'open' then raise exception 'This idea is no longer open.' using errcode = '22023'; end if;
  select launch_date into v_date from launch_slots where id = p_slot for update;
  if not found then raise exception 'Slot not found.' using errcode = 'P0002'; end if;
  if exists (select 1 from launches where slot_id = p_slot and stage <> 'cancelled') then
    raise exception 'That slot already has a product.' using errcode = '23505';
  end if;
  select * into v_set from launch_settings where id;
  v_ca := coalesce(p_concept_approver, v_set.concept_approver_id);
  v_ta := coalesce(p_testing_approver, v_set.testing_approver_id);
  if v_ca is null or v_ta is null then
    raise exception 'Choose who approves the concept and the testing.' using errcode = '22023';
  end if;
  v_name := coalesce(nullif(btrim(coalesce(p_name, '')), ''), v_idea.title);

  perform set_config('launch.rpc', '1', true);
  insert into launches (slot_id, idea_id, name, category, stage, discussion_notes, lead_id,
                        concept_approver_id, testing_approver_id, created_by)
  values (p_slot, p_idea, v_name, v_idea.category, 'approval',
          nullif(btrim(coalesce(p_discussion, '')), ''), coalesce(p_lead, auth.uid()), v_ca, v_ta, auth.uid())
  returning id into v_id;
  update launch_ideas set status = 'selected' where id = p_idea;
  perform set_config('launch.rpc', '', true);

  perform launch_notify(v_ca, 'launch_approval_requested', 'Approval needed: ' || v_name,
    'Planned launch ' || to_char(v_date, 'DD Mon YYYY'), '/launches/' || v_id::text);
  return v_id;
end $$;

create or replace function launch_decide_concept(p_launch uuid, p_approve boolean, p_note text) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare v launches%rowtype; v_note text := nullif(btrim(coalesce(p_note, '')), '');
begin
  select * into v from launches where id = p_launch for update;
  if not found then raise exception 'Launch not found.' using errcode = 'P0002'; end if;
  if not launch_is_member() or not (v.concept_approver_id = auth.uid() or current_is_owner()) then
    raise exception 'Only the concept approver can decide this.' using errcode = '42501';
  end if;
  if v.stage <> 'approval' then raise exception 'This launch is not waiting for approval.' using errcode = '22023'; end if;
  if p_approve is null then raise exception 'Choose approve or send back.' using errcode = '22023'; end if;
  if not p_approve and v_note is null then
    raise exception 'Say why it is sent back.' using errcode = '22023';
  end if;

  perform set_config('launch.rpc', '1', true);
  update launches set
    stage = case when p_approve then 'development' else 'cancelled' end,
    concept_decided_by = auth.uid(), concept_decided_at = now(), concept_note = v_note,
    closed_at = case when p_approve then null else now() end
  where id = p_launch;
  if not p_approve and v.idea_id is not null then
    update launch_ideas set status = 'open' where id = v.idea_id;
  end if;
  perform set_config('launch.rpc', '', true);

  perform launch_notify(v.lead_id, 'launch_concept_decided',
    case when p_approve then 'Approved: ' else 'Sent back: ' end || v.name,
    coalesce(left(v_note, 120), case when p_approve then 'Development can start.' else null end),
    '/launches/' || p_launch::text);
end $$;

create or replace function launch_add_test_round(p_launch uuid, p_notes text) returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare v launches%rowtype; v_no int; v_id uuid;
begin
  if not launch_is_member() then
    raise exception 'You cannot add a testing round.' using errcode = '42501';
  end if;
  select * into v from launches where id = p_launch for update;
  if not found then raise exception 'Launch not found.' using errcode = 'P0002'; end if;
  if v.stage <> 'development' then raise exception 'This launch is not in development.' using errcode = '22023'; end if;
  if exists (select 1 from launch_test_rounds where launch_id = p_launch and result = 'pending') then
    raise exception 'The last round is still waiting for a decision.' using errcode = '22023';
  end if;
  select coalesce(max(round_no), 0) + 1 into v_no from launch_test_rounds where launch_id = p_launch;
  insert into launch_test_rounds (launch_id, round_no, notes, created_by)
  values (p_launch, v_no, nullif(btrim(coalesce(p_notes, '')), ''), auth.uid())
  returning id into v_id;
  perform launch_notify(v.testing_approver_id, 'launch_test_requested',
    'Testing round ' || v_no || ': ' || v.name, left(nullif(btrim(coalesce(p_notes, '')), ''), 120),
    '/launches/' || p_launch::text);
  return v_id;
end $$;

create or replace function launch_decide_test(p_round uuid, p_pass boolean, p_feedback text) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  r launch_test_rounds%rowtype; v launches%rowtype; v_date date;
  v_fb text := nullif(btrim(coalesce(p_feedback, '')), '');
begin
  select * into r from launch_test_rounds where id = p_round for update;
  if not found then raise exception 'Round not found.' using errcode = 'P0002'; end if;
  select * into v from launches where id = r.launch_id for update;
  if not launch_is_member() or not (v.testing_approver_id = auth.uid() or current_is_owner()) then
    raise exception 'Only the testing approver can decide this.' using errcode = '42501';
  end if;
  if r.result <> 'pending' or v.stage <> 'development' then
    raise exception 'This round has already been decided.' using errcode = '22023';
  end if;
  if p_pass is null then raise exception 'Choose pass or not yet.' using errcode = '22023'; end if;
  if not p_pass and v_fb is null then
    raise exception 'Say what to change for the next round.' using errcode = '22023';
  end if;

  update launch_test_rounds set
    result = case when p_pass then 'passed' else 'failed' end,
    feedback = v_fb, decided_by = auth.uid(), decided_at = now()
  where id = p_round;

  if p_pass then
    select launch_date into v_date from launch_slots where id = v.slot_id;
    perform set_config('launch.rpc', '1', true);
    update launches set stage = 'preparation', testing_approved_at = now() where id = v.id;
    perform set_config('launch.rpc', '', true);
    insert into launch_tasks (launch_id, team, title, assigned_to, due_date, position)
    select v.id, t.team, t.title,
           (select s.id from staff s where s.id = t.default_assignee_id and s.is_active and s.status = 'active'),
           v_date - t.days_before, t.position
      from launch_task_templates t
     where t.is_active
     order by t.team, t.position;
  end if;

  perform launch_notify(v.lead_id, 'launch_test_decided',
    case when p_pass then 'Testing passed: ' else 'Testing round ' || r.round_no || ' not passed: ' end || v.name,
    coalesce(left(v_fb, 120), case when p_pass then 'Preparation tasks are ready.' else null end),
    '/launches/' || v.id::text);
end $$;

create or replace function launch_go_live(p_launch uuid, p_date date) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare v launches%rowtype; v_today date := (now() at time zone 'Asia/Kuala_Lumpur')::date; v_date date;
begin
  select * into v from launches where id = p_launch for update;
  if not found then raise exception 'Launch not found.' using errcode = 'P0002'; end if;
  if not (has_launch_cap('manage_launches') or launch_is_lead(p_launch)) then
    raise exception 'Only a launch manager or the lead can do this.' using errcode = '42501';
  end if;
  if v.stage <> 'preparation' then raise exception 'This launch is not in preparation.' using errcode = '22023'; end if;
  v_date := coalesce(p_date, v_today);
  if v_date > v_today then raise exception 'The launch date cannot be in the future.' using errcode = '22023'; end if;
  perform set_config('launch.rpc', '1', true);
  update launches set stage = 'live', launched_on = v_date, review_due_on = v_date + 42 where id = p_launch;
  perform set_config('launch.rpc', '', true);
end $$;

-- Sales of the linked POS product across every outlet, from the launch day up
-- to the review date (business days, 06:00 cut-off — same as POS Reports).
-- Cost = units sold x the size's recipe cost; null when any sold size has no
-- complete recipe. Only launch managers get a cost back.
create or replace function launch_sales(p_launch uuid) returns jsonb
language plpgsql security definer stable set search_path = public, pg_temp as $$
declare
  v launches%rowtype; v_today date := pos_business_day(now());
  v_from date; v_to date; v_start timestamptz; v_end timestamptz;
  v_qty int; v_net bigint; v_cost numeric; v_missing int; v_product text;
begin
  if not launch_is_member() then
    raise exception 'You cannot see this.' using errcode = '42501';
  end if;
  select * into v from launches where id = p_launch;
  if not found then raise exception 'Launch not found.' using errcode = 'P0002'; end if;
  if v.menu_product_id is null then raise exception 'Link a POS menu item first.' using errcode = '22023'; end if;
  if v.launched_on is null then raise exception 'This product has not launched yet.' using errcode = '22023'; end if;
  select name into v_product from menu_products where id = v.menu_product_id;

  v_from  := v.launched_on;
  v_to    := least(coalesce(v.review_due_on, v.launched_on + 42) - 1, v_today);
  if v_to < v_from then v_to := v_from; end if;
  v_start := (v_from + time '06:00') at time zone 'Asia/Kuala_Lumpur';
  v_end   := (v_to + 1 + time '06:00') at time zone 'Asia/Kuala_Lumpur';

  with ln as (
    select oi.variant_id, oi.qty,
           coalesce((l.v->>'netSen')::integer, oi.unit_price_sen * oi.qty) as net_sen
      from bills b
      join order_items oi on oi.bill_id = b.id and oi.voided_at is null
      left join lateral (
        select x.v from jsonb_array_elements(coalesce(b.totals->'lines', '[]'::jsonb)) as x(v)
         where x.v->>'id' = oi.id::text) l on true
     where b.status = 'paid' and b.closed_at >= v_start and b.closed_at < v_end
       and oi.product_id = v.menu_product_id),
  per_variant as (
    select ln.variant_id, sum(ln.qty) as qty from ln group by ln.variant_id),
  costed as (
    select pv.variant_id, pv.qty,
           (select count(*) from menu_variant_recipe_lines rl where rl.variant_id = pv.variant_id) as line_count,
           (select sum(rl.qty_base * item_standard_cost_at(rl.item_id, 0))
              from menu_variant_recipe_lines rl where rl.variant_id = pv.variant_id) as unit_cost,
           (select count(*) from menu_variant_recipe_lines rl
             where rl.variant_id = pv.variant_id and item_standard_cost_at(rl.item_id, 0) is null) as null_lines
      from per_variant pv)
  select (select coalesce(sum(qty), 0) from ln),
         (select coalesce(sum(net_sen), 0) from ln),
         (select sum(c.qty * c.unit_cost) from costed c),
         (select count(*) from costed c where c.variant_id is null or c.line_count = 0 or c.null_lines > 0)
    into v_qty, v_net, v_cost, v_missing;

  return jsonb_build_object(
    'productName', v_product,
    'from', v_from, 'to', v_to,
    'qty', v_qty,
    'revenueSen', v_net,
    'costSen', case when has_launch_cap('manage_launches') and v_qty > 0 and v_missing = 0
                    then round(v_cost * 100)::bigint else null end,
    'costKnown', has_launch_cap('manage_launches') and v_qty > 0 and v_missing = 0);
end $$;

-- permanent / retire close the launch. extend keeps it live and asks again later.
create or replace function launch_close(p_launch uuid, p_decision text, p_extend_days int default 14) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare v launches%rowtype; v_today date := (now() at time zone 'Asia/Kuala_Lumpur')::date;
begin
  if not has_launch_cap('manage_launches') then
    raise exception 'You cannot manage product launches.' using errcode = '42501';
  end if;
  select * into v from launches where id = p_launch for update;
  if not found then raise exception 'Launch not found.' using errcode = 'P0002'; end if;
  if v.stage not in ('live','review') then
    raise exception 'This launch is not live or in review.' using errcode = '22023';
  end if;
  if p_decision not in ('permanent','retire','extend') then
    raise exception 'Choose a decision.' using errcode = '22023';
  end if;
  if p_decision = 'extend' and (p_extend_days is null or p_extend_days < 1 or p_extend_days > 84) then
    raise exception 'Extend by 1 to 84 days.' using errcode = '22023';
  end if;

  perform set_config('launch.rpc', '1', true);
  insert into launch_reviews (launch_id, decision, decided_by, decided_at)
  values (p_launch, p_decision, auth.uid(), now())
  on conflict (launch_id) do update
    set decision = excluded.decision, decided_by = excluded.decided_by, decided_at = excluded.decided_at;
  if p_decision = 'extend' then
    update launches set stage = 'live', review_due_on = v_today + p_extend_days where id = p_launch;
  else
    update launches set stage = 'closed', closed_at = now() where id = p_launch;
  end if;
  perform set_config('launch.rpc', '', true);
end $$;

create or replace function launch_task_set_done(p_task uuid, p_done boolean) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if p_done is null or not launch_can_see_task(p_task) then
    raise exception 'You cannot change this task.' using errcode = '42501';
  end if;
  update launch_tasks set done = p_done where id = p_task;
  if not found then raise exception 'Task not found.' using errcode = 'P0002'; end if;
end $$;

-- What an assignee needs, whether or not they can open the launch itself.
create or replace function my_launch_tasks()
returns table (id uuid, launch_id uuid, launch_name text, launch_date date, launch_stage text,
               team text, title text, notes text, due_date date, done boolean, done_at timestamptz)
language sql security definer stable set search_path = public, pg_temp as $$
  select t.id, t.launch_id, l.name, coalesce(l.launched_on, s.launch_date), l.stage,
         t.team, t.title, t.notes, t.due_date, t.done, t.done_at
    from launch_tasks t
    join launches l on l.id = t.launch_id
    join launch_slots s on s.id = l.slot_id
   where launch_is_live_staff() and t.assigned_to = auth.uid()
     and l.stage in ('preparation','live','review')
     and (not t.done or t.done_at > now() - interval '14 days')
   order by t.done, t.due_date nulls last, t.position
$$;

-- Once a day: a launch that has been live for its review period moves to
-- review; a task past its due date reminds its assignee and the lead, once.
create or replace function launch_daily() returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_today date := (now() at time zone 'Asia/Kuala_Lumpur')::date;
  r record; v_reviews int := 0; v_overdue int := 0;
begin
  perform set_config('launch.rpc', '1', true);
  for r in
    select l.id, l.name, l.lead_id from launches l
     where l.stage = 'live' and l.review_due_on is not null and l.review_due_on <= v_today
     for update
  loop
    update launches set stage = 'review' where id = r.id;
    insert into notifications (recipient_id, event_type, title, body, link)
    select s.id, 'launch_review_due', 'Review due: ' || r.name,
           'The campaign period is over. Fill in the review report.', '/launches/' || r.id::text
      from staff s
     where s.is_active and s.status = 'active'
       and (s.id = r.lead_id or launch_staff_can_manage(s.id));
    v_reviews := v_reviews + 1;
  end loop;

  for r in
    select t.id, t.title, t.assigned_to, t.due_date, l.id as launch_id, l.name, l.lead_id
      from launch_tasks t join launches l on l.id = t.launch_id
     where not t.done and t.due_date < v_today and t.overdue_notified_at is null
       and l.stage in ('preparation','live')
     for update of t
  loop
    insert into notifications (recipient_id, event_type, title, body, link)
    select s.id, 'launch_task_overdue', 'Overdue: ' || r.title,
           r.name || ' · was due ' || to_char(r.due_date, 'DD Mon'),
           case when s.id = r.assigned_to then '/launches/my-tasks' else '/launches/' || r.launch_id::text end
      from staff s
     where s.is_active and s.status = 'active' and s.id in (r.assigned_to, r.lead_id);
    update launch_tasks set overdue_notified_at = now() where id = r.id;
    v_overdue := v_overdue + 1;
  end loop;
  perform set_config('launch.rpc', '', true);
  return jsonb_build_object('reviews', v_reviews, 'overdue', v_overdue);
end $$;

-- ---------------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------------
revoke execute on function launch_staff_can_manage(uuid), has_launch_cap(text), launch_is_member(),
  launch_is_live_staff(), launch_can_see_task(uuid), launch_is_lead(uuid), launch_can_touch_path(text),
  launch_generate_slots(date, int), launch_move_slot(uuid, date, boolean),
  launch_select_idea(uuid, uuid, text, uuid, uuid, uuid, text), launch_decide_concept(uuid, boolean, text),
  launch_add_test_round(uuid, text), launch_decide_test(uuid, boolean, text), launch_go_live(uuid, date),
  launch_sales(uuid), launch_close(uuid, text, int), launch_task_set_done(uuid, boolean), my_launch_tasks(),
  launch_daily()
  from public, anon;
grant execute on function has_launch_cap(text), launch_is_member(),
  launch_is_live_staff(), launch_can_see_task(uuid), launch_is_lead(uuid), launch_can_touch_path(text),
  launch_generate_slots(date, int), launch_move_slot(uuid, date, boolean),
  launch_select_idea(uuid, uuid, text, uuid, uuid, uuid, text), launch_decide_concept(uuid, boolean, text),
  launch_add_test_round(uuid, text), launch_decide_test(uuid, boolean, text), launch_go_live(uuid, date),
  launch_sales(uuid), launch_close(uuid, text, int), launch_task_set_done(uuid, boolean), my_launch_tasks()
  to authenticated;
-- launch_staff_can_manage(uuid) and launch_daily() stay with the database owner (cron).
-- Supabase grants execute on new functions to authenticated by default, so say it out loud.
revoke execute on function launch_staff_can_manage(uuid), launch_daily() from authenticated;

-- ---------------------------------------------------------------------------
-- The owner's ten preparation tasks. Seeded once: later edits are kept.
-- ---------------------------------------------------------------------------
insert into launch_task_templates (team, title, days_before, position)
select v.team, v.title, v.days_before, v.position
  from (values
    ('operation', 'Write the SOP',                      14, 1),
    ('operation', 'Train the outlet teams',              7, 2),
    ('operation', 'Order the ingredients',              10, 3),
    ('operation', 'Add to POS and delivery channels',    3, 4),
    ('operation', 'Finish product costing and info',    14, 5),
    ('marketing', 'Product photo',                      14, 1),
    ('marketing', 'Marketing content and video shoot',  10, 2),
    ('marketing', 'Menu design',                        10, 3),
    ('marketing', 'Poster',                              7, 4),
    ('marketing', 'Contact KOLs',                       14, 5)
  ) as v(team, title, days_before, position)
 where not exists (select 1 from launch_task_templates);

select 'product launch migration applied' as result;
