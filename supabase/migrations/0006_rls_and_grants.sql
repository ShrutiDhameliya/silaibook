-- 0006: row level security and grants. Deny by default.
-- Roles: members (owner or staff) read most tables; the owner writes; money,
-- phone numbers and link tokens are owner only.
-- service_role bypasses RLS and keeps its default grants (server only).

alter table public.boutiques enable row level security;
alter table public.members enable row level security;
alter table public.customers enable row level security;
alter table public.customer_contacts enable row level security;
alter table public.measurements enable row level security;
alter table public.orders enable row level security;
alter table public.order_tokens enable row level security;
alter table public.order_amounts enable row level security;
alter table public.order_media enable row level security;
alter table public.confirmations enable row level security;
alter table public.status_history enable row level security;
alter table public.payments enable row level security;
alter table public.appointments enable row level security;
alter table public.appointment_contacts enable row level security;

revoke all on all tables in schema public from anon, authenticated;

-- boutiques ------------------------------------------------------------------
-- Created only through create_boutique(). plan and deletion_requested_at are not client writable.
grant select on public.boutiques to authenticated;
grant update (name, slug, upi_id, timings, holidays, slot_minutes, slot_capacity, booking_days, daily_capacity)
  on public.boutiques to authenticated;
create policy boutiques_select on public.boutiques for select to authenticated
  using (app.is_member(id));
create policy boutiques_update on public.boutiques for update to authenticated
  using (app.is_owner(id)) with check (app.is_owner(id));

-- members: read only from the client -------------------------------------------
grant select on public.members to authenticated;
create policy members_select on public.members for select to authenticated
  using (app.is_member(boutique_id));

-- customers ------------------------------------------------------------------
grant select on public.customers to authenticated;
grant insert (boutique_id, name, notes) on public.customers to authenticated;
grant update (name, notes) on public.customers to authenticated;
create policy customers_select on public.customers for select to authenticated
  using (app.is_member(boutique_id));
create policy customers_insert on public.customers for insert to authenticated
  with check (app.is_owner(boutique_id));
create policy customers_update on public.customers for update to authenticated
  using (app.is_owner(boutique_id)) with check (app.is_owner(boutique_id));

-- customer_contacts: owner only ------------------------------------------------
grant select, delete on public.customer_contacts to authenticated;
grant insert (customer_id, boutique_id, phone) on public.customer_contacts to authenticated;
grant update (phone) on public.customer_contacts to authenticated;
create policy customer_contacts_select on public.customer_contacts for select to authenticated
  using (app.is_owner(boutique_id));
create policy customer_contacts_insert on public.customer_contacts for insert to authenticated
  with check (app.is_owner(boutique_id));
create policy customer_contacts_update on public.customer_contacts for update to authenticated
  using (app.is_owner(boutique_id)) with check (app.is_owner(boutique_id));
create policy customer_contacts_delete on public.customer_contacts for delete to authenticated
  using (app.is_owner(boutique_id));

-- measurements: append only ----------------------------------------------------
grant select on public.measurements to authenticated;
grant insert (boutique_id, customer_id, garment_type, "values") on public.measurements to authenticated;
create policy measurements_select on public.measurements for select to authenticated
  using (app.is_member(boutique_id));
create policy measurements_insert on public.measurements for insert to authenticated
  with check (app.is_owner(boutique_id));

-- orders: owner writes design fields; status and design_version only via triggers/functions
grant select on public.orders to authenticated;
grant insert (boutique_id, customer_id, measurement_id, garment_type, design_notes, due_date)
  on public.orders to authenticated;
grant update (measurement_id, garment_type, design_notes, due_date) on public.orders to authenticated;
create policy orders_select on public.orders for select to authenticated
  using (app.is_member(boutique_id));
create policy orders_insert on public.orders for insert to authenticated
  with check (app.is_owner(boutique_id));
create policy orders_update on public.orders for update to authenticated
  using (app.is_owner(boutique_id)) with check (app.is_owner(boutique_id));

-- order_tokens: owner read only (rows are created by a trigger) -----------------
grant select on public.order_tokens to authenticated;
create policy order_tokens_select on public.order_tokens for select to authenticated
  using (app.is_owner(boutique_id));

-- order_amounts: owner only ----------------------------------------------------
grant select on public.order_amounts to authenticated;
grant insert (order_id, boutique_id, total) on public.order_amounts to authenticated;
grant update (total) on public.order_amounts to authenticated;
create policy order_amounts_select on public.order_amounts for select to authenticated
  using (app.is_owner(boutique_id));
create policy order_amounts_insert on public.order_amounts for insert to authenticated
  with check (app.is_owner(boutique_id));
create policy order_amounts_update on public.order_amounts for update to authenticated
  using (app.is_owner(boutique_id)) with check (app.is_owner(boutique_id));

-- order_media ------------------------------------------------------------------
grant select, delete on public.order_media to authenticated;
grant insert (boutique_id, order_id, type, file_path) on public.order_media to authenticated;
create policy order_media_select on public.order_media for select to authenticated
  using (app.is_member(boutique_id));
create policy order_media_insert on public.order_media for insert to authenticated
  with check (app.is_owner(boutique_id));
create policy order_media_delete on public.order_media for delete to authenticated
  using (app.is_owner(boutique_id));

-- confirmations and status_history: read only (written by functions/triggers) ---
grant select on public.confirmations to authenticated;
create policy confirmations_select on public.confirmations for select to authenticated
  using (app.is_member(boutique_id));
grant select on public.status_history to authenticated;
create policy status_history_select on public.status_history for select to authenticated
  using (app.is_member(boutique_id));

-- payments: owner only ---------------------------------------------------------
grant select, delete on public.payments to authenticated;
grant insert (boutique_id, order_id, amount, method, kind, received_at) on public.payments to authenticated;
create policy payments_select on public.payments for select to authenticated
  using (app.is_owner(boutique_id));
create policy payments_insert on public.payments for insert to authenticated
  with check (app.is_owner(boutique_id));
create policy payments_delete on public.payments for delete to authenticated
  using (app.is_owner(boutique_id));

-- appointments: members read; owner decides. Public booking inserts via service_role.
grant select on public.appointments to authenticated;
grant update (status, starts_at, ends_at) on public.appointments to authenticated;
create policy appointments_select on public.appointments for select to authenticated
  using (app.is_member(boutique_id));
create policy appointments_update on public.appointments for update to authenticated
  using (app.is_owner(boutique_id)) with check (app.is_owner(boutique_id));

-- appointment_contacts: owner read only -----------------------------------------
grant select on public.appointment_contacts to authenticated;
create policy appointment_contacts_select on public.appointment_contacts for select to authenticated
  using (app.is_owner(boutique_id));
