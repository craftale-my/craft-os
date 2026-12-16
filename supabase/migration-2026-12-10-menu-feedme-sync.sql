-- =============================================================================
-- Craft OS — Feedme sync by difference (2026-12-10).
-- Back office → Menu → Sync from Feedme (/menu/sync) compares a Feedme export with the
-- menu and sends only what changed (src/features/pos/menu/feedmeSync.ts). This function
-- applies that list in one transaction.
--
-- Why not menu_import_catalogs again: a full import resets every imported product's
-- takeaway fee to Feedme's, switches imported products back on, and deletes and
-- recreates the options of every imported add-on group — their recipes
-- (modifier_recipe_lines) and catalog add-on prices go with them.
--
-- What this function writes (every reference is by Feedme id):
--   categories       new names only
--   products         new: inserted with Feedme's takeaway fee; existing: name, internal
--                    name, description, category, availability, add-on flag. Never the
--                    takeaway fee, SST, print route, photo, sort order or on/off switch.
--   variants         upsert name and default price; never the on/off switch
--   variantsOff      Feedme sizes Feedme dropped: switched off (cos- sizes are refused)
--   groups           upsert name, min, max, stackable; never the order or on/off switch
--   options          upsert by (group, product, size): ids — and their recipes — stay
--   optionsHidden    options Feedme dropped: availability hidden, nothing deleted
--   linksAdd/Remove  product ↔ add-on group links (only groups with a Feedme id)
--   catalogs         new Feedme catalogs (a Craft OS catalog of that name is adopted)
--   catalogProducts  a catalog's availability for a product
--   catalogPrices    a catalog's price for a size
--   optionPrices / optionPricesRemove   a catalog's own add-on prices
-- After writing, every product the sync touched that a Feedme catalog sells must have a
-- price there for each of its sizes that are on; a gap rolls the whole sync back.
--
-- menu_feedme_state() reads the menu in the shape the sync page compares against: only
-- rows that came from Feedme, in one JSON value (no 1000-row cap).
--
-- Run after migration-2026-10-24-pos-catalogs-fn.sql (has_menu_cap, menu tables).
-- Then run migration-2026-12-10-menu-feedme-sync-verify.sql on craft-os-dev (VERIFY OK).
-- Re-runnable.
-- =============================================================================

