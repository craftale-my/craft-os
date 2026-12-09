-- ============================================================================
-- Handbook (2026-12-09). Idempotent.
-- Spec: docs/superpowers/specs/2026-12-09-handbook-design.md
--
-- Articles are read by audience ('all' staff, or 'managers' = view_team) and
-- written by manage_handbook. Both rules live in RLS; the app only mirrors them.
-- ============================================================================

-- Its own helper, so has_menu_cap / staff_has_cap are not redefined here.
-- Owner override in system_role_permissions wins; otherwise the built-in default
-- (same values as DEFAULT_SYSTEM_ROLE_CAPS in src/shared/types/index.ts).
-- Unknown capability => false. Only live staff pass.
create or replace function has_handbook_cap(p_cap text) returns boolean
language sql security definer stable set search_path = public, pg_temp as $$
  select coalesce((
    select coalesce(
      (select (srp.permissions ->> p_cap)::boolean
         from system_role_permissions srp
        where srp.system_role = s.system_role),
      case p_cap
        when 'manage_handbook' then s.system_role in ('owner','admin','hr')
        when 'view_team'       then s.system_role in ('owner','admin','hr','manager','supervisor')
        else false
      end)
    from staff s
    where s.id = auth.uid() and s.is_active and s.status = 'active'
  ), false)
$$;

create or replace function handbook_is_live_staff() returns boolean
language sql security definer stable set search_path = public, pg_temp as $$
  select exists (select 1 from staff s where s.id = auth.uid() and s.is_active and s.status = 'active')
$$;

revoke execute on function has_handbook_cap(text)   from public, anon;
revoke execute on function handbook_is_live_staff() from public, anon;
grant  execute on function has_handbook_cap(text)   to authenticated;
grant  execute on function handbook_is_live_staff() to authenticated;

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------
create table if not exists handbook_categories (
  id          uuid primary key default gen_random_uuid(),
  name        text not null,
  sort_order  int  not null default 0,
  created_at  timestamptz not null default now()
);

alter table handbook_categories drop constraint if exists handbook_categories_name_check;
alter table handbook_categories add  constraint handbook_categories_name_check
  check (name = btrim(name) and char_length(name) between 1 and 60);

create unique index if not exists handbook_categories_name_key on handbook_categories (lower(name));

create table if not exists handbook_articles (
  id           uuid primary key default gen_random_uuid(),
  category_id  uuid not null references handbook_categories(id) on delete restrict,
  -- One article, two languages. Either may be left empty; a language exists once it has a title.
  title_zh     text not null default '',
  body_zh      text not null default '',
  title_en     text not null default '',
  body_en      text not null default '',
  audience     text not null default 'all',
  status       text not null default 'draft',
  created_by   uuid references staff(id) on delete set null,
  updated_by   uuid references staff(id) on delete set null,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

alter table handbook_articles drop constraint if exists handbook_articles_title_check;
alter table handbook_articles add  constraint handbook_articles_title_check
  check (title_zh = btrim(title_zh) and char_length(title_zh) <= 120
     and title_en = btrim(title_en) and char_length(title_en) <= 120
     and (title_zh <> '' or title_en <> ''));

alter table handbook_articles drop constraint if exists handbook_articles_body_check;
alter table handbook_articles add  constraint handbook_articles_body_check
  check (char_length(body_zh) <= 200000 and char_length(body_en) <= 200000);

alter table handbook_articles drop constraint if exists handbook_articles_audience_check;
alter table handbook_articles add  constraint handbook_articles_audience_check
  check (audience in ('all', 'managers'));

alter table handbook_articles drop constraint if exists handbook_articles_status_check;
alter table handbook_articles add  constraint handbook_articles_status_check
  check (status in ('draft', 'published'));

create index if not exists handbook_articles_category_idx on handbook_articles (category_id);

-- Who and when are the server's to say, not the client's.
create or replace function handbook_articles_stamp() returns trigger
language plpgsql set search_path = public, pg_temp as $$
begin
  if tg_op = 'INSERT' then
    new.created_at := now();
    new.created_by := coalesce(auth.uid(), new.created_by);
  else
    new.created_at := old.created_at;
    new.created_by := old.created_by;
  end if;
  new.updated_at := now();
  new.updated_by := coalesce(auth.uid(), new.updated_by);
  return new;
end $$;

drop trigger if exists handbook_articles_stamp on handbook_articles;
create trigger handbook_articles_stamp before insert or update on handbook_articles
  for each row execute function handbook_articles_stamp();

-- ---------------------------------------------------------------------------
-- RLS
-- ---------------------------------------------------------------------------
alter table handbook_categories enable row level security;
alter table handbook_articles   enable row level security;

revoke all on table handbook_categories from anon;
revoke all on table handbook_articles   from anon;
grant select, insert, update, delete on table handbook_categories to authenticated;
grant select, insert, update, delete on table handbook_articles   to authenticated;

drop policy if exists "handbook_categories_select" on handbook_categories;
create policy "handbook_categories_select" on handbook_categories for select to authenticated
  using (handbook_is_live_staff());

drop policy if exists "handbook_categories_write" on handbook_categories;
create policy "handbook_categories_write" on handbook_categories for all to authenticated
  using (has_handbook_cap('manage_handbook'))
  with check (has_handbook_cap('manage_handbook'));

drop policy if exists "handbook_articles_select" on handbook_articles;
create policy "handbook_articles_select" on handbook_articles for select to authenticated
  using (
    has_handbook_cap('manage_handbook')
    or (status = 'published'
        and handbook_is_live_staff()
        and (audience = 'all' or has_handbook_cap('view_team')))
  );

drop policy if exists "handbook_articles_write" on handbook_articles;
create policy "handbook_articles_write" on handbook_articles for all to authenticated
  using (has_handbook_cap('manage_handbook'))
  with check (has_handbook_cap('manage_handbook'));

-- ---------------------------------------------------------------------------
-- Starting categories
-- ---------------------------------------------------------------------------
insert into handbook_categories (name, sort_order)
select v.name, v.sort_order
  from (values ('Outlet Compliance', 10), ('HR', 20)) as v(name, sort_order)
 where not exists (select 1 from handbook_categories c where lower(c.name) = lower(v.name));
