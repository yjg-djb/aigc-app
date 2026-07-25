-- AI design outputs are user-private working assets. They are written only by
-- the trusted API and served through short-lived signed URLs.
update storage.buckets
set
  public = false,
  file_size_limit = 10485760,
  allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp']::text[]
where id = 'ai-assets';

drop policy if exists "public reads generated assets" on storage.objects;
drop policy if exists "users upload generated assets" on storage.objects;
drop policy if exists "users update own generated assets" on storage.objects;
drop policy if exists "users delete own generated assets" on storage.objects;