create or replace function menu_sync_feedme(p_changes jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_section text;
  v_count   jsonb := '{}'::jsonb;
  n         integer;
  v_text    text;
begin
  if not has_menu_cap('manage_menu') then
    raise exception 'Not allowed to change the menu';
  end if;
  if p_changes is null or jsonb_typeof(p_changes) <> 'object' then
    raise exception 'Invalid sync: no list of changes';
  end if;
  foreach v_section in array array['categories', 'products', 'variants', 'variantsOff', 'groups', 'options',
                                   'optionsHidden', 'linksAdd', 'linksRemove', 'catalogs', 'catalogProducts',
                                   'catalogPrices', 'optionPrices', 'optionPricesRemove'] loop
    if jsonb_typeof(coalesce(p_changes->v_section, '[]'::jsonb)) <> 'array' then
      raise exception 'Invalid sync: % is not a list', v_section;
    end if;
  end loop;

  -- ── categories: new names only ─────────────────────────────────────────────────
  insert into menu_categories(name, sort_order, is_active)
  select trim(x.name), coalesce(x."sortOrder", 0), true
    from jsonb_to_recordset(coalesce(p_changes->'categories', '[]')) as x(name text, "sortOrder" integer)
   where coalesce(trim(x.name), '') <> ''
  on conflict (name) do nothing;
  get diagnostics n = row_count;
  v_count := v_count || jsonb_build_object('categories', n);

  -- ── products ──────────────────────────────────────────────────────────────────
  drop table if exists pg_temp._sync_products;
  create temp table pg_temp._sync_products on commit drop as
  select * from jsonb_to_recordset(coalesce(p_changes->'products', '[]')) as x(
    "feedmeId" text, name text, "internalName" text, description text, category text,
    availability text, "isAddon" boolean, "takeawayFeeSen" integer, "sortOrder" integer);
  if exists (select 1 from pg_temp._sync_products
              where coalesce("feedmeId", '') = '' or coalesce(trim(name), '') = ''
                 or coalesce(availability, '') not in ('all', 'counter_only', 'hidden')) then
    raise exception 'Invalid sync: a product has no Feedme id, name or availability';
  end if;

  insert into menu_products(feedme_product_id, name, internal_name, description, category_id, availability,
                            is_addon, takeaway_fee_sen, sort_order, is_active, updated_at)
  select s."feedmeId", s.name, s."internalName", s.description, mc.id, s.availability,
         coalesce(s."isAddon", false), greatest(coalesce(s."takeawayFeeSen", 0), 0), coalesce(s."sortOrder", 0), true, now()
    from pg_temp._sync_products s
    left join menu_categories mc on mc.name = s.category
   where not exists (select 1 from menu_products p where p.feedme_product_id = s."feedmeId");
  get diagnostics n = row_count;
  v_count := v_count || jsonb_build_object('productsAdded', n);

  update menu_products p
     set name = s.name, internal_name = s."internalName", description = s.description,
         category_id = case when s.category is null then null else coalesce(mc.id, p.category_id) end,
         availability = s.availability, is_addon = coalesce(s."isAddon", p.is_addon), updated_at = now()
    from pg_temp._sync_products s
    left join menu_categories mc on mc.name = s.category
   where p.feedme_product_id = s."feedmeId"
     and (p.name, p.internal_name, p.description, p.category_id, p.availability, p.is_addon)
         is distinct from (s.name, s."internalName", s.description,
                           case when s.category is null then null else coalesce(mc.id, p.category_id) end,
                           s.availability, coalesce(s."isAddon", p.is_addon));
  get diagnostics n = row_count;
  v_count := v_count || jsonb_build_object('productsChanged', n);

  -- ── sizes ────────────────────────────────────────────────────────────────────
  drop table if exists pg_temp._sync_variants;
  create temp table pg_temp._sync_variants on commit drop as
  select p.id as product_id, x."productFeedmeId" as fid, coalesce(x.key, '') as key, x.name,
         x."priceSen" as price_sen, coalesce(x."sortOrder", 0) as sort_order
    from jsonb_to_recordset(coalesce(p_changes->'variants', '[]')) as x(
           "productFeedmeId" text, key text, name text, "priceSen" integer, "sortOrder" integer)
    left join menu_products p on p.feedme_product_id = x."productFeedmeId";
  select fid into v_text from pg_temp._sync_variants where product_id is null limit 1;
  if found then raise exception 'Sync refers to a product that is not in the menu: %', v_text; end if;
  if exists (select 1 from pg_temp._sync_variants where coalesce(trim(name), '') = '' or price_sen is null or price_sen < 0) then
    raise exception 'Invalid sync: a size has no name or price';
  end if;
  if exists (select 1 from pg_temp._sync_variants where key like 'cos-%') then
    raise exception 'Invalid sync: sizes made in Craft OS are not synced';
  end if;
  insert into menu_variants(product_id, feedme_variant_key, name, price_sen, sort_order, is_active)
  select product_id, key, name, price_sen, sort_order, true from pg_temp._sync_variants
  on conflict (product_id, feedme_variant_key) do update
    set name = excluded.name, price_sen = excluded.price_sen;
  get diagnostics n = row_count;
  v_count := v_count || jsonb_build_object('sizes', n);

  update menu_variants v set is_active = false
    from jsonb_to_recordset(coalesce(p_changes->'variantsOff', '[]')) as x("productFeedmeId" text, key text)
    join menu_products p on p.feedme_product_id = x."productFeedmeId"
   where v.product_id = p.id and v.feedme_variant_key = coalesce(x.key, '')
     and v.feedme_variant_key not like 'cos-%' and v.is_active;
  get diagnostics n = row_count;
  v_count := v_count || jsonb_build_object('sizesOff', n);

  -- ── add-on groups and options ─────────────────────────────────────────────────
  if exists (select 1 from jsonb_to_recordset(coalesce(p_changes->'groups', '[]')) as x("feedmeId" text, name text, min integer, max integer)
              where coalesce(x."feedmeId", '') = '' or coalesce(trim(x.name), '') = ''
                 or x.min is null or x.max is null or x.min < 0 or x.max < 1 or x.max < x.min) then
    raise exception 'Invalid sync: an add-on group has no Feedme id, name or valid min / max';
  end if;
  insert into modifier_groups(feedme_group_id, name, min_select, max_select, stackable, sort_order, is_active)
  select x."feedmeId", x.name, x.min, x.max, coalesce(x.stackable, false), coalesce(x."sortOrder", 0), true
    from jsonb_to_recordset(coalesce(p_changes->'groups', '[]')) as x(
           "feedmeId" text, name text, min integer, max integer, stackable boolean, "sortOrder" integer)
  on conflict (feedme_group_id) do update
    set name = excluded.name, min_select = excluded.min_select, max_select = excluded.max_select, stackable = excluded.stackable;
  get diagnostics n = row_count;
  v_count := v_count || jsonb_build_object('groups', n);

  drop table if exists pg_temp._sync_options;
  create temp table pg_temp._sync_options on commit drop as
  select g.id as group_id, p.id as product_id, x."groupFeedmeId" as gfid, x."productFeedmeId" as pfid,
         coalesce(x."variantKey", '') as key, x.name, x."priceSen" as price_sen, coalesce(x."isDefault", false) as is_default,
         x.availability, coalesce(x."sortOrder", 0) as sort_order
    from jsonb_to_recordset(coalesce(p_changes->'options', '[]')) as x(
           "groupFeedmeId" text, "productFeedmeId" text, "variantKey" text, name text, "priceSen" integer,
           "isDefault" boolean, availability text, "sortOrder" integer)
    left join modifier_groups g on g.feedme_group_id = x."groupFeedmeId"
    left join menu_products p on p.feedme_product_id = x."productFeedmeId";
  select coalesce(gfid, '?') || ' / ' || coalesce(pfid, '?') into v_text
    from pg_temp._sync_options where group_id is null or product_id is null limit 1;
  if found then raise exception 'Sync refers to an add-on that is not in the menu: %', v_text; end if;
  if exists (select 1 from pg_temp._sync_options
              where coalesce(trim(name), '') = '' or price_sen is null or price_sen < 0
                 or coalesce(availability, '') not in ('all', 'counter_only', 'hidden')) then
    raise exception 'Invalid sync: an add-on option has no name, price or availability';
  end if;
  insert into modifier_options(group_id, product_id, feedme_variant_key, name, price_delta_sen, is_default, availability, sort_order)
  select group_id, product_id, key, name, price_sen, is_default, availability, sort_order from pg_temp._sync_options
  on conflict (group_id, product_id, feedme_variant_key) do update
    set name = excluded.name, price_delta_sen = excluded.price_delta_sen, is_default = excluded.is_default,
        availability = excluded.availability, sort_order = excluded.sort_order;
  get diagnostics n = row_count;
  v_count := v_count || jsonb_build_object('options', n);

  update modifier_options o set availability = 'hidden'
    from jsonb_to_recordset(coalesce(p_changes->'optionsHidden', '[]')) as x("groupFeedmeId" text, "productFeedmeId" text, "variantKey" text)
    join modifier_groups g on g.feedme_group_id = x."groupFeedmeId"
    join menu_products p on p.feedme_product_id = x."productFeedmeId"
   where o.group_id = g.id and o.product_id = p.id and o.feedme_variant_key = coalesce(x."variantKey", '')
     and o.availability <> 'hidden';
  get diagnostics n = row_count;
  v_count := v_count || jsonb_build_object('optionsHidden', n);

  -- ── links (only to groups that came from Feedme) ──────────────────────────────
  insert into product_modifier_groups(product_id, group_id, sort_order)
  select p.id, g.id, coalesce(x."sortOrder", 0)
    from jsonb_to_recordset(coalesce(p_changes->'linksAdd', '[]')) as x("productFeedmeId" text, "groupFeedmeId" text, "sortOrder" integer)
    join menu_products p on p.feedme_product_id = x."productFeedmeId"
    join modifier_groups g on g.feedme_group_id = x."groupFeedmeId"
  on conflict do nothing;
  get diagnostics n = row_count;
  v_count := v_count || jsonb_build_object('linksAdded', n);

  delete from product_modifier_groups l
   using jsonb_to_recordset(coalesce(p_changes->'linksRemove', '[]')) as x("productFeedmeId" text, "groupFeedmeId" text),
         menu_products p, modifier_groups g
   where p.feedme_product_id = x."productFeedmeId" and g.feedme_group_id = x."groupFeedmeId"
     and l.product_id = p.id and l.group_id = g.id;
  get diagnostics n = row_count;
  v_count := v_count || jsonb_build_object('linksRemoved', n);

  -- ── catalogs ─────────────────────────────────────────────────────────────────
  for v_text in select trim(x.name) from jsonb_to_recordset(coalesce(p_changes->'catalogs', '[]')) as x(name text) loop
    if coalesce(v_text, '') = '' then raise exception 'Invalid sync: a catalog has no name'; end if;
    if exists (select 1 from menu_catalogs where feedme_catalog_name = v_text) then continue; end if;
    if exists (select 1 from menu_catalogs where name = v_text and feedme_catalog_name is not null) then
      raise exception 'Catalog % already exists under another Feedme name', v_text;
    end if;
    update menu_catalogs set feedme_catalog_name = v_text where name = v_text and feedme_catalog_name is null;
    if not found then
      insert into menu_catalogs(name, feedme_catalog_name, sort_order, is_active)
      select v_text, v_text, coalesce(x."sortOrder", 0), true
        from jsonb_to_recordset(coalesce(p_changes->'catalogs', '[]')) as x(name text, "sortOrder" integer)
       where trim(x.name) = v_text
       limit 1;
    end if;
  end loop;
  v_count := v_count || jsonb_build_object('catalogs', jsonb_array_length(coalesce(p_changes->'catalogs', '[]')));

  drop table if exists pg_temp._sync_cp;
  create temp table pg_temp._sync_cp on commit drop as
  select c.id as catalog_id, p.id as product_id, x.catalog, x."productFeedmeId" as pfid, x.availability, coalesce(x."sortOrder", 0) as sort_order
    from jsonb_to_recordset(coalesce(p_changes->'catalogProducts', '[]')) as x(
           catalog text, "productFeedmeId" text, availability text, "sortOrder" integer)
    left join menu_catalogs c on c.feedme_catalog_name = x.catalog
    left join menu_products p on p.feedme_product_id = x."productFeedmeId";
  select coalesce(catalog, '?') || ' / ' || coalesce(pfid, '?') into v_text
    from pg_temp._sync_cp where catalog_id is null or product_id is null limit 1;
  if found then raise exception 'Sync refers to a catalog or product that is not in the menu: %', v_text; end if;
  if exists (select 1 from pg_temp._sync_cp where coalesce(availability, '') not in ('all', 'counter_only', 'hidden')) then
    raise exception 'Invalid sync: a catalog product has no availability';
  end if;
  insert into catalog_products(catalog_id, product_id, availability, sort_order)
  select catalog_id, product_id, availability, sort_order from pg_temp._sync_cp
  on conflict (catalog_id, product_id) do update set availability = excluded.availability;
  get diagnostics n = row_count;
  v_count := v_count || jsonb_build_object('catalogProducts', n);

  drop table if exists pg_temp._sync_prices;
  create temp table pg_temp._sync_prices on commit drop as
  select c.id as catalog_id, v.id as variant_id, x.catalog, x."productFeedmeId" as pfid, x."priceSen" as price_sen
    from jsonb_to_recordset(coalesce(p_changes->'catalogPrices', '[]')) as x(
           catalog text, "productFeedmeId" text, "variantKey" text, "priceSen" integer)
    left join menu_catalogs c on c.feedme_catalog_name = x.catalog
    left join menu_products p on p.feedme_product_id = x."productFeedmeId"
    left join menu_variants v on v.product_id = p.id and v.feedme_variant_key = coalesce(x."variantKey", '');
  select coalesce(catalog, '?') || ' / ' || coalesce(pfid, '?') into v_text
    from pg_temp._sync_prices where catalog_id is null or variant_id is null limit 1;
  if found then raise exception 'Sync refers to a catalog or size that is not in the menu: %', v_text; end if;
  if exists (select 1 from pg_temp._sync_prices where price_sen is null or price_sen < 0) then
    raise exception 'Invalid sync: a catalog price is missing or negative';
  end if;
  insert into catalog_variant_prices(catalog_id, variant_id, price_sen)
  select catalog_id, variant_id, price_sen from pg_temp._sync_prices
  on conflict (catalog_id, variant_id) do update set price_sen = excluded.price_sen;
  get diagnostics n = row_count;
  v_count := v_count || jsonb_build_object('catalogPrices', n);

  drop table if exists pg_temp._sync_optprices;
  create temp table pg_temp._sync_optprices on commit drop as
  select c.id as catalog_id, o.id as option_id, x.catalog, x."groupFeedmeId" as gfid, x."productFeedmeId" as pfid, x."priceSen" as price_sen
    from jsonb_to_recordset(coalesce(p_changes->'optionPrices', '[]')) as x(
           catalog text, "groupFeedmeId" text, "productFeedmeId" text, "variantKey" text, "priceSen" integer)
    left join menu_catalogs c on c.feedme_catalog_name = x.catalog
    left join modifier_groups g on g.feedme_group_id = x."groupFeedmeId"
    left join menu_products p on p.feedme_product_id = x."productFeedmeId"
    left join modifier_options o on o.group_id = g.id and o.product_id = p.id and o.feedme_variant_key = coalesce(x."variantKey", '');
  select coalesce(catalog, '?') || ' / ' || coalesce(gfid, '?') || ' / ' || coalesce(pfid, '?') into v_text
    from pg_temp._sync_optprices where catalog_id is null or option_id is null limit 1;
  if found then raise exception 'Sync refers to a catalog or add-on that is not in the menu: %', v_text; end if;
  if exists (select 1 from pg_temp._sync_optprices where price_sen is null or price_sen < 0) then
    raise exception 'Invalid sync: a catalog add-on price is missing or negative';
  end if;
  insert into catalog_option_prices(catalog_id, option_id, price_delta_sen)
  select catalog_id, option_id, price_sen from pg_temp._sync_optprices
  on conflict (catalog_id, option_id) do update set price_delta_sen = excluded.price_delta_sen;
  get diagnostics n = row_count;
  v_count := v_count || jsonb_build_object('optionPrices', n);

  delete from catalog_option_prices cop
   using jsonb_to_recordset(coalesce(p_changes->'optionPricesRemove', '[]')) as x(
           catalog text, "groupFeedmeId" text, "productFeedmeId" text, "variantKey" text),
         menu_catalogs c, modifier_groups g, menu_products p, modifier_options o
   where c.feedme_catalog_name = x.catalog and g.feedme_group_id = x."groupFeedmeId"
     and p.feedme_product_id = x."productFeedmeId"
     and o.group_id = g.id and o.product_id = p.id and o.feedme_variant_key = coalesce(x."variantKey", '')
     and cop.catalog_id = c.id and cop.option_id = o.id;
  get diagnostics n = row_count;
  v_count := v_count || jsonb_build_object('optionPricesRemoved', n);

  -- ── a Feedme catalog that sells a product this sync touched has a price for each of its
  --    sizes that are on (gaps elsewhere are left for the menu editor to report) ──────────
  drop table if exists pg_temp._sync_touched;
  create temp table pg_temp._sync_touched on commit drop as
  select distinct p.id from menu_products p
   where p.feedme_product_id in (
           select "feedmeId" from pg_temp._sync_products
           union select fid from pg_temp._sync_variants
           union select pfid from pg_temp._sync_cp
           union select pfid from pg_temp._sync_prices);
  select format('Catalog %s: %s / %s has no price', c.name, p.name, v.name) into v_text
    from catalog_products cp
    join pg_temp._sync_touched t on t.id = cp.product_id
    join menu_catalogs c on c.id = cp.catalog_id and c.feedme_catalog_name is not null
    join menu_products p on p.id = cp.product_id
    join menu_variants v on v.product_id = p.id and v.is_active
   where cp.availability <> 'hidden'
     and not exists (select 1 from catalog_variant_prices x where x.catalog_id = cp.catalog_id and x.variant_id = v.id)
   order by c.name, p.name, v.name
   limit 1;
  if v_text is not null then raise exception '%', v_text; end if;

  -- catalogs made in Craft OS keep their own prices; a size Feedme added may lack one there
  select count(*) into n
    from catalog_products cp
    join pg_temp._sync_touched t on t.id = cp.product_id
    join menu_catalogs c on c.id = cp.catalog_id and c.feedme_catalog_name is null
    join menu_variants v on v.product_id = cp.product_id and v.is_active
   where cp.availability <> 'hidden'
     and not exists (select 1 from catalog_variant_prices x where x.catalog_id = cp.catalog_id and x.variant_id = v.id);
  v_count := v_count || jsonb_build_object('pricesMissingInCraftCatalogs', n);

  return v_count;
end $$;
revoke all on function menu_sync_feedme(jsonb) from public, anon;
grant execute on function menu_sync_feedme(jsonb) to authenticated;

-- The menu as the sync compares it (MenuState in feedmeSync.ts): only rows with Feedme ids.
create or replace function menu_feedme_state() returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if not has_menu_cap('manage_menu') then
    raise exception 'Not allowed to change the menu';
  end if;
  return jsonb_build_object(
    'categories', coalesce((select jsonb_agg(name order by name) from menu_categories), '[]'),
    'products', coalesce((
      select jsonb_agg(jsonb_build_object('feedmeId', p.feedme_product_id, 'name', p.name, 'internalName', p.internal_name,
               'description', p.description, 'category', mc.name, 'availability', p.availability,
               'isAddon', p.is_addon, 'isActive', p.is_active) order by p.feedme_product_id)
        from menu_products p left join menu_categories mc on mc.id = p.category_id
       where p.feedme_product_id is not null), '[]'),
    'variants', coalesce((
      select jsonb_agg(jsonb_build_object('productFeedmeId', p.feedme_product_id, 'key', v.feedme_variant_key,
               'name', v.name, 'priceSen', v.price_sen, 'isActive', v.is_active))
        from menu_variants v join menu_products p on p.id = v.product_id
       where p.feedme_product_id is not null), '[]'),
    'groups', coalesce((
      select jsonb_agg(jsonb_build_object('feedmeId', g.feedme_group_id, 'name', g.name, 'min', g.min_select,
               'max', g.max_select, 'stackable', g.stackable))
        from modifier_groups g where g.feedme_group_id is not null), '[]'),
    'options', coalesce((
      select jsonb_agg(jsonb_build_object('groupFeedmeId', g.feedme_group_id, 'productFeedmeId', p.feedme_product_id,
               'variantKey', o.feedme_variant_key, 'name', o.name, 'priceSen', o.price_delta_sen,
               'isDefault', o.is_default, 'availability', o.availability))
        from modifier_options o join modifier_groups g on g.id = o.group_id join menu_products p on p.id = o.product_id
       where g.feedme_group_id is not null and p.feedme_product_id is not null), '[]'),
    'links', coalesce((
      select jsonb_agg(jsonb_build_object('productFeedmeId', p.feedme_product_id, 'groupFeedmeId', g.feedme_group_id))
        from product_modifier_groups l join menu_products p on p.id = l.product_id join modifier_groups g on g.id = l.group_id
       where p.feedme_product_id is not null and g.feedme_group_id is not null), '[]'),
    'catalogs', coalesce((select jsonb_agg(feedme_catalog_name order by feedme_catalog_name)
                            from menu_catalogs where feedme_catalog_name is not null), '[]'),
    'catalogProducts', coalesce((
      select jsonb_agg(jsonb_build_object('catalog', c.feedme_catalog_name, 'productFeedmeId', p.feedme_product_id,
               'availability', cp.availability))
        from catalog_products cp join menu_catalogs c on c.id = cp.catalog_id join menu_products p on p.id = cp.product_id
       where c.feedme_catalog_name is not null and p.feedme_product_id is not null), '[]'),
    'catalogPrices', coalesce((
      select jsonb_agg(jsonb_build_object('catalog', c.feedme_catalog_name, 'productFeedmeId', p.feedme_product_id,
               'variantKey', v.feedme_variant_key, 'priceSen', x.price_sen))
        from catalog_variant_prices x join menu_catalogs c on c.id = x.catalog_id
        join menu_variants v on v.id = x.variant_id join menu_products p on p.id = v.product_id
       where c.feedme_catalog_name is not null and p.feedme_product_id is not null), '[]'),
    'optionPrices', coalesce((
      select jsonb_agg(jsonb_build_object('catalog', c.feedme_catalog_name, 'groupFeedmeId', g.feedme_group_id,
               'productFeedmeId', p.feedme_product_id, 'variantKey', o.feedme_variant_key, 'priceSen', x.price_delta_sen))
        from catalog_option_prices x join menu_catalogs c on c.id = x.catalog_id
        join modifier_options o on o.id = x.option_id join modifier_groups g on g.id = o.group_id
        join menu_products p on p.id = o.product_id
       where c.feedme_catalog_name is not null and g.feedme_group_id is not null and p.feedme_product_id is not null), '[]'));
end $$;
revoke all on function menu_feedme_state() from public, anon;
grant execute on function menu_feedme_state() to authenticated;
