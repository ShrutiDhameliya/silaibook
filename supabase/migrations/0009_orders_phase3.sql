-- 0009: Phase 3 orders, uploads, customer link, design confirmation, rate limiting.
-- New file; 0001-0008 are applied and never edited. Functions and policies from
-- earlier migrations that change here are replaced explicitly (marked REPLACES).

-- ---------------------------------------------------------------------------
-- 1. Shop language for customer messages (WhatsApp). Owner-editable.
-- ---------------------------------------------------------------------------
alter table public.boutiques
  add column locale text not null default 'gu' check (locale in ('en', 'hi', 'gu'));
grant update (locale) on public.boutiques to authenticated;

-- ---------------------------------------------------------------------------
-- 2. The browser picks the order id so uploads can use it in their path before
--    the order row exists. Only create_order inserts orders from the app.
-- ---------------------------------------------------------------------------
grant insert (id) on public.orders to authenticated;

-- ---------------------------------------------------------------------------
-- 3. Storage: bucket limit 10 MB (largest allowed file), phone recorder types.
--    Per-type limits (images 10 MB, voice 5 MB) are checked by
--    app.check_order_media when a file is attached to an order.
-- ---------------------------------------------------------------------------
update storage.buckets
set file_size_limit = 10485760,
    allowed_mime_types = array[
      'image/jpeg', 'image/png', 'image/webp',
      'audio/mpeg', 'audio/mp4', 'audio/x-m4a', 'audio/aac', 'audio/webm', 'audio/ogg'
    ]
where id = 'order-media';

-- REPLACES the order_media_insert policy of 0007: the whole path must be
-- {boutique uuid}/{order uuid}/{random uuid}.{allowed ext}, and the caller
-- must own the boutique in the first folder.
drop policy if exists order_media_insert on storage.objects;
create policy order_media_insert on storage.objects for insert to authenticated
  with check (
    bucket_id = 'order-media'
    and name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png|webp|mp3|m4a|aac|webm|ogg)$'
    and app.is_owner(((storage.foldername(name))[1])::uuid)
  );

-- Checks one uploaded file before it is attached to an order: path inside this
-- boutique and order, the object exists, and its recorded type and size fit.
-- Runs as the caller (owner reads storage.objects through order_media_read).
create or replace function app.check_order_media(p_boutique uuid, p_order uuid, p_type text, p_path text)
returns void
language plpgsql
stable
set search_path = ''
as $$
declare
  max_size bigint;
  mimes text[];
  obj record;
begin
  if p_type in ('cloth', 'design') then
    max_size := 10485760;
    mimes := array['image/jpeg', 'image/png', 'image/webp'];
  elsif p_type = 'voice' then
    max_size := 5242880;
    mimes := array['audio/mpeg', 'audio/mp4', 'audio/x-m4a', 'audio/aac', 'audio/webm', 'audio/ogg'];
  else
    raise exception 'Invalid media type' using errcode = '22023';
  end if;

  if p_path is null or p_path !~ ('^' || p_boutique::text || '/' || p_order::text
      || '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png|webp|mp3|m4a|aac|webm|ogg)$') then
    raise exception 'Invalid media path' using errcode = '22023';
  end if;

  select (o.metadata ->> 'size')::bigint as size, split_part(o.metadata ->> 'mimetype', ';', 1) as mimetype
  into obj
  from storage.objects o
  where o.bucket_id = 'order-media' and o.name = p_path;
  if not found then
    raise exception 'Uploaded file not found' using errcode = 'P0002';
  end if;
  if obj.size is null or obj.size > max_size then
    raise exception 'File is too large' using errcode = '22023';
  end if;
  if obj.mimetype is null or not (obj.mimetype = any (mimes)) then
    raise exception 'Wrong file type' using errcode = '22023';
  end if;
end;
$$;

-- REPLACES app.order_media_bump of 0005: identical, except that it does not
-- bump the design version while create_order attaches the first media, so a
-- new order starts at version 1. Later adds and removes still bump.
create or replace function app.order_media_bump()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  t text;
  oid uuid;
begin
  if coalesce(current_setting('app.creating_order', true), '') = 'on' then
    return null;
  end if;
  if tg_op = 'DELETE' then
    t := old.type;
    oid := old.order_id;
  else
    t := new.type;
    oid := new.order_id;
  end if;
  if t in ('cloth', 'design') then
    perform set_config('app.bump_design', 'on', true);
    update public.orders set updated_at = now() where id = oid;
    perform set_config('app.bump_design', 'off', true);
  end if;
  return null;
