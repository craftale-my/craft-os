-- Self-check for migration-2026-12-10-menu-feedme-sync.sql. Run on craft-os-dev after it.
-- Everything is rolled back. Success = a result row "VERIFY OK".
begin;

do $$
declare
  v_owner uuid := '76cbcf9f-905e-450d-9f5e-1c9e72a9373d';   -- dev test login (owner)
  v_cat uuid; v_cake uuid; v_egg uuid; v_old uuid; v_group uuid; v_craft_group uuid;
  v_reg uuid; v_big uuid; v_cos uuid; v_egg_var uuid; v_opt_egg uuid; v_opt_old uuid; v_opt_craft uuid;
  c_cafe uuid; c_mine uuid;
  v_res jsonb; v_state jsonb; v_changes jsonb; v_text text; n integer;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', v_owner, 'role', 'authenticated')::text, true);
  if not has_menu_cap('manage_menu') then raise exception 'FAIL fixture: the test login (owner) lacks manage_menu'; end if;

  -- ── fixture: a Feedme menu with Craft OS's own settings on top ──────────────────
  insert into menu_categories(name) values ('VERIFY SYNC Cakes') returning id into v_cat;
  insert into menu_products(feedme_product_id, name, category_id, takeaway_fee_sen, sst_rate_bp, print_route)
    values ('verify-sync-cake', 'Sync Cake', v_cat, 100, 0, 'kitchen') returning id into v_cake;
  insert into menu_products(feedme_product_id, name, category_id, is_addon) values ('verify-sync-egg', 'Sync Egg', v_cat, true) returning id into v_egg;
  insert into menu_products(feedme_product_id, name, category_id, is_active) values ('verify-sync-old', 'Sync Old', v_cat, false) returning id into v_old;
  insert into menu_variants(product_id, feedme_variant_key, name, price_sen) values (v_cake, '', 'Regular', 1500) returning id into v_reg;
  insert into menu_variants(product_id, feedme_variant_key, name, price_sen) values (v_cake, 'k-big', 'Big', 4000) returning id into v_big;
  insert into menu_variants(product_id, feedme_variant_key, name, price_sen) values (v_cake, 'cos-verify', 'Made here', 900) returning id into v_cos;
  insert into menu_variants(product_id, feedme_variant_key, name, price_sen) values (v_egg, '', 'Regular', 300) returning id into v_egg_var;
  insert into menu_variants(product_id, feedme_variant_key, name, price_sen) values (v_old, '', 'Regular', 500);
  insert into modifier_groups(feedme_group_id, name, min_select, max_select) values ('verify-sync-g', 'Sync Add-on', 0, 3) returning id into v_group;
  insert into modifier_groups(name, min_select, max_select) values ('Sync Craft group', 0, 1) returning id into v_craft_group;
  insert into modifier_options(group_id, product_id, name, price_delta_sen) values (v_group, v_egg, 'Sync Egg', 300) returning id into v_opt_egg;
  insert into modifier_options(group_id, product_id, name, price_delta_sen) values (v_group, v_old, 'Sync Old', 500) returning id into v_opt_old;
  insert into modifier_options(group_id, product_id, name, price_delta_sen) values (v_craft_group, v_egg, 'Sync Egg', 200) returning id into v_opt_craft;
  insert into product_modifier_groups(product_id, group_id) values (v_cake, v_group), (v_cake, v_craft_group);
  insert into menu_catalogs(name, feedme_catalog_name) values ('VERIFY SYNC Cafe', 'VERIFY SYNC Cafe') returning id into c_cafe;
  insert into menu_catalogs(name) values ('VERIFY SYNC Mine') returning id into c_mine;
  insert into catalog_products(catalog_id, product_id, availability) values (c_cafe, v_cake, 'all'), (c_mine, v_cake, 'all');
  insert into catalog_variant_prices(catalog_id, variant_id, price_sen) values
    (c_cafe, v_reg, 1500), (c_cafe, v_big, 4000), (c_cafe, v_cos, 900), (c_mine, v_reg, 1400), (c_mine, v_big, 3900), (c_mine, v_cos, 800);
  insert into catalog_option_prices(catalog_id, option_id, price_delta_sen) values (c_cafe, v_opt_egg, 250);

  -- ── S1. the state reader sends only Feedme rows ────────────────────────────────
  v_state := menu_feedme_state();
  if not exists (select 1 from jsonb_array_elements(v_state->'products') e where e->>'feedmeId' = 'verify-sync-old' and e->>'isActive' = 'false')
     or exists (select 1 from jsonb_array_elements(v_state->'options') e where e->>'name' = 'Sync Egg' and (e->>'priceSen')::int = 200)
     or not exists (select 1 from jsonb_array_elements(v_state->'catalogs') e where e #>> '{}' = 'VERIFY SYNC Cafe')
     or exists (select 1 from jsonb_array_elements(v_state->'catalogs') e where e #>> '{}' = 'VERIFY SYNC Mine') then
    raise exception 'FAIL S1: state %', v_state;
  end if;

  -- ── S2. a sync changes what Feedme changed and keeps what Craft OS owns ────────
  v_changes := $j${
    "categories": [{"name": "VERIFY SYNC Seasonal", "sortOrder": 5}],
    "products": [
      {"feedmeId": "verify-sync-cake", "name": "Sync Yam Cake", "internalName": null, "description": "new", "category": "VERIFY SYNC Seasonal",
       "availability": "counter_only", "isAddon": false, "isNew": false, "takeawayFeeSen": 0, "sortOrder": 0},
      {"feedmeId": "verify-sync-box", "name": "Sync Box", "internalName": null, "description": null, "category": "VERIFY SYNC Seasonal",
       "availability": "all", "isAddon": false, "isNew": true, "takeawayFeeSen": 100, "sortOrder": 9}],
    "variants": [
      {"productFeedmeId": "verify-sync-cake", "key": "", "name": "Regular", "priceSen": 1600, "sortOrder": 0},
      {"productFeedmeId": "verify-sync-box", "key": "", "name": "Regular", "priceSen": 4500, "sortOrder": 0}],
    "variantsOff": [{"productFeedmeId": "verify-sync-cake", "key": "k-big"}],
    "groups": [{"feedmeId": "verify-sync-g", "name": "Sync Add-on", "min": 0, "max": 2, "stackable": false, "sortOrder": 0}],
    "options": [{"groupFeedmeId": "verify-sync-g", "productFeedmeId": "verify-sync-egg", "variantKey": "", "name": "Sync Egg", "priceSen": 350,
                 "isDefault": false, "availability": "all", "sortOrder": 0}],
    "optionsHidden": [{"groupFeedmeId": "verify-sync-g", "productFeedmeId": "verify-sync-old", "variantKey": ""}],
    "linksAdd": [{"productFeedmeId": "verify-sync-box", "groupFeedmeId": "verify-sync-g", "sortOrder": 0}],
    "linksRemove": [{"productFeedmeId": "verify-sync-cake", "groupFeedmeId": "verify-sync-g"}],
    "catalogs": [{"name": "VERIFY SYNC Grab", "sortOrder": 3}],
    "catalogProducts": [
      {"catalog": "VERIFY SYNC Cafe", "productFeedmeId": "verify-sync-box", "availability": "all", "sortOrder": 1},
      {"catalog": "VERIFY SYNC Grab", "productFeedmeId": "verify-sync-cake", "availability": "all", "sortOrder": 0}],
    "catalogPrices": [
      {"catalog": "VERIFY SYNC Cafe", "productFeedmeId": "verify-sync-cake", "variantKey": "", "priceSen": 1600},
      {"catalog": "VERIFY SYNC Cafe", "productFeedmeId": "verify-sync-box", "variantKey": "", "priceSen": 4500},
      {"catalog": "VERIFY SYNC Grab", "productFeedmeId": "verify-sync-cake", "variantKey": "", "priceSen": 1900},
      {"catalog": "VERIFY SYNC Grab", "productFeedmeId": "verify-sync-cake", "variantKey": "cos-verify", "priceSen": 1100}],
    "optionPrices": [],
    "optionPricesRemove": [{"catalog": "VERIFY SYNC Cafe", "groupFeedmeId": "verify-sync-g", "productFeedmeId": "verify-sync-egg", "variantKey": ""}]
  }$j$::jsonb;
  v_res := menu_sync_feedme(v_changes);
  if (v_res->>'productsAdded')::int <> 1 or (v_res->>'productsChanged')::int <> 1 or (v_res->>'sizesOff')::int <> 1
     or (v_res->>'optionsHidden')::int <> 1 or (v_res->>'linksRemoved')::int <> 1 or (v_res->>'optionPricesRemoved')::int <> 1 then
    raise exception 'FAIL S2: counts %', v_res;
  end if;
  -- Feedme's fields changed
  select name || '/' || availability || '/' || coalesce(description, '-') || '/' || (select name from menu_categories where id = category_id)
    into v_text from menu_products where id = v_cake;
  if v_text is distinct from 'Sync Yam Cake/counter_only/new/VERIFY SYNC Seasonal' then raise exception 'FAIL S2: product %', v_text; end if;
  -- Craft OS's fields kept: takeaway fee, SST, print route
  if (select takeaway_fee_sen from menu_products where id = v_cake) <> 100 or (select sst_rate_bp from menu_products where id = v_cake) <> 0
     or (select print_route from menu_products where id = v_cake) is distinct from 'kitchen' then
    raise exception 'FAIL S2: the takeaway fee, SST or print route was overwritten';
  end if;
  -- the new product takes Feedme's fee
  if (select takeaway_fee_sen from menu_products where feedme_product_id = 'verify-sync-box') <> 100 then raise exception 'FAIL S2: new product fee'; end if;
  -- sizes: repriced in place, Big off, the cos- size untouched
  if (select price_sen from menu_variants where id = v_reg) <> 1600 or (select is_active from menu_variants where id = v_big)
     or not (select is_active from menu_variants where id = v_cos) then
    raise exception 'FAIL S2: sizes';
  end if;
  -- options keep their ids (so their recipes stay); the dropped one is hidden, not deleted
  if (select price_delta_sen from modifier_options where id = v_opt_egg) <> 350
     or (select availability from modifier_options where id = v_opt_old) <> 'hidden'
     or (select price_delta_sen from modifier_options where id = v_opt_craft) <> 200 then
    raise exception 'FAIL S2: options';
  end if;
  -- links: the Feedme group is gone from the cake, the Craft OS group stays, the box gained it
  select string_agg(g.name, ',' order by g.name) into v_text from product_modifier_groups l join modifier_groups g on g.id = l.group_id where l.product_id = v_cake;
  if v_text is distinct from 'Sync Craft group' then raise exception 'FAIL S2: cake links %', v_text; end if;
  if not exists (select 1 from product_modifier_groups l join menu_products p on p.id = l.product_id
                  where p.feedme_product_id = 'verify-sync-box' and l.group_id = v_group) then
    raise exception 'FAIL S2: the box was not linked';
  end if;
  -- catalogs: new Grab catalog sells the cake; the Craft OS catalog's own price untouched; own add-on price gone
  if (select price_sen from catalog_variant_prices x join menu_catalogs c on c.id = x.catalog_id where c.name = 'VERIFY SYNC Grab' and x.variant_id = v_reg) <> 1900
     or (select price_sen from catalog_variant_prices where catalog_id = c_mine and variant_id = v_reg) <> 1400
     or exists (select 1 from catalog_option_prices where catalog_id = c_cafe and option_id = v_opt_egg) then
    raise exception 'FAIL S2: catalog prices';
  end if;

  -- ── S3. a refused sync leaves nothing behind ───────────────────────────────────
  begin
    perform menu_sync_feedme(jsonb_build_object(
      'categories', '[{"name": "VERIFY SYNC Never", "sortOrder": 0}]'::jsonb,
      'variants', '[{"productFeedmeId": "verify-sync-nobody", "key": "", "name": "Regular", "priceSen": 100, "sortOrder": 0}]'::jsonb));
    raise exception 'FAIL S3: an unknown product was accepted';
  exception when raise_exception then
    if sqlerrm not like 'Sync refers to a product that is not in the menu%' then raise; end if;
  end;
  if exists (select 1 from menu_categories where name = 'VERIFY SYNC Never') then raise exception 'FAIL S3: a partial sync stayed'; end if;
  -- a cos- size is never synced
  begin
    perform menu_sync_feedme('{"variants": [{"productFeedmeId": "verify-sync-cake", "key": "cos-verify", "name": "X", "priceSen": 1, "sortOrder": 0}]}'::jsonb);
    raise exception 'FAIL S3: a cos- size was accepted';
  exception when raise_exception then
    if sqlerrm <> 'Invalid sync: sizes made in Craft OS are not synced' then raise; end if;
  end;
  -- a Feedme catalog selling a touched product with no price for an active size is refused
  begin
    perform menu_sync_feedme('{"catalogProducts": [{"catalog": "VERIFY SYNC Grab", "productFeedmeId": "verify-sync-egg", "availability": "all", "sortOrder": 0}]}'::jsonb);
    raise exception 'FAIL S3: a catalog product with no price was accepted';
  exception when raise_exception then
    if sqlerrm not like 'Catalog VERIFY SYNC Grab: Sync Egg / Regular has no price' then raise; end if;
  end;

  -- ── S4. only Edit menu may sync or read ────────────────────────────────────────
  perform set_config('request.jwt.claims', json_build_object('role', 'anon')::text, true);
  begin
    perform menu_sync_feedme('{}'::jsonb);
    raise exception 'FAIL S4: anonymous sync accepted';
  exception when raise_exception then
    if sqlerrm <> 'Not allowed to change the menu' then raise; end if;
  end;
  begin
    perform menu_feedme_state();
    raise exception 'FAIL S4: anonymous read accepted';
  exception when raise_exception then
    if sqlerrm <> 'Not allowed to change the menu' then raise; end if;
  end;
  if has_function_privilege('anon', 'menu_sync_feedme(jsonb)', 'execute') then raise exception 'FAIL S4: anon can execute'; end if;

  raise notice 'VERIFY OK';
end $$;

select 'VERIFY OK' as result;
rollback;
