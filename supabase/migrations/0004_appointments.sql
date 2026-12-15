-- 0004: appointments. Members read appointments. Phone and token live in an
-- owner-only table. Overbooking prevention (transactional slot check) comes in Phase 5.

create table public.appointments (
  id uuid primary key default gen_random_uuid(),
  boutique_id uuid not null references public.boutiques (id) on delete cascade,
  service text not null check (service in ('measurement', 'trial', 'pickup', 'consultation')),
  name text not null check (char_length(name) between 1 and 120),
  photo_path text,
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  status text not null default 'pending' check (status in ('pending', 'accepted', 'rejected', 'cancelled')),
  consent_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (ends_at > starts_at),
  check (photo_path is null or photo_path like boutique_id::text || '/%'),
  unique (id, boutique_id)
);
create index appointments_boutique_start_idx on public.appointments (boutique_id, starts_at);

-- Owner only. Holds the booking phone and the customer's manage-link token.
create table public.appointment_contacts (
  appointment_id uuid primary key,
  boutique_id uuid not null,
  phone text not null check (phone ~ '^\+?[0-9]{8,15}$'),
  token text not null unique default app.new_token() check (char_length(token) >= 64),
  foreign key (appointment_id, boutique_id) references public.appointments (id, boutique_id) on delete cascade
);
