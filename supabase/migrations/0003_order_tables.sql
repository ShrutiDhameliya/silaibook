-- 0003: orders and their children. Every child uses a composite foreign key
-- (order_id, boutique_id) -> orders (id, boutique_id), so a child row cannot
-- belong to a different boutique than its order.

create table public.orders (
  id uuid primary key default gen_random_uuid(),
  boutique_id uuid not null references public.boutiques (id) on delete cascade,
  customer_id uuid not null,
  measurement_id uuid,
  garment_type text not null check (char_length(garment_type) between 1 and 60),
  design_notes text check (design_notes is null or char_length(design_notes) <= 4000),
  status text not null default 'created'
    check (status in ('created', 'confirmed', 'cutting', 'stitching', 'trial', 'ready', 'delivered')),
  design_version int not null default 1 check (design_version >= 1),
  due_date date not null,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- NO ACTION (not cascade): customers with orders cannot be deleted by accident.
  foreign key (customer_id, boutique_id) references public.customers (id, boutique_id),
  -- With measurement_id null, MATCH SIMPLE skips this check. When set, the
  -- measurement must belong to the same customer and boutique.
  foreign key (measurement_id, customer_id, boutique_id)
    references public.measurements (id, customer_id, boutique_id),
  unique (id, boutique_id)
);
create index orders_boutique_status_idx on public.orders (boutique_id, status);
create index orders_boutique_due_idx on public.orders (boutique_id, due_date);
create index orders_customer_idx on public.orders (customer_id);

-- Owner only. The customer page needs the token, so staff must not read it.
create table public.order_tokens (
  order_id uuid primary key,
  boutique_id uuid not null,
  token text not null unique default app.new_token() check (char_length(token) >= 64),
  created_at timestamptz not null default now(),
  foreign key (order_id, boutique_id) references public.orders (id, boutique_id) on delete cascade
);

-- Owner only.
create table public.order_amounts (
  order_id uuid primary key,
  boutique_id uuid not null,
  total numeric(12, 2) not null check (total >= 0),
  foreign key (order_id, boutique_id) references public.orders (id, boutique_id) on delete cascade
);

create table public.order_media (
  id uuid primary key default gen_random_uuid(),
  boutique_id uuid not null,
  order_id uuid not null,
  type text not null check (type in ('cloth', 'design', 'voice')),
  file_path text not null unique,
  created_at timestamptz not null default now(),
  check (file_path like boutique_id::text || '/%'),
  foreign key (order_id, boutique_id) references public.orders (id, boutique_id) on delete cascade
);
create index order_media_order_idx on public.order_media (order_id, type);

create table public.confirmations (
  id uuid primary key default gen_random_uuid(),
  boutique_id uuid not null,
  order_id uuid not null,
  design_version int not null check (design_version >= 1),
  snapshot jsonb not null,
  response text not null check (response in ('confirmed', 'change_requested')),
  note text check (note is null or char_length(note) <= 1000),
  created_at timestamptz not null default now(),
  check (response <> 'change_requested' or char_length(btrim(coalesce(note, ''))) > 0),
  foreign key (order_id, boutique_id) references public.orders (id, boutique_id) on delete cascade,
  unique (order_id, design_version)
);

create table public.status_history (
  id uuid primary key default gen_random_uuid(),
  boutique_id uuid not null,
  order_id uuid not null,
  status text not null
    check (status in ('created', 'confirmed', 'cutting', 'stitching', 'trial', 'ready', 'delivered')),
  changed_by uuid, -- null for system changes (customer response, design change)
  created_at timestamptz not null default now(),
  foreign key (order_id, boutique_id) references public.orders (id, boutique_id) on delete cascade
);
create index status_history_order_idx on public.status_history (order_id, created_at);

-- Owner only.
create table public.payments (
  id uuid primary key default gen_random_uuid(),
  boutique_id uuid not null,
  order_id uuid not null,
  amount numeric(12, 2) not null check (amount > 0),
  method text not null check (method in ('cash', 'upi', 'card', 'other')),
  kind text not null default 'payment' check (kind in ('advance', 'payment')),
  received_at timestamptz not null default now(),
  foreign key (order_id, boutique_id) references public.orders (id, boutique_id) on delete cascade
);
create index payments_order_idx on public.payments (order_id);
create index payments_boutique_received_idx on public.payments (boutique_id, received_at);
