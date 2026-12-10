-- Item order group: what kind of thing an item is (meat, vegetables, sauces …), so the
-- order page can be filtered. One group per item; null = not grouped yet ("Other").
-- Separate from `category` (raw / packaging / …), which is the costing type.
-- Safe to run again.

alter table items add column if not exists order_group text;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'items_order_group_check') then
    alter table items add constraint items_order_group_check
      check (order_group is null or order_group in (
        'meat', 'seafood', 'frozen', 'vegetables', 'fruit', 'dairy', 'sauces', 'spices',
        'dry', 'beverage', 'baking', 'packaging', 'supplies'));
  end if;
end $$;
create index if not exists items_order_group_idx on items (order_group);
