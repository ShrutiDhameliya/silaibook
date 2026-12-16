-- 0002: boutiques, members, customers, customer_contacts, measurements.
-- Every parent has unique (id, boutique_id) so children can use composite foreign keys.

create table public.boutiques (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 120),
  slug text not null unique check (slug ~ '^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$'),
  upi_id text check (upi_id is null or upi_id ~ '^[A-Za-z0-9._-]{2,256}@[A-Za-z0-9]{2,64}$'),
  timings jsonb not null default '{}'::jsonb,
  holidays date[] not null default '{}',
  slot_minutes int not null default 30 check (slot_minutes between 5 and 480),
  slot_capacity int not null default 1 check (slot_capacity >= 1),
  booking_days int not null default 30 check (booking_days between 1 and 365),
  daily_capacity int not null default 5 check (daily_capacity >= 1),
  plan text not null default 'free' check (plan in ('free', 'pro')),
  deletion_requested_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.members (
  boutique_id uuid not null references public.boutiques (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  role text not null check (role in ('owner', 'staff')),
  created_at timestamptz not null default now(),
  primary key (boutique_id, user_id),
  unique (user_id) -- v1: one boutique per user
);
create unique index members_one_owner_per_boutique on public.members (boutique_id) where role = 'owner';

-- Membership helpers (moved here from 0001: SQL function bodies are validated at creation, so members must exist first). SECURITY DEFINER so policies on `members` do not recurse.
create or replace function app.is_member(b uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.members m
    where m.boutique_id = b and m.user_id = (select auth.uid())
  );
$$;

create or replace function app.is_owner(b uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.members m
    where m.boutique_id = b and m.user_id = (select auth.uid()) and m.role = 'owner'
  );
$$;

revoke all on function app.is_member(uuid) from public;
revoke all on function app.is_owner(uuid) from public;
grant execute on function app.is_member(uuid) to authenticated, service_role;
grant execute on function app.is_owner(uuid) to authenticated, service_role;

create table public.customers (
  id uuid primary key default gen_random_uuid(),
  boutique_id uuid not null references public.boutiques (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 120),
  notes text check (notes is null or char_length(notes) <= 2000),
  deletion_requested_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, boutique_id)
);
create index customers_boutique_name_idx on public.customers (boutique_id, name);

-- Owner only. Staff must never read phone numbers.
create table public.customer_contacts (
  customer_id uuid primary key,
  boutique_id uuid not null,
  phone text not null check (phone ~ '^\+?[0-9]{8,15}$'),
  created_at timestamptz not null default now(),
  foreign key (customer_id, boutique_id) references public.customers (id, boutique_id) on delete cascade,
  unique (boutique_id, phone)
);

-- Append-only: a new measurement is a new row. Orders point at one row.
create table public.measurements (
  id uuid primary key default gen_random_uuid(),
  boutique_id uuid not null references public.boutiques (id) on delete cascade,
  customer_id uuid not null,
  garment_type text not null check (char_length(garment_type) between 1 and 60),
  "values" jsonb not null default '{}'::jsonb check (jsonb_typeof("values") = 'object'),
  created_at timestamptz not null default now(),
  foreign key (customer_id, boutique_id) references public.customers (id, boutique_id) on delete cascade,
  unique (id, boutique_id),
  unique (id, customer_id, boutique_id)
);
create index measurements_customer_idx on public.measurements (customer_id, garment_type, created_at desc);
