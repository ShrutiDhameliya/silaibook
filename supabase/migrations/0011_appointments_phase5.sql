-- 0011: Phase 5 appointments. New file; 0001-0010 are applied and never edited.
-- Things replaced from earlier migrations are marked REPLACES.
--
-- Rules implemented here (decisions.md, "Phase 5"):
--  * Opening hours live in boutiques.timings: {"mon":[{"open":"10:00","close":"13:30"}], ...}
--    in the shop's time zone (Asia/Kolkata). A missing or empty day is closed.
--  * ONE function decides which times can be booked: app.free_slots. book_slot,
--    reschedule_booking and reschedule_appointment accept only a starts_at that
--    it returns. Any other time is refused (SB409).
--  * Every function that adds or moves a booking first locks the boutique row
--    (SELECT ... FOR NO KEY UPDATE), so two people booking the last slot at the
--    same moment are processed one after the other.
--  * Owners change bookings only through functions. The direct UPDATE grant of
--    0006 is revoked (it would skip the slot check).
--
-- Error codes raised by the functions below:
--   P0002 unknown, malformed or expired link, or booking not found
--   SB409 the time is not available
--   SB410 the booking (or photo) cannot be changed in its current state
--   SB429 too many active bookings for this phone
--   SB404 uploaded photo not found
--   22023 invalid input
--   42501 not the owner

-- ---------------------------------------------------------------------------
-- 1. Clock. Every rule that depends on "now" reads app.clock() so tests can fix
--    the time by redefining this one function in a test database.
-- ---------------------------------------------------------------------------
create or replace function app.clock()
returns timestamptz
language sql
stable
set search_path = ''
as $$
  select now();
