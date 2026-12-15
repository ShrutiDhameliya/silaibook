-- 0005: business rules in the database.
-- Status transitions, design versions, history, tokens, and the functions the app calls.

create or replace function app.valid_transition(old_s text, new_s text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select case old_s
    when 'created'   then new_s = 'confirmed'
    when 'confirmed' then new_s = 'cutting'
    when 'cutting'   then new_s = 'stitching'
    when 'stitching' then new_s = 'trial'
    when 'trial'     then new_s in ('ready', 'stitching')
    when 'ready'     then new_s = 'delivered'
    else false
  end;
$$;

create or replace function app.has_confirmed_version(p_order uuid, p_version int)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.confirmations c
    where c.order_id = p_order and c.design_version = p_version and c.response = 'confirmed'
  );
$$;

-- BEFORE INSERT: new orders always start as created, version 1, whoever inserts.
create or replace function app.orders_before_insert()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.status := 'created';
  new.design_version := 1;
  return new;
end;
$$;

-- BEFORE UPDATE: allowed transitions, confirmed-design rule, design version bump.
create or replace function app.orders_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  design_changed boolean;
begin
  if new.boutique_id is distinct from old.boutique_id then
    raise exception 'boutique_id cannot change' using errcode = '23514';
  end if;

  design_changed :=
    new.garment_type is distinct from old.garment_type
    or new.design_notes is distinct from old.design_notes
    or new.measurement_id is distinct from old.measurement_id
    or coalesce(current_setting('app.bump_design', true), '') = 'on';

  if new.status is distinct from old.status then
    if design_changed then
      raise exception 'Change the design and the status in separate updates' using errcode = '23514';
    end if;
    if not app.valid_transition(old.status, new.status) then
      raise exception 'Invalid status change from % to %', old.status, new.status using errcode = '23514';
    end if;
    if new.status in ('confirmed', 'cutting')
       and not app.has_confirmed_version(old.id, old.design_version) then
      raise exception 'Design version % is not confirmed', old.design_version using errcode = '23514';
    end if;
  end if;

  if design_changed then
    new.design_version := old.design_version + 1;
    -- The customer must confirm the new version.
    if new.status = 'confirmed' then
      new.status := 'created';
    end if;
  else
    new.design_version := old.design_version;
  end if;

  new.updated_at := now();
  return new;
end;
$$;

-- AFTER INSERT: create the owner-only token and the first history row.
create or replace function app.orders_after_insert()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.order_tokens (order_id, boutique_id) values (new.id, new.boutique_id);
  insert into public.status_history (boutique_id, order_id, status, changed_by)
  values (new.boutique_id, new.id, new.status, (select auth.uid()));
  return null;
end;
$$;

-- AFTER UPDATE (no column list on purpose: the BEFORE trigger can change status
-- when the statement itself only touched other columns).
create or replace function app.orders_after_status_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.status_history (boutique_id, order_id, status, changed_by)
  values (new.boutique_id, new.id, new.status, (select auth.uid()));
  return null;
end;
$$;

-- Cloth or design media added or removed counts as a design change.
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

create trigger orders_10_before_insert before insert on public.orders
  for each row execute function app.orders_before_insert();
create trigger orders_20_guard before update on public.orders
  for each row execute function app.orders_guard();
create trigger orders_30_after_insert after insert on public.orders
  for each row execute function app.orders_after_insert();
create trigger orders_40_status_history after update on public.orders
  for each row when (old.status is distinct from new.status)
  execute function app.orders_after_status_change();
create trigger order_media_bump_design after insert or delete on public.order_media
  for each row execute function app.order_media_bump();

create trigger boutiques_updated_at before update on public.boutiques
  for each row execute function app.set_updated_at();
create trigger customers_updated_at before update on public.customers
  for each row execute function app.set_updated_at();
create trigger appointments_updated_at before update on public.appointments
  for each row execute function app.set_updated_at();

-- ---------------------------------------------------------------------------
-- Functions called by the app
-- ---------------------------------------------------------------------------

-- Onboarding: the signed-in user creates a boutique and becomes its owner.
create or replace function public.create_boutique(p_name text, p_slug text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := (select auth.uid());
  b uuid;
begin
  if uid is null then
    raise exception 'Not signed in' using errcode = '28000';
  end if;
  insert into public.boutiques (name, slug) values (p_name, p_slug) returning id into b;
  insert into public.members (boutique_id, user_id, role) values (b, uid, 'owner');
  return b;
end;
$$;

-- Owner and staff change status here. The trigger on orders checks the transition.
create or replace function public.update_order_status(p_order_id uuid, p_status text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  b uuid;
begin
  select o.boutique_id into b from public.orders o where o.id = p_order_id;
  if b is null or not app.is_member(b) then
    raise exception 'Order not found' using errcode = 'P0002';
  end if;
  if p_status = 'confirmed' then
    raise exception 'Confirmed is set by the customer response' using errcode = '23514';
  end if;
  update public.orders set status = p_status where id = p_order_id;
  return p_status;
end;
$$;

-- Customer link. Called only by the server (service_role) after it validated
-- and rate limited the request. Saves the snapshot and moves created -> confirmed.
create or replace function public.respond_to_design(p_token text, p_response text, p_note text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.orders%rowtype;
  snap jsonb;
begin
  if p_response not in ('confirmed', 'change_requested') then
    raise exception 'Invalid response' using errcode = '22023';
  end if;

  select o.* into v
  from public.orders o
  join public.order_tokens t on t.order_id = o.id
  where t.token = p_token
  for update of o;

  if not found then
    raise exception 'Invalid link' using errcode = 'P0002';
  end if;

  snap := jsonb_build_object(
    'design_version', v.design_version,
    'garment_type', v.garment_type,
    'design_notes', v.design_notes,
    'due_date', v.due_date,
    'measurement', (
      select jsonb_build_object('id', m.id, 'garment_type', m.garment_type, 'values', m."values")
      from public.measurements m where m.id = v.measurement_id
    ),
    'media', (
      select coalesce(jsonb_agg(jsonb_build_object('type', om.type, 'file_path', om.file_path)
                                order by om.created_at, om.id), '[]'::jsonb)
      from public.order_media om
      where om.order_id = v.id and om.type in ('cloth', 'design')
    )
  );

  begin
    insert into public.confirmations (boutique_id, order_id, design_version, snapshot, response, note)
    values (v.boutique_id, v.id, v.design_version, snap, p_response, nullif(btrim(p_note), ''));
  exception
    when unique_violation then
      raise exception 'This design version already has a response' using errcode = '23505';
  end;

  if p_response = 'confirmed' and v.status = 'created' then
    update public.orders set status = 'confirmed' where id = v.id;
  end if;

  return jsonb_build_object(
    'order_id', v.id,
    'design_version', v.design_version,
    'response', p_response
  );
end;
$$;

-- Grants on functions. Nothing is callable by anon.
revoke all on function app.valid_transition(text, text) from public;
revoke all on function app.has_confirmed_version(uuid, int) from public;
revoke all on function app.orders_before_insert() from public;
revoke all on function app.orders_guard() from public;
revoke all on function app.orders_after_insert() from public;
revoke all on function app.orders_after_status_change() from public;
revoke all on function app.order_media_bump() from public;

revoke all on function public.create_boutique(text, text) from public, anon;
revoke all on function public.update_order_status(uuid, text) from public, anon;
revoke all on function public.respond_to_design(text, text, text) from public, anon, authenticated;
grant execute on function public.create_boutique(text, text) to authenticated;
grant execute on function public.update_order_status(uuid, text) to authenticated;
grant execute on function public.respond_to_design(text, text, text) to service_role;