end;
$$;

-- Today in the shop's time zone (all boutiques are in India in v1).
create or replace function app.today_ist()
returns date
language sql
stable
set search_path = ''
as $$
  select (now() at time zone 'Asia/Kolkata')::date;
$$;

-- ---------------------------------------------------------------------------
-- 4. Orders: create, edit, add and remove media. All run as the caller, owner
--    only, so the grants and RLS of 0006 still apply. Each call is one
--    transaction.
-- ---------------------------------------------------------------------------
create or replace function public.create_order(
  p_id uuid,
  p_customer_id uuid,
  p_garment_type text,
  p_measurement_id uuid,
  p_design_notes text,
  p_due_date date,
  p_total numeric,
  p_advance numeric default 0,
  p_advance_method text default null,
  p_media jsonb default '[]'::jsonb
)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  b uuid;
  item jsonb;
  images int := 0;
  voices int := 0;
  advance numeric := coalesce(p_advance, 0);
begin
  select m.boutique_id into b
  from public.members m
  where m.user_id = (select auth.uid()) and m.role = 'owner';
  if b is null then
    raise exception 'Only the shop owner can create orders' using errcode = '42501';
  end if;
  if p_id is null then
    raise exception 'Order id is required' using errcode = '22023';
  end if;
  if p_total is null or p_total < 0 then
    raise exception 'Invalid total' using errcode = '23514';
  end if;
  if advance < 0 or advance > p_total then
    raise exception 'The advance must be between 0 and the total' using errcode = '23514';
  end if;
  if advance > 0 and p_advance_method is null then
    raise exception 'Payment method is required for an advance' using errcode = '23514';
  end if;
  if p_due_date is null or p_due_date < app.today_ist() then
    raise exception 'The due date is in the past' using errcode = '23514';
  end if;
  if p_media is null or jsonb_typeof(p_media) <> 'array' then
    raise exception 'Invalid media list' using errcode = '22023';
  end if;

  for item in select value from jsonb_array_elements(p_media) loop
    perform app.check_order_media(b, p_id, item ->> 'type', item ->> 'path');
    if item ->> 'type' = 'voice' then voices := voices + 1; else images := images + 1; end if;
  end loop;
  if images = 0 then
    raise exception 'At least one photo is required' using errcode = '23514';
  end if;
  if images > 10 or voices > 1 then
    raise exception 'At most 10 photos and 1 voice note' using errcode = '23514';
  end if;

  insert into public.orders (id, boutique_id, customer_id, measurement_id, garment_type, design_notes, due_date)
  values (p_id, b, p_customer_id, p_measurement_id, btrim(p_garment_type), nullif(btrim(p_design_notes), ''), p_due_date);

  perform set_config('app.creating_order', 'on', true);
  insert into public.order_media (boutique_id, order_id, type, file_path)
  select b, p_id, e ->> 'type', e ->> 'path' from jsonb_array_elements(p_media) e;
  perform set_config('app.creating_order', 'off', true);

  insert into public.order_amounts (order_id, boutique_id, total) values (p_id, b, p_total);
  if advance > 0 then
    insert into public.payments (boutique_id, order_id, amount, method, kind)
    values (b, p_id, advance, p_advance_method, 'advance');
  end if;
  return p_id;
end;
$$;

-- Edit design fields, due date and total. A changed garment, notes or
-- measurement bumps the design version (trigger from 0005).
create or replace function public.update_order(
  p_id uuid,
  p_garment_type text,
  p_measurement_id uuid,
  p_design_notes text,
  p_due_date date,
  p_total numeric
)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v record;
  paid numeric;
begin
  select o.boutique_id, o.due_date into v from public.orders o where o.id = p_id;
  if not found then
    raise exception 'Order not found' using errcode = 'P0002';
  end if;
  if not app.is_owner(v.boutique_id) then
    raise exception 'Only the shop owner can edit orders' using errcode = '42501';
  end if;
  if p_due_date is null or (p_due_date is distinct from v.due_date and p_due_date < app.today_ist()) then
    raise exception 'The due date is in the past' using errcode = '23514';
  end if;
  select coalesce(sum(p.amount), 0) into paid from public.payments p where p.order_id = p_id;
  if p_total is null or p_total < paid then
    raise exception 'The total cannot be less than what was paid' using errcode = '23514';
  end if;

  update public.orders
  set garment_type = btrim(p_garment_type),
      measurement_id = p_measurement_id,
      design_notes = nullif(btrim(p_design_notes), ''),
      due_date = p_due_date
  where id = p_id;
  update public.order_amounts set total = p_total where order_id = p_id;
