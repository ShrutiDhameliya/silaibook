-- 0008: Phase 2 customers. New file; 0001-0007 are applied and never edited.
--
-- create_customer / update_customer run as the caller (SECURITY INVOKER), so
-- the existing grants and RLS policies of 0006 still apply. Each call is one
-- statement, so the customer row and the phone row commit or fail together.
-- The boutique always comes from the caller's membership, never from input.
-- Phone format is enforced by the existing check on customer_contacts.

create or replace function public.create_customer(p_name text, p_notes text default null, p_phone text default null)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  b uuid;
  c uuid;
  phone text := nullif(btrim(p_phone), '');
begin
  select m.boutique_id into b
  from public.members m
  where m.user_id = (select auth.uid()) and m.role = 'owner';
  if b is null then
    raise exception 'Only the shop owner can add customers' using errcode = '42501';
  end if;

  insert into public.customers (boutique_id, name, notes)
  values (b, btrim(p_name), nullif(btrim(p_notes), ''))
  returning id into c;

  if phone is not null then
    insert into public.customer_contacts (customer_id, boutique_id, phone) values (c, b, phone);
  end if;

  return c;
end;
$$;

-- p_phone null or empty removes the phone.
create or replace function public.update_customer(p_id uuid, p_name text, p_notes text default null, p_phone text default null)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  b uuid;
  phone text := nullif(btrim(p_phone), '');
begin
  -- RLS: only members of the customer's boutique see the row.
  select c.boutique_id into b from public.customers c where c.id = p_id;
  if b is null then
    raise exception 'Customer not found' using errcode = 'P0002';
  end if;
  if not app.is_owner(b) then
    raise exception 'Only the shop owner can edit customers' using errcode = '42501';
  end if;

  update public.customers
  set name = btrim(p_name), notes = nullif(btrim(p_notes), '')
  where id = p_id;

  if phone is null then
    delete from public.customer_contacts where customer_id = p_id;
  else
    insert into public.customer_contacts (customer_id, boutique_id, phone)
    values (p_id, b, phone)
    on conflict (customer_id) do update set phone = excluded.phone;
  end if;
end;
$$;

revoke all on function public.create_customer(text, text, text) from public, anon;
revoke all on function public.update_customer(uuid, text, text, text) from public, anon;
grant execute on function public.create_customer(text, text, text) to authenticated;
grant execute on function public.update_customer(uuid, text, text, text) to authenticated;

-- Delete: owner only, and only customers with no orders. Deleting cascades to
-- customer_contacts and measurements (foreign keys in 0002). The orders foreign
-- key (0003, NO ACTION) stays as a second guard. Erasure of customers with
-- orders is a Phase 6 function.
grant delete on public.customers to authenticated;

create policy customers_delete on public.customers for delete to authenticated
  using (
    app.is_owner(boutique_id)
    and not exists (select 1 from public.orders o where o.customer_id = customers.id)
  );
