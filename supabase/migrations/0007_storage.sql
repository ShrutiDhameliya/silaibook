-- 0007: private storage buckets. Path convention: {boutique_id}/{order_or_appointment_id}/{uuid}.{ext}
-- Members can read (needed to create signed URLs with the user's session).
-- Only the owner uploads order media. Booking photos are uploaded by the server (service_role).

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values
  ('order-media', 'order-media', false, 15728640,
   array['image/jpeg', 'image/png', 'image/webp', 'audio/mpeg', 'audio/mp4', 'audio/webm', 'audio/ogg']),
  ('booking-photos', 'booking-photos', false, 5242880,
   array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;

create policy order_media_read on storage.objects for select to authenticated
  using (
    bucket_id = 'order-media'
    and app.is_member(((storage.foldername(name))[1])::uuid)
  );
create policy order_media_insert on storage.objects for insert to authenticated
  with check (
    bucket_id = 'order-media'
    and app.is_owner(((storage.foldername(name))[1])::uuid)
  );
create policy order_media_delete on storage.objects for delete to authenticated
  using (
    bucket_id = 'order-media'
    and app.is_owner(((storage.foldername(name))[1])::uuid)
  );

create policy booking_photos_read on storage.objects for select to authenticated
  using (
    bucket_id = 'booking-photos'
    and app.is_member(((storage.foldername(name))[1])::uuid)
  );