end;
$$;

create or replace function public.add_order_media(p_order_id uuid, p_type text, p_path text)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  b uuid;
  new_id uuid;
begin
  select o.boutique_id into b from public.orders o where o.id = p_order_id;
  if b is null then
    raise exception 'Order not found' using errcode = 'P0002';
  end if;
  if not app.is_owner(b) then
    raise exception 'Only the shop owner can change photos' using errcode = '42501';
  end if;
  perform app.check_order_media(b, p_order_id, p_type, p_path);
  if p_type = 'voice' and exists (select 1 from public.order_media m where m.order_id = p_order_id and m.type = 'voice') then
    raise exception 'Only one voice note per order' using errcode = '23514';
  end if;
  if p_type <> 'voice' and (select count(*) from public.order_media m where m.order_id = p_order_id and m.type <> 'voice') >= 10 then
    raise exception 'At most 10 photos' using errcode = '23514';
  end if;
  insert into public.order_media (boutique_id, order_id, type, file_path)
  values (b, p_order_id, p_type, p_path)
  returning id into new_id;
  return new_id;
end;
$$;

-- Removes the row and returns the storage path so the app can delete the file.
-- The last photo cannot be removed (a photo is required).
create or replace function public.remove_order_media(p_media_id uuid)
returns text
language plpgsql
security invoker
set search_path = ''
as $$
declare
  m record;
begin
  select om.boutique_id, om.order_id, om.type, om.file_path into m from public.order_media om where om.id = p_media_id;
  if not found then
    raise exception 'Media not found' using errcode = 'P0002';
  end if;
  if not app.is_owner(m.boutique_id) then
    raise exception 'Only the shop owner can change photos' using errcode = '42501';
  end if;
  if m.type <> 'voice'
     and (select count(*) from public.order_media x where x.order_id = m.order_id and x.type <> 'voice') <= 1 then
    raise exception 'An order needs at least one photo' using errcode = '23514';
  end if;
  delete from public.order_media where id = p_media_id;
  return m.file_path;
end;
$$;

-- ---------------------------------------------------------------------------
-- 5. Customer link. Called only by the server with the service role, after it
--    checked the token format and the rate limit.
-- ---------------------------------------------------------------------------

