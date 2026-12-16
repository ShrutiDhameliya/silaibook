-- 0010: Phase 4 status timeline, payments, UPI, workload calendar.
-- New file; 0001-0009 are applied and never edited. Objects from earlier
-- migrations that change here are replaced explicitly (marked REPLACES).

-- ---------------------------------------------------------------------------
-- 1. Order numbers per shop (#1, #2, ...). Assigned by a SECURITY DEFINER
--    trigger; clients can neither insert nor update `number` (no column grant).
--    The UPDATE on the boutique row takes a row lock, so concurrent inserts for
--    the same shop wait for each other and get different numbers; the unique
--    constraint is the backstop.
-- ---------------------------------------------------------------------------
alter table public.boutiques add column order_seq int not null default 0 check (order_seq >= 0);
alter table public.orders add column number int;

-- Backfill existing orders by creation time.
with n as (
  select id, row_number() over (partition by boutique_id order by created_at, id) as rn
  from public.orders
)
update public.orders o set number = n.rn from n where n.id = o.id;
update public.boutiques b
set order_seq = coalesce((select max(o.number) from public.orders o where o.boutique_id = b.id), 0);

alter table public.orders alter column number set not null;
alter table public.orders add constraint orders_boutique_number_key unique (boutique_id, number);
alter table public.orders add constraint orders_number_positive check (number >= 1);

create or replace function app.orders_assign_number()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.boutiques
  set order_seq = order_seq + 1
  where id = new.boutique_id
  returning order_seq into new.number;
  if new.number is null then
    raise exception 'Boutique not found' using errcode = '23503';
  end if;
  return new;
end;
$$;
revoke all on function app.orders_assign_number() from public;

-- Runs before orders_10_before_insert (triggers fire in name order).
create trigger orders_05_number before insert on public.orders
  for each row execute function app.orders_assign_number();

-- ---------------------------------------------------------------------------
-- 1b. FIX (REPLACES the upi_id check of 0002): '{2,256}' is over Postgres'
--     regex repeat limit of 255, so saving ANY UPI ID failed with
--     "invalid repetition count(s)". Same rule, with {2,255}.
-- ---------------------------------------------------------------------------
alter table public.boutiques drop constraint boutiques_upi_id_check;
alter table public.boutiques add constraint boutiques_upi_id_check
  check (upi_id is null or upi_id ~ '^[A-Za-z0-9._-]{2,255}@[A-Za-z0-9]{2,64}$');

-- ---------------------------------------------------------------------------
-- 2. Optional trial date. Not a design field, so it does not bump the version.
-- ---------------------------------------------------------------------------
alter table public.orders add column trial_date date;
grant insert (trial_date), update (trial_date) on public.orders to authenticated;

-- ---------------------------------------------------------------------------
-- 3. Payments are voided, never deleted. REPLACES the delete grant and policy
--    of 0006. Voided payments count nowhere (paid, balance, record_payment,
--    update_order, get_order_for_link_v2).
-- ---------------------------------------------------------------------------
alter table public.payments
  add column voided_at timestamptz,
  add column voided_by uuid;
alter table public.payments
  add constraint payments_void_pair check ((voided_at is null) = (voided_by is null));
revoke delete on public.payments from authenticated;
drop policy if exists payments_delete on public.payments;

-- Owner only. SECURITY DEFINER so clients need no UPDATE grant on payments:
-- the only change ever made to a payment row is this one-way void.
create or replace function public.void_payment(p_payment_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  p record;
begin
  select pm.boutique_id, pm.voided_at into p from public.payments pm where pm.id = p_payment_id for update;
  if not found or not app.is_member(p.boutique_id) then
    raise exception 'Payment not found' using errcode = 'P0002';
  end if;
  if not app.is_owner(p.boutique_id) then
    raise exception 'Only the shop owner can void payments' using errcode = '42501';
  end if;
  if p.voided_at is not null then
    raise exception 'Payment is already voided' using errcode = '23514';
  end if;
  update public.payments set voided_at = now(), voided_by = (select auth.uid()) where id = p_payment_id;
end;
$$;

-- Records a part or balance payment. Runs as the caller (owner only). Locks the
-- order's amounts row so two quick saves cannot both pass the overpay check.
-- Paying more than the balance needs p_allow_overpay (SB422 otherwise).
create or replace function public.record_payment(
  p_order_id uuid,
  p_amount numeric,
  p_method text,
  p_received_at timestamptz default null,
  p_allow_overpay boolean default false
)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  b uuid;
  total numeric;
  paid numeric;
  v_at timestamptz := coalesce(p_received_at, now());
  new_id uuid;
begin
  select o.boutique_id into b from public.orders o where o.id = p_order_id;
  if b is null then
    raise exception 'Order not found' using errcode = 'P0002';
  end if;
  if not app.is_owner(b) then
    raise exception 'Only the shop owner can record payments' using errcode = '42501';
  end if;
  if p_amount is null or p_amount <= 0 or p_amount > 9999999.99 or p_amount <> round(p_amount, 2) then
    raise exception 'Invalid amount' using errcode = '22023';
  end if;
  if v_at > now() + interval '5 minutes' then
    raise exception 'The payment time is in the future' using errcode = '23514';
  end if;

  select a.total into total from public.order_amounts a where a.order_id = p_order_id for update;
  if not found then
    raise exception 'Order amounts not found' using errcode = 'P0002';
  end if;
  select coalesce(sum(pm.amount), 0) into paid
  from public.payments pm where pm.order_id = p_order_id and pm.voided_at is null;
  if paid + p_amount > total and not coalesce(p_allow_overpay, false) then
    raise exception 'The payment is more than the balance' using errcode = 'SB422';
  end if;

  insert into public.payments (boutique_id, order_id, amount, method, kind, received_at)
  values (b, p_order_id, p_amount, p_method, 'payment', v_at)
  returning id into new_id;
  return new_id;
end;
$$;

-- REPLACES public.update_order of 0009: identical, except that voided
-- payments no longer count towards "what was paid".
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
  select coalesce(sum(p.amount), 0) into paid
  from public.payments p where p.order_id = p_id and p.voided_at is null;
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

-- ---------------------------------------------------------------------------
-- 4. Status timeline with "who": owner, staff, customer (design response), or
--    design_changed (a created status that follows confirmed, whoever made it).
--    Runs as the caller, so RLS limits it to the caller's boutique.
-- ---------------------------------------------------------------------------
create or replace function public.order_timeline(p_order_id uuid)
returns table (status text, at timestamptz, actor text)
language sql
stable
security invoker
set search_path = ''
as $$
  select h.status,
         h.created_at as at,
         case
           when h.status = 'created' and lag(h.status) over w = 'confirmed' then 'design_changed'
           when h.changed_by is null then 'customer'
           else coalesce(m.role, 'former_member')
         end as actor
  from public.status_history h
  left join public.members m on m.user_id = h.changed_by and m.boutique_id = h.boutique_id
  where h.order_id = p_order_id
  window w as (order by h.created_at, h.id)
  order by h.created_at, h.id;
$$;

-- ---------------------------------------------------------------------------
-- 5. UPI link for the customer page, built in the database.
-- ---------------------------------------------------------------------------

-- Percent-encodes UTF-8 bytes; keeps only A-Z a-z 0-9 - . _ ~ (RFC 3986 unreserved).
create or replace function app.url_encode(p text)
returns text
language sql
immutable
strict
set search_path = ''
as $$
  select coalesce(string_agg(
           case
             when (x between 48 and 57) or (x between 65 and 90) or (x between 97 and 122) or x in (45, 46, 95, 126)
               then chr(x)
             else '%' || upper(lpad(to_hex(x), 2, '0'))
           end, '' order by i), '')
  from (
    select i, get_byte(convert_to(p, 'UTF8'), i) as x
    from generate_series(0, octet_length(convert_to(p, 'UTF8')) - 1) as i
  ) s;
$$;

-- Payee name (pn) shown by the UPI app. Several UPI apps mangle non-ASCII
-- text, so a name that is not plain ASCII falls back to the shop's booking
-- slug, which is always ASCII. Same rule as src/lib/upi.ts.
create or replace function app.upi_payee_name(p_name text, p_slug text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case when p_name ~ '^[A-Za-z0-9 .&''-]{1,60}$' then p_name else p_slug end;
$$;

-- upi://pay?pa=<id>&pn=<name>&am=<balance>&tn=Order%20%23<n>&cu=INR
-- pa is not encoded: the UPI ID is validated to [A-Za-z0-9._-] and one "@",
-- which are all allowed in a URL query, and some UPI apps reject "%40".
create or replace function app.upi_link(p_upi_id text, p_name text, p_slug text, p_amount numeric, p_order_number int)
returns text
language sql
immutable
set search_path = ''
as $$
  select case
    when p_upi_id is null or p_amount is null or p_amount <= 0 then null
    else 'upi://pay?pa=' || p_upi_id
      || '&pn=' || app.url_encode(app.upi_payee_name(p_name, p_slug))
      || '&am=' || to_char(p_amount, 'FM9999999990.00')
      || '&tn=' || app.url_encode('Order #' || p_order_number)
      || '&cu=INR'
  end;
$$;

-- REPLACEMENT for the customer page (v1 in 0009 stays as it was): v1's
-- result plus `payment` = { balance, upi_link } ONLY when the status is
-- ready. Nothing else is added: no total, no payments list, no phone, no
-- customer name. Voided payments do not count. Service role only.
create or replace function public.get_order_for_link_v2(p_token text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  base jsonb;
  v record;
  shop record;
  total numeric;
  paid numeric;
  bal numeric;
begin
  base := public.get_order_for_link(p_token);
  if base is null then
    return null;
  end if;
  select o.id, o.status, o.boutique_id, o.number into v
  from public.orders o
  join public.order_tokens t on t.order_id = o.id
  where t.token = p_token;
  if v.status <> 'ready' then
    return base;
  end if;
  select a.total into total from public.order_amounts a where a.order_id = v.id;
  select coalesce(sum(p.amount), 0) into paid from public.payments p where p.order_id = v.id and p.voided_at is null;
  bal := greatest(coalesce(total, 0) - paid, 0);
  select b.name, b.slug, b.upi_id into shop from public.boutiques b where b.id = v.boutique_id;
  return base || jsonb_build_object(
    'payment', jsonb_build_object(
      'balance', to_char(bal, 'FM9999999990.00'),
      'upi_link', app.upi_link(shop.upi_id, shop.name, shop.slug, bal, v.number)
    )
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- 6. Grants. Nothing new is callable by anon.
-- ---------------------------------------------------------------------------
revoke all on function app.url_encode(text) from public;
revoke all on function app.upi_payee_name(text, text) from public;
revoke all on function app.upi_link(text, text, text, numeric, int) from public;

revoke all on function public.void_payment(uuid) from public, anon;
revoke all on function public.record_payment(uuid, numeric, text, timestamptz, boolean) from public, anon;
revoke all on function public.order_timeline(uuid) from public, anon;
grant execute on function public.void_payment(uuid) to authenticated;
grant execute on function public.record_payment(uuid, numeric, text, timestamptz, boolean) to authenticated;
grant execute on function public.order_timeline(uuid) to authenticated;

revoke all on function public.get_order_for_link_v2(text) from public, anon, authenticated;
grant execute on function public.get_order_for_link_v2(text) to service_role;
