-- ============================================================================
-- Handbook: pictures in articles, and an order for articles (2026-12-10). Idempotent.
-- Runs after migration-2026-12-09-handbook.sql.
-- Spec: docs/superpowers/specs/2026-12-09-handbook-design.md ("Pictures", "Article order")
-- ============================================================================

-- Lower comes first inside a category; ties fall back to the title.
alter table handbook_articles add column if not exists sort_order int not null default 0;

-- ---------------------------------------------------------------------------
-- Pictures: private bucket, signed URLs only.
-- An article stores the picture's path, never a URL; the app signs it on read.
-- Any live staff member may read a picture (they are SOP illustrations, found
-- only through an article they can open); only Handbook editors add or remove.
-- ---------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('handbook-images', 'handbook-images', false, 5242880, array['image/jpeg','image/png','image/webp'])
on conflict (id) do update
  set public = false,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "handbook_images_select" on storage.objects;
create policy "handbook_images_select" on storage.objects for select to authenticated
  using (bucket_id = 'handbook-images' and public.handbook_is_live_staff());

drop policy if exists "handbook_images_insert" on storage.objects;
create policy "handbook_images_insert" on storage.objects for insert to authenticated
  with check (bucket_id = 'handbook-images' and public.has_handbook_cap('manage_handbook'));

drop policy if exists "handbook_images_delete" on storage.objects;
create policy "handbook_images_delete" on storage.objects for delete to authenticated
  using (bucket_id = 'handbook-images' and public.has_handbook_cap('manage_handbook'));