-- A link stops working 30 days after the order was delivered.
create or replace function app.link_expired(p_order uuid, p_status text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_status = 'delivered'
     and coalesce(
       (select max(h.created_at) from public.status_history h where h.order_id = p_order and h.status = 'delivered'),
       now()
     ) < now() - interval '30 days';
$$;

-- Exactly what the customer page may show. No ids, no customer, no phone, no
-- amounts, no voice notes. Media paths are for the server to sign; the page
-- never receives them. Returns null for a wrong or expired token.
create or replace function public.get_order_for_link(p_token text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v public.orders%rowtype;
  shop record;
begin
  if p_token is null or p_token !~ '^[0-9a-f]{64}$' then
    return null;
  end if;
  select o.* into v
  from public.orders o
  join public.order_tokens t on t.order_id = o.id
  where t.token = p_token;
  if not found or app.link_expired(v.id, v.status) then
    return null;
  end if;
  select b.name, b.locale into shop from public.boutiques b where b.id = v.boutique_id;
  return jsonb_build_object(
    'shop_name', shop.name,
    'shop_locale', shop.locale,
    'garment_type', v.garment_type,
    'design_notes', v.design_notes,
    'due_date', v.due_date,
    'status', v.status,
    'design_version', v.design_version,
    'history', (
      select coalesce(jsonb_agg(jsonb_build_object('status', h.status, 'at', h.created_at) order by h.created_at, h.id), '[]'::jsonb)
      from public.status_history h where h.order_id = v.id
    ),
    'media', (
      select coalesce(jsonb_agg(jsonb_build_object('type', m.type, 'path', m.file_path) order by m.created_at, m.id), '[]'::jsonb)
      from public.order_media m where m.order_id = v.id and m.type in ('cloth', 'design')
    ),
    'response', (
      select jsonb_build_object('response', c.response, 'note', c.note, 'at', c.created_at)
      from public.confirmations c where c.order_id = v.id and c.design_version = v.design_version
    )
  );
end;
$$;

-- respond_to_design (0005) plus: the customer answers the version they saw.
-- A changed design raises SB409 so the page can reload; expired links are
-- refused like wrong ones.
create or replace function public.respond_to_design_version(p_token text, p_version int, p_response text, p_note text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v record;
begin
  if p_token is null or p_token !~ '^[0-9a-f]{64}$' then
    raise exception 'Invalid link' using errcode = 'P0002';
  end if;
  select o.id, o.status, o.design_version into v
  from public.orders o
  join public.order_tokens t on t.order_id = o.id
  where t.token = p_token
  for update of o;
  if not found or app.link_expired(v.id, v.status) then
    raise exception 'Invalid link' using errcode = 'P0002';
  end if;
  if p_version is distinct from v.design_version then
    raise exception 'The design changed' using errcode = 'SB409';
  end if;
  return public.respond_to_design(p_token, p_response, p_note);
end;
$$;

-- ---------------------------------------------------------------------------
-- 6. Rate limiting shared by every server instance (fixed window).
--    Keys are SHA-256 hashes made by the app; no IP address is stored.
-- ---------------------------------------------------------------------------
create table app.rate_limits (
  key text primary key check (char_length(key) between 1 and 200),
  window_start timestamptz not null,
  count int not null check (count >= 1)
);
alter table app.rate_limits enable row level security;
revoke all on table app.rate_limits from public, anon, authenticated;

-- Counts one hit and returns true while the key is within its limit.
create or replace function public.rate_limit_hit(p_key text, p_limit int, p_window_seconds int)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  ws timestamptz;
  c int;
begin
  if p_key is null or char_length(p_key) not between 1 and 200
     or p_limit is null or p_limit < 1
     or p_window_seconds is null or p_window_seconds not between 1 and 86400 then
    raise exception 'Invalid rate limit arguments' using errcode = '22023';
  end if;
  ws := to_timestamp(floor(extract(epoch from now()) / p_window_seconds) * p_window_seconds);
  insert into app.rate_limits as r (key, window_start, count)
  values (p_key, ws, 1)
  on conflict (key) do update
    set count = case when r.window_start = excluded.window_start then r.count + 1 else 1 end,
        window_start = excluded.window_start
  returning r.count into c;
  -- Occasional cleanup of old windows.
  if random() < 0.01 then
    delete from app.rate_limits where window_start < now() - interval '1 day';
  end if;
  return c <= p_limit;
end;
$$;

-- ---------------------------------------------------------------------------
-- 7. Grants. Nothing new is callable by anon. Link and rate-limit functions
--    are service_role only.
-- ---------------------------------------------------------------------------
revoke all on function app.check_order_media(uuid, uuid, text, text) from public;
revoke all on function app.today_ist() from public;
revoke all on function app.link_expired(uuid, text) from public;
grant execute on function app.check_order_media(uuid, uuid, text, text) to authenticated;
grant execute on function app.today_ist() to authenticated;

revoke all on function public.create_order(uuid, uuid, text, uuid, text, date, numeric, numeric, text, jsonb) from public, anon;
revoke all on function public.update_order(uuid, text, uuid, text, date, numeric) from public, anon;
revoke all on function public.add_order_media(uuid, text, text) from public, anon;
revoke all on function public.remove_order_media(uuid) from public, anon;
grant execute on function public.create_order(uuid, uuid, text, uuid, text, date, numeric, numeric, text, jsonb) to authenticated;
grant execute on function public.update_order(uuid, text, uuid, text, date, numeric) to authenticated;
grant execute on function public.add_order_media(uuid, text, text) to authenticated;
grant execute on function public.remove_order_media(uuid) to authenticated;

revoke all on function public.get_order_for_link(text) from public, anon, authenticated;
revoke all on function public.respond_to_design_version(text, int, text, text) from public, anon, authenticated;
revoke all on function public.rate_limit_hit(text, int, int) from public, anon, authenticated;
grant execute on function public.get_order_for_link(text) to service_role;
grant execute on function public.respond_to_design_version(text, int, text, text) to service_role;
grant execute on function public.rate_limit_hit(text, int, int) to service_role;