$$;
create or replace function app.iso_utc(t timestamptz)
returns text
language sql
stable
set search_path = ''
as $$
  select to_char(t at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"');
$$;
create or replace function app.ist_date(t timestamptz)
returns text
language sql
stable
set search_path = ''
as $$
  select to_char(t at time zone 'Asia/Kolkata', 'YYYY-MM-DD');
$$;
create or replace function app.ist_time(t timestamptz)
returns text
language sql
stable
set search_path = ''
as $$
  select to_char(t at time zone 'Asia/Kolkata', 'HH24:MI');
$$;
-- A link stops working 30 days after the booking's start.
create or replace function app.appointment_expired(p_starts_at timestamptz)
returns boolean
language sql
stable
set search_path = ''
as $$
  select p_starts_at < app.clock() - interval '30 days';
$$;

-- ---------------------------------------------------------------------------
-- 2. Opening hours format and check.
-- ---------------------------------------------------------------------------
create or replace function app.valid_timings(t jsonb)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
declare
  k text;
  arr jsonb;
  r jsonb;
begin
  if t is null or jsonb_typeof(t) <> 'object' then
    return false;
  end if;
  for k, arr in select e.key, e.value from jsonb_each(t) e loop
    if k not in ('mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun') then
      return false;
    end if;
    if jsonb_typeof(arr) is distinct from 'array' or jsonb_array_length(arr) > 4 then
      return false;
    end if;
    for r in select x.value from jsonb_array_elements(arr) x loop
      if jsonb_typeof(r) is distinct from 'object' then
        return false;
      end if;
      if (select count(*) from jsonb_object_keys(r)) <> 2 then
        return false;
      end if;
      if jsonb_typeof(r -> 'open') is distinct from 'string' or jsonb_typeof(r -> 'close') is distinct from 'string' then
        return false;
      end if;
      if not coalesce((r ->> 'open') ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$', false)
         or not coalesce((r ->> 'close') ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$', false) then
        return false;
      end if;
      if (r ->> 'close') <= (r ->> 'open') then
        return false;
      end if;
    end loop;
    -- Ranges of one day must not overlap (HH:MM strings sort like times).
    if exists (
      select 1
      from jsonb_array_elements(arr) with ordinality a(v, i)
      join jsonb_array_elements(arr) with ordinality b(v, j) on a.i < b.j
      where (a.v ->> 'open') < (b.v ->> 'close') and (b.v ->> 'open') < (a.v ->> 'close')
    ) then
      return false;
    end if;
  end loop;
  return true;
end;
$$;
-- The format was not defined before Phase 5, so any existing value that does
-- not follow it is reset to "closed" (the default).
update public.boutiques set timings = '{}'::jsonb where not app.valid_timings(timings);
alter table public.boutiques
  add constraint boutiques_timings_valid check (app.valid_timings(timings)),
  add constraint boutiques_holidays_count check (cardinality(holidays) <= 400);

-- ---------------------------------------------------------------------------
-- 3. Appointment contacts: the customer's language for WhatsApp messages, and
--    an index for the per-phone limit.
-- ---------------------------------------------------------------------------
alter table public.appointment_contacts
  add column locale text not null default 'en' check (locale in ('en', 'hi', 'gu'));
create index appointment_contacts_phone_idx on public.appointment_contacts (boutique_id, phone);

-- ---------------------------------------------------------------------------
-- 4. Slot maths. The only place that decides what can be booked.
--    * Time zone: dates and times are built as local (Asia/Kolkata) timestamps
--      and converted with AT TIME ZONE 'Asia/Kolkata'. The session or server
--      time zone is never used.
--    * Open slot = inside one opening range, a whole slot_minutes long, on a
--      day that is not a holiday, from today (IST) to today + booking_days,
--      at least 60 minutes from now, with fewer than slot_capacity pending or
--      accepted bookings overlapping it.
--    * Capacity is shared by all services; one booking uses one slot.
--    * p_exclude: a booking that is being moved does not block itself.
-- ---------------------------------------------------------------------------
create or replace function app.free_slots(p_boutique uuid, p_from date, p_to date, p_exclude uuid default null)
returns table (starts_at timestamptz, ends_at timestamptz, free int)
language plpgsql
stable
set search_path = ''
as $$
#variable_conflict use_column
declare
  b public.boutiques%rowtype;
  v_now timestamptz := app.clock();
  v_today date := (app.clock() at time zone 'Asia/Kolkata')::date;
  v_first date;
  v_last date;
begin
  select * into b from public.boutiques where id = p_boutique;
  if not found or p_from is null or p_to is null then
    return;
  end if;
  v_first := greatest(p_from, v_today);
  v_last := least(p_to, v_today + b.booking_days);
  if v_first > v_last then
    return;
  end if;
  return query
  with days as (
    select v_first + i as d from generate_series(0, v_last - v_first) i
  ), ranges as (
    select dd.d,
           (r.value ->> 'open')::time as open_t,
           (r.value ->> 'close')::time as close_t
    from days dd
    cross join lateral jsonb_array_elements(
      coalesce(b.timings -> (array['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'])[extract(isodow from dd.d)::int], '[]'::jsonb)
    ) r
    where array_position(b.holidays, dd.d) is null
  ), cand as (
    select (rg.d + rg.open_t) + make_interval(mins => n * b.slot_minutes) as local_start
    from ranges rg
    cross join lateral generate_series(0, (extract(epoch from (rg.close_t - rg.open_t))::int / 60) / b.slot_minutes - 1) n
  ), slots as (
    select (c.local_start at time zone 'Asia/Kolkata') as s_start,
           ((c.local_start + make_interval(mins => b.slot_minutes)) at time zone 'Asia/Kolkata') as s_end
    from cand c
  ), counted as (
    select s.s_start, s.s_end,
           b.slot_capacity - (
             select count(*)
             from public.appointments a
             where a.boutique_id = b.id
               and a.status in ('pending', 'accepted')
               and a.starts_at < s.s_end
               and a.ends_at > s.s_start
               and a.id is distinct from p_exclude
           )::int as left_over
    from slots s
    where s.s_start >= v_now + interval '60 minutes'
  )
  select c2.s_start, c2.s_end, c2.left_over
  from counted c2
  where c2.left_over > 0
  order by c2.s_start;
end;
$$;
-- Slots as the public pages see them: UTC instant plus the IST date and time.
-- No counts, ids or other bookings.
create or replace function app.slots_payload(p_boutique uuid, p_from date, p_to date, p_exclude uuid)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select jsonb_build_object(
    'shop_name', b.name,
    'slot_minutes', b.slot_minutes,
    'booking_days', b.booking_days,
    'today', app.ist_date(app.clock()),
    'last_day', to_char((app.clock() at time zone 'Asia/Kolkata')::date + b.booking_days, 'YYYY-MM-DD'),
    'accepting', exists (select 1 from jsonb_each(b.timings) e where jsonb_array_length(e.value) > 0),
    'slots', (
      select coalesce(
        jsonb_agg(jsonb_build_object('at', app.iso_utc(s.starts_at), 'date', app.ist_date(s.starts_at), 'time', app.ist_time(s.starts_at)) order by s.starts_at),
        '[]'::jsonb)
      from app.free_slots(b.id, p_from, p_to, p_exclude) s
    )
  )
  from public.boutiques b
  where b.id = p_boutique;
$$;

-- getSlots: open slots of a shop for a date range (at most 36 days).
-- Returns null for an unknown shop.
create or replace function public.get_slots(p_slug text, p_from date, p_to date)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 35 then
    raise exception 'Invalid date range' using errcode = '22023';
  end if;
  select b.id into v_id from public.boutiques b where b.slug = p_slug;
  if not found then
    return null;
  end if;
  return app.slots_payload(v_id, p_from, p_to, null);
end;
$$;

-- Same for the customer's own booking (reschedule picker). The booking itself
-- does not block its own slot. Null for a wrong, malformed or expired link.
create or replace function public.get_slots_for_link(p_token text, p_from date, p_to date)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  ap public.appointments%rowtype;
begin
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 35 then
    raise exception 'Invalid date range' using errcode = '22023';
  end if;
  select a.* into ap
  from public.appointments a
  join public.appointment_contacts c on c.appointment_id = a.id
  where c.token = p_token;
  if not found or app.appointment_expired(ap.starts_at) then
    return null;
  end if;
  return app.slots_payload(ap.boutique_id, p_from, p_to, ap.id);
end;
$$;

-- ---------------------------------------------------------------------------
-- 5. Public booking (service_role only, called by server actions after the
--    Turnstile and rate-limit checks).
-- ---------------------------------------------------------------------------
-- bookSlot. One transaction: lock the shop, check the time against
-- app.free_slots, check the per-phone limit, insert the booking and its
-- owner-only contact row. Returns ids for the SERVER (photo upload); the
-- server action never forwards them to the browser except the token.
create or replace function public.book_slot(
  p_slug text,
  p_service text,
  p_starts_at timestamptz,
  p_name text,
  p_phone text,
  p_consent boolean,
  p_locale text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  b public.boutiques%rowtype;
  v_name text := btrim(p_name);
  v_end timestamptz;
  v_active int;
  v_id uuid;
  v_token text;
begin
  if p_service is null or p_service not in ('measurement', 'trial', 'pickup', 'consultation') then
    raise exception 'Invalid service' using errcode = '22023';
  end if;
  if v_name is null or char_length(v_name) not between 1 and 120 then
    raise exception 'Invalid name' using errcode = '22023';
  end if;
  if p_phone is null or p_phone !~ '^\+?[0-9]{8,15}$' then
    raise exception 'Invalid phone' using errcode = '22023';
  end if;
  if p_consent is not true then
    raise exception 'Consent is required' using errcode = '22023';
  end if;
  if p_locale is null or p_locale not in ('en', 'hi', 'gu') then
    raise exception 'Invalid language' using errcode = '22023';
  end if;
  if p_starts_at is null then
    raise exception 'Invalid time' using errcode = '22023';
  end if;
  -- The lock. Everything that adds or moves a booking in this shop waits here.
  select * into b from public.boutiques where slug = p_slug for no key update;
  if not found then
    raise exception 'Booking is not available' using errcode = 'P0002';
  end if;
  select s.ends_at into v_end
  from app.free_slots(b.id, (p_starts_at at time zone 'Asia/Kolkata')::date, (p_starts_at at time zone 'Asia/Kolkata')::date) s
  where s.starts_at = p_starts_at;
  if not found then
    raise exception 'This time is not available' using errcode = 'SB409';
  end if;
  select count(*) into v_active
  from public.appointments a
  join public.appointment_contacts c on c.appointment_id = a.id
  where a.boutique_id = b.id and c.phone = p_phone
    and a.status in ('pending', 'accepted') and a.starts_at > app.clock();
  if v_active >= 3 then
    raise exception 'Too many active bookings for this phone' using errcode = 'SB429';
  end if;
  insert into public.appointments (boutique_id, service, name, starts_at, ends_at, consent_at)
  values (b.id, p_service, v_name, p_starts_at, v_end, app.clock())
  returning id into v_id;
  insert into public.appointment_contacts (appointment_id, boutique_id, phone, locale)
  values (v_id, b.id, p_phone, p_locale)
  returning token into v_token;
  return jsonb_build_object(
    'token', v_token,
    'appointment_id', v_id,
    'boutique_id', b.id,
    'at', app.iso_utc(p_starts_at),
    'date', app.ist_date(p_starts_at),
    'time', app.ist_time(p_starts_at)
  );
end;
$$;

-- What the customer's manage page may show. No ids, no phone, no file path,
-- no other bookings or customers. Wrong, malformed and expired tokens all give
-- null through the same single lookup.
create or replace function public.get_booking_for_link(p_token text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  ap public.appointments%rowtype;
  v_shop text;
begin
  select a.* into ap
  from public.appointments a
  join public.appointment_contacts c on c.appointment_id = a.id
  where c.token = p_token;
  if not found or app.appointment_expired(ap.starts_at) then
    return null;
  end if;
  select b.name into v_shop from public.boutiques b where b.id = ap.boutique_id;
  return jsonb_build_object(
    'shop_name', v_shop,
    'service', ap.service,
    'name', ap.name,
    'status', ap.status,
    'at', app.iso_utc(ap.starts_at),
    'date', app.ist_date(ap.starts_at),
    'time', app.ist_time(ap.starts_at),
    'minutes', (extract(epoch from (ap.ends_at - ap.starts_at))::int / 60),
    'has_photo', ap.photo_path is not null,
    'can_change', ap.status in ('pending', 'accepted') and ap.starts_at > app.clock()
  );
end;
$$;

-- Customer moves their booking. Same lock and same slot check as bookSlot.
-- The booking goes back to "pending" so the owner accepts the new time.
create or replace function public.reschedule_booking(p_token text, p_starts_at timestamptz)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_boutique uuid;
  b public.boutiques%rowtype;
  ap public.appointments%rowtype;
  v_end timestamptz;
begin
  if p_starts_at is null then
    raise exception 'Invalid time' using errcode = '22023';
  end if;
  select a.boutique_id into v_boutique
  from public.appointments a
  join public.appointment_contacts c on c.appointment_id = a.id
  where c.token = p_token and not app.appointment_expired(a.starts_at);
  if not found then
    raise exception 'Invalid link' using errcode = 'P0002';
  end if;
  select * into b from public.boutiques where id = v_boutique for no key update;
  select a.* into ap
  from public.appointments a
  join public.appointment_contacts c on c.appointment_id = a.id
  where c.token = p_token
  for update of a;
  if ap.status not in ('pending', 'accepted') or ap.starts_at <= app.clock() then
    raise exception 'This booking can no longer be changed' using errcode = 'SB410';
  end if;
  if p_starts_at = ap.starts_at then
    raise exception 'Choose a different time' using errcode = '22023';
  end if;
  select s.ends_at into v_end
  from app.free_slots(b.id, (p_starts_at at time zone 'Asia/Kolkata')::date, (p_starts_at at time zone 'Asia/Kolkata')::date, ap.id) s
  where s.starts_at = p_starts_at;
  if not found then
    raise exception 'This time is not available' using errcode = 'SB409';
  end if;
  update public.appointments set starts_at = p_starts_at, ends_at = v_end, status = 'pending' where id = ap.id;
  return jsonb_build_object('status', 'pending', 'at', app.iso_utc(p_starts_at), 'date', app.ist_date(p_starts_at), 'time', app.ist_time(p_starts_at));
end;
$$;

-- Customer cancels any time before the start.
create or replace function public.cancel_booking(p_token text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  ap public.appointments%rowtype;
begin
  select a.* into ap
  from public.appointments a
  join public.appointment_contacts c on c.appointment_id = a.id
  where c.token = p_token and not app.appointment_expired(a.starts_at)
  for update of a;
  if not found then
    raise exception 'Invalid link' using errcode = 'P0002';
  end if;
  if ap.status not in ('pending', 'accepted') or ap.starts_at <= app.clock() then
    raise exception 'This booking can no longer be changed' using errcode = 'SB410';
  end if;
  update public.appointments set status = 'cancelled' where id = ap.id;
  return jsonb_build_object('status', 'cancelled');
end;
$$;

-- Attaches the reference photo the SERVER uploaded with the service key.
-- Checks: the link, the path shape {boutique}/{appointment}/{uuid}.{ext} with
-- THIS booking's ids, the object exists in booking-photos with an allowed type
-- (matching the extension) and at most 5 MB, and no photo is attached yet.
create or replace function public.attach_booking_photo(p_token text, p_path text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  ap public.appointments%rowtype;
  obj record;
  v_ext text;
  v_mime text;
begin
  select a.* into ap
  from public.appointments a
  join public.appointment_contacts c on c.appointment_id = a.id
  where c.token = p_token and not app.appointment_expired(a.starts_at)
  for update of a;
  if not found then
    raise exception 'Invalid link' using errcode = 'P0002';
  end if;
  if ap.status not in ('pending', 'accepted') or ap.starts_at <= app.clock() then
    raise exception 'This booking can no longer be changed' using errcode = 'SB410';
  end if;
  if ap.photo_path is not null then
    raise exception 'A photo is already attached' using errcode = 'SB410';
  end if;
  if p_path is null or p_path !~ ('^' || ap.boutique_id::text || '/' || ap.id::text
      || '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png|webp)$') then
    raise exception 'Invalid photo path' using errcode = '22023';
  end if;
  v_ext := substring(p_path from '\.([a-z]+)$');
  select (o.metadata ->> 'size')::bigint as size, lower(split_part(o.metadata ->> 'mimetype', ';', 1)) as mimetype
  into obj
  from storage.objects o
  where o.bucket_id = 'booking-photos' and o.name = p_path;
  if not found then
    raise exception 'Uploaded photo not found' using errcode = 'SB404';
  end if;
  if obj.size is null or obj.size <= 0 or obj.size > 5242880 then
    raise exception 'The photo is too large' using errcode = '22023';
  end if;
  v_mime := case v_ext when 'jpg' then 'image/jpeg' when 'png' then 'image/png' when 'webp' then 'image/webp' end;
  if obj.mimetype is distinct from v_mime then
    raise exception 'The photo type is not allowed' using errcode = '22023';
  end if;
  update public.appointments set photo_path = p_path where id = ap.id;
  return true;
end;
$$;

-- ---------------------------------------------------------------------------
-- 6. Owner actions (authenticated; the owner check is inside).
-- ---------------------------------------------------------------------------
-- Accept, reject or cancel. accepted: pending and still in the future.
-- rejected: pending. cancelled: pending or accepted.
create or replace function public.set_appointment_status(p_id uuid, p_status text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  ap public.appointments%rowtype;
begin
  if p_status is null or p_status not in ('accepted', 'rejected', 'cancelled') then
    raise exception 'Invalid status' using errcode = '22023';
  end if;
  select * into ap from public.appointments where id = p_id for update;
  if not found or not app.is_member(ap.boutique_id) then
    raise exception 'Appointment not found' using errcode = 'P0002';
  end if;
  if not app.is_owner(ap.boutique_id) then
    raise exception 'Only the owner can change bookings' using errcode = '42501';
  end if;
  if p_status = 'accepted' and (ap.status <> 'pending' or ap.starts_at <= app.clock()) then
    raise exception 'This booking cannot be accepted' using errcode = 'SB410';
  elsif p_status = 'rejected' and ap.status <> 'pending' then
    raise exception 'This booking cannot be rejected' using errcode = 'SB410';
  elsif p_status = 'cancelled' and ap.status not in ('pending', 'accepted') then
    raise exception 'This booking cannot be cancelled' using errcode = 'SB410';
  end if;
  update public.appointments set status = p_status where id = ap.id;
end;
$$;

-- Owner moves a booking. Same lock and slot check as the customer; sets accepted.
create or replace function public.reschedule_appointment(p_id uuid, p_starts_at timestamptz)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_boutique uuid;
  b public.boutiques%rowtype;
  ap public.appointments%rowtype;
  v_end timestamptz;
begin
  if p_starts_at is null then
    raise exception 'Invalid time' using errcode = '22023';
  end if;
  select a.boutique_id into v_boutique from public.appointments a where a.id = p_id;
  if not found or not app.is_member(v_boutique) then
    raise exception 'Appointment not found' using errcode = 'P0002';
  end if;
  if not app.is_owner(v_boutique) then
    raise exception 'Only the owner can change bookings' using errcode = '42501';
  end if;
  select * into b from public.boutiques where id = v_boutique for no key update;
  select * into ap from public.appointments where id = p_id for update;
  if ap.status not in ('pending', 'accepted') then
    raise exception 'This booking can no longer be changed' using errcode = 'SB410';
  end if;
  if p_starts_at = ap.starts_at then
    raise exception 'Choose a different time' using errcode = '22023';
  end if;
  select s.ends_at into v_end
  from app.free_slots(b.id, (p_starts_at at time zone 'Asia/Kolkata')::date, (p_starts_at at time zone 'Asia/Kolkata')::date, ap.id) s
  where s.starts_at = p_starts_at;
  if not found then
    raise exception 'This time is not available' using errcode = 'SB409';
  end if;
  update public.appointments set starts_at = p_starts_at, ends_at = v_end, status = 'accepted' where id = ap.id;
  return jsonb_build_object('status', 'accepted', 'at', app.iso_utc(p_starts_at), 'date', app.ist_date(p_starts_at), 'time', app.ist_time(p_starts_at));
end;
$$;

-- ---------------------------------------------------------------------------
-- 7. Guard on every update, whoever runs it (owner functions, public
--    functions, service role, SQL editor).
-- ---------------------------------------------------------------------------
create or replace function app.appointments_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.id is distinct from old.id
     or new.boutique_id is distinct from old.boutique_id
     or new.service is distinct from old.service
     or new.consent_at is distinct from old.consent_at
     or new.created_at is distinct from old.created_at
     or (old.photo_path is not null and new.photo_path is distinct from old.photo_path) then
    raise exception 'These appointment fields cannot be changed' using errcode = 'SB410';
  end if;
  -- Rejected and cancelled bookings are final.
  if old.status in ('rejected', 'cancelled')
     and (new.status is distinct from old.status
          or new.starts_at is distinct from old.starts_at
          or new.ends_at is distinct from old.ends_at
          or new.photo_path is distinct from old.photo_path) then
    raise exception 'This booking is final' using errcode = 'SB410';
  end if;
  if new.status is distinct from old.status and not (
       (old.status = 'pending' and new.status in ('accepted', 'rejected', 'cancelled'))
       or (old.status = 'accepted' and new.status = 'cancelled')
       -- back to pending only when the time moved (customer reschedule)
       or (old.status = 'accepted' and new.status = 'pending' and new.starts_at is distinct from old.starts_at)
     ) then
    raise exception 'This status change is not allowed' using errcode = 'SB410';
  end if;
  return new;
end;
$$;
create trigger appointments_guard before update on public.appointments
  for each row execute function app.appointments_guard();

-- ---------------------------------------------------------------------------
-- 8. Grants. REPLACES the appointments update grant and policy of 0006: a
--    direct UPDATE would skip the slot check, so owners now use
--    set_appointment_status and reschedule_appointment.
-- ---------------------------------------------------------------------------
revoke update (status, starts_at, ends_at) on public.appointments from authenticated;
drop policy appointments_update on public.appointments;

revoke all on function app.clock() from public;
revoke all on function app.iso_utc(timestamptz) from public;
revoke all on function app.ist_date(timestamptz) from public;
revoke all on function app.ist_time(timestamptz) from public;
revoke all on function app.appointment_expired(timestamptz) from public;
revoke all on function app.valid_timings(jsonb) from public;
revoke all on function app.free_slots(uuid, date, date, uuid) from public;
revoke all on function app.slots_payload(uuid, date, date, uuid) from public;
revoke all on function app.appointments_guard() from public;
-- The check constraint calls valid_timings as the role that updates boutiques.
grant execute on function app.valid_timings(jsonb) to authenticated, service_role;

revoke all on function public.get_slots(text, date, date) from public, anon, authenticated;
revoke all on function public.get_slots_for_link(text, date, date) from public, anon, authenticated;
revoke all on function public.book_slot(text, text, timestamptz, text, text, boolean, text) from public, anon, authenticated;
revoke all on function public.get_booking_for_link(text) from public, anon, authenticated;
revoke all on function public.reschedule_booking(text, timestamptz) from public, anon, authenticated;
revoke all on function public.cancel_booking(text) from public, anon, authenticated;
revoke all on function public.attach_booking_photo(text, text) from public, anon, authenticated;
grant execute on function public.get_slots(text, date, date) to service_role;
grant execute on function public.get_slots_for_link(text, date, date) to service_role;
grant execute on function public.book_slot(text, text, timestamptz, text, text, boolean, text) to service_role;
grant execute on function public.get_booking_for_link(text) to service_role;
grant execute on function public.reschedule_booking(text, timestamptz) to service_role;
grant execute on function public.cancel_booking(text) to service_role;
grant execute on function public.attach_booking_photo(text, text) to service_role;

revoke all on function public.set_appointment_status(uuid, text) from public, anon, service_role;
revoke all on function public.reschedule_appointment(uuid, timestamptz) from public, anon, service_role;
grant execute on function public.set_appointment_status(uuid, text) to authenticated;
grant execute on function public.reschedule_appointment(uuid, timestamptz) to authenticated;
