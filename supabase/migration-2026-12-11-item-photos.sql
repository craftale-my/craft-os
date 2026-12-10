-- Item photos: one photo per stock item, so staff can recognise what they are ordering.
-- Same pattern as menu photos (migration-2026-10-24-pos-slots-photos.sql): a path in a
-- public bucket, resized in the browser before upload. Safe to run again.

-- ── Item photo: a path in the item-images bucket ────────────────────────────
alter table items add column if not exists image_path text;
alter table items add column if not exists image_updated_at timestamptz;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'items_image_path_check') then
    alter table items add constraint items_image_path_check
      check (image_path is null or image_path ~ '^items/[0-9a-f-]{36}/[A-Za-z0-9]{8,64}\.(webp|jpg)$');
  end if;
end $$;

-- ── Storage: bucket item-images, public read, Manage procurement writes ─────
-- Files are items/<item_id>/<random>.webp (or .jpg where the browser cannot make WebP),
-- already resized to 800 px wide in the browser: 2 MB is a generous ceiling.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('item-images', 'item-images', true, 2097152, array['image/webp', 'image/jpeg'])
on conflict (id) do update
  set public = excluded.public, file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

-- Signed-in staff only (upload and remove need it). Pages show photos through the
-- public URL (/object/public/…), which needs no policy; the bucket cannot be listed by anon.
drop policy if exists "item_images_read" on storage.objects;
create policy "item_images_read" on storage.objects for select to authenticated
  using (bucket_id = 'item-images');

drop policy if exists "item_images_insert" on storage.objects;
create policy "item_images_insert" on storage.objects for insert to authenticated
  with check (bucket_id = 'item-images' and (storage.foldername(name))[1] = 'items'
              and public.has_procurement_cap('manage_procurement'));

drop policy if exists "item_images_update" on storage.objects;
create policy "item_images_update" on storage.objects for update to authenticated
  using (bucket_id = 'item-images' and public.has_procurement_cap('manage_procurement'))
  with check (bucket_id = 'item-images' and (storage.foldername(name))[1] = 'items'
              and public.has_procurement_cap('manage_procurement'));

-- Never a file an item still points at: the app deletes a file only after the item's
-- pointer has moved off it. A refused delete removes nothing and raises nothing.
drop policy if exists "item_images_delete" on storage.objects;
create policy "item_images_delete" on storage.objects for delete to authenticated
  using (bucket_id = 'item-images' and public.has_procurement_cap('manage_procurement')
         and not exists (select 1 from public.items i where i.image_path = objects.name));
