// Database tests: RLS, grants, triggers, composite foreign keys.
// Runs against PGlite with a stub of Supabase's auth/roles/storage (see setup.sql).
// See docs/decisions.md for what PGlite cannot test.
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { beforeAll, describe, expect, it } from 'vitest';

const here = __dirname;
const migrationsDir = join(here, '..', 'migrations');

const U = {
  ownerA: '00000000-0000-4000-8000-0000000000a1',
  staffA: '00000000-0000-4000-8000-0000000000a2',
  ownerB: '00000000-0000-4000-8000-0000000000b1',
  nobody: '00000000-0000-4000-8000-0000000000c1',
};

let db: PGlite;
let A: string; // boutique A id
let B: string; // boutique B id
let cA1: string; // customer in A with a measurement
let cA2: string; // second customer in A with a measurement
let cB1: string; // customer in B
let mA1: string; // measurement of cA1
let mA2: string; // measurement of cA2
let apptA: string; // appointment in A

type Who = { role: 'postgres' | 'anon' | 'authenticated' | 'service_role'; uid?: string };
const owner: Who = { role: 'authenticated', uid: U.ownerA };
const staff: Who = { role: 'authenticated', uid: U.staffA };
const ownerOfB: Who = { role: 'authenticated', uid: U.ownerB };
const anon: Who = { role: 'anon' };
const server: Who = { role: 'service_role' };
const admin: Who = { role: 'postgres' };

async function as<T>(who: Who, fn: () => Promise<T>): Promise<T> {
  await db.exec('reset role');
  await db.query(`select set_config('request.jwt.claim.sub', $1, false)`, [who.uid ?? '']);
  if (who.role !== 'postgres') await db.exec(`set role ${who.role}`);
  try {
    return await fn();
  } finally {
    await db.exec('reset role');
  }
}

async function rows<T = Record<string, unknown>>(who: Who, sql: string, params: unknown[] = []) {
  return as(who, async () => (await db.query<T>(sql, params)).rows);
}

async function one<T = Record<string, unknown>>(who: Who, sql: string, params: unknown[] = []) {
  const r = await rows<T>(who, sql, params);
  return r[0];
}

async function newOrder(customer = cA1, measurement: string | null = mA1): Promise<{ id: string; token: string }> {
  const o = await one<{ id: string }>(
    admin,
    `insert into public.orders (boutique_id, customer_id, measurement_id, garment_type, due_date)
     values ($1, $2, $3, 'blouse', current_date + 7) returning id`,
    [A, customer, measurement],
  );
  const t = await one<{ token: string }>(admin, `select token from public.order_tokens where order_id = $1`, [o.id]);
  return { id: o.id, token: t.token };
}

const orderState = (id: string) =>
  one<{ status: string; design_version: number }>(admin, `select status, design_version from public.orders where id = $1`, [id]);

beforeAll(async () => {
  db = new PGlite();
  await db.exec(readFileSync(join(here, 'setup.sql'), 'utf8'));
  const files = readdirSync(migrationsDir).filter((f) => f.endsWith('.sql')).sort();
  for (const f of files) await db.exec(readFileSync(join(migrationsDir, f), 'utf8'));

  for (const [email, id] of [['ownerA', U.ownerA], ['staffA', U.staffA], ['ownerB', U.ownerB], ['nobody', U.nobody]]) {
    await db.query(`insert into auth.users (id, email) values ($1, $2)`, [id, `${email}@example.com`]);
  }
  A = (await one<{ create_boutique: string }>(owner, `select public.create_boutique('Shop A', 'shop-a')`)).create_boutique;
  B = (await one<{ create_boutique: string }>(ownerOfB, `select public.create_boutique('Shop B', 'shop-b')`)).create_boutique;
  await db.query(`insert into public.members (boutique_id, user_id, role) values ($1, $2, 'staff')`, [A, U.staffA]);

  const cust = async (b: string, name: string, phone: string | null) => {
    const c = await one<{ id: string }>(admin, `insert into public.customers (boutique_id, name) values ($1, $2) returning id`, [b, name]);
    if (phone) await db.query(`insert into public.customer_contacts (customer_id, boutique_id, phone) values ($1, $2, $3)`, [c.id, b, phone]);
    return c.id;
  };
  cA1 = await cust(A, 'Asha', '919800000001');
  cA2 = await cust(A, 'Bela', '919800000002');
  cB1 = await cust(B, 'Chitra', '919800000003');
  const meas = async (b: string, c: string) =>
    (await one<{ id: string }>(admin, `insert into public.measurements (boutique_id, customer_id, garment_type, "values") values ($1, $2, 'blouse', '{"chest": 34}') returning id`, [b, c])).id;
  mA1 = await meas(A, cA1);
  mA2 = await meas(A, cA2);

  const first = await newOrder();
  await db.query(`insert into public.order_amounts (order_id, boutique_id, total) values ($1, $2, 2500)`, [first.id, A]);
  await db.query(`insert into public.payments (boutique_id, order_id, amount, method, kind) values ($1, $2, 500, 'cash', 'advance')`, [A, first.id]);

  apptA = (await one<{ id: string }>(admin,
    `insert into public.appointments (boutique_id, service, name, starts_at, ends_at)
     values ($1, 'trial', 'Guest', now() + interval '1 day', now() + interval '1 day 30 minutes') returning id`, [A])).id;
  await db.query(`insert into public.appointment_contacts (appointment_id, boutique_id, phone) values ($1, $2, '919800000009')`, [apptA, A]);
});

const ALL_TABLES = [
  'boutiques', 'members', 'customers', 'customer_contacts', 'measurements', 'orders', 'order_tokens',
  'order_amounts', 'order_media', 'confirmations', 'status_history', 'payments', 'appointments', 'appointment_contacts',
];

describe('structure', () => {
  it('has RLS enabled on every public table', async () => {
    const r = await rows<{ relname: string }>(admin,
      `select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
       where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity`);
    expect(r).toEqual([]);
  });
  it('created the private buckets', async () => {
    const r = await rows<{ id: string; public: boolean }>(admin, `select id, public from storage.buckets order by id`);
    expect(r).toEqual([{ id: 'booking-photos', public: false }, { id: 'order-media', public: false }]);
  });
});

describe('anon', () => {
  it.each(ALL_TABLES)('cannot read %s', async (t) => {
    await expect(rows(anon, `select count(*) from public.${t}`)).rejects.toThrow(/permission denied/);
  });
  it('cannot call app functions', async () => {
    await expect(rows(anon, `select public.create_boutique('x y', 'xyz')`)).rejects.toThrow(/permission denied/);
    await expect(rows(anon, `select public.respond_to_design('x', 'confirmed')`)).rejects.toThrow(/permission denied/);
    await expect(rows(anon, `select public.update_order_status(gen_random_uuid(), 'cutting')`)).rejects.toThrow(/permission denied/);
  });
});

describe('boutique isolation', () => {
  it('owner of B sees nothing of A', async () => {
    for (const t of ['orders', 'customers', 'measurements', 'appointments', 'status_history']) {
      const r = await rows<{ boutique_id: string }>(ownerOfB, `select boutique_id from public.${t}`);
      expect(r.every((x) => x.boutique_id === B)).toBe(true);
    }
    expect(await rows(ownerOfB, `select id from public.boutiques where id = $1`, [A])).toEqual([]);
    expect(await rows(ownerOfB, `select * from public.payments`)).toEqual([]);
    expect(await rows(ownerOfB, `select * from public.order_tokens`)).toEqual([]);
  });
  it('a user without membership sees nothing', async () => {
    const who: Who = { role: 'authenticated', uid: U.nobody };
    for (const t of ALL_TABLES) expect(await rows(who, `select 1 from public.${t}`)).toEqual([]);
  });
  it("owner of B cannot write into A's order", async () => {
    const { id } = await newOrder();
    await expect(rows(ownerOfB, `insert into public.payments (boutique_id, order_id, amount, method) values ($1, $2, 10, 'cash')`, [A, id]))
      .rejects.toThrow(/row-level security/);
    expect(await rows(ownerOfB, `update public.orders set design_notes = 'x' where id = $1 returning id`, [id])).toEqual([]);
  });
});

describe('staff', () => {
  it('reads shop data', async () => {
    expect((await rows(staff, `select id from public.boutiques`)).length).toBe(1);
    expect((await rows(staff, `select id from public.orders`)).length).toBeGreaterThan(0);
    expect((await rows(staff, `select id from public.customers`)).length).toBeGreaterThanOrEqual(2);
    expect((await rows(staff, `select id from public.measurements`)).length).toBeGreaterThanOrEqual(2);
    expect((await rows(staff, `select id from public.appointments`)).length).toBeGreaterThanOrEqual(1);
    expect((await rows(staff, `select id from public.status_history`)).length).toBeGreaterThan(0);
  });
  it.each(['customer_contacts', 'appointment_contacts', 'order_tokens', 'order_amounts', 'payments'])(
    'reads no rows from %s',
    async (t) => {
      expect(await rows(staff, `select * from public.${t}`)).toEqual([]);
    },
  );
  it('owner reads the same owner-only tables', async () => {
    for (const t of ['customer_contacts', 'appointment_contacts', 'order_tokens', 'order_amounts', 'payments']) {
      expect((await rows(owner, `select * from public.${t}`)).length).toBeGreaterThan(0);
    }
  });
  it('cannot create customers, orders, payments or members', async () => {
    await expect(rows(staff, `insert into public.customers (boutique_id, name) values ($1, 'X')`, [A])).rejects.toThrow(/row-level security/);
    await expect(rows(staff, `insert into public.orders (boutique_id, customer_id, garment_type, due_date) values ($1, $2, 'x', current_date)`, [A, cA1]))
      .rejects.toThrow(/row-level security/);
    await expect(rows(staff, `insert into public.payments (boutique_id, order_id, amount, method) values ($1, gen_random_uuid(), 1, 'cash')`, [A]))
      .rejects.toThrow(/row-level security/);
    await expect(rows(staff, `insert into public.members (boutique_id, user_id, role) values ($1, $2, 'staff')`, [A, U.nobody]))
      .rejects.toThrow(/permission denied/);
  });
  it('cannot edit orders, boutique settings or appointments', async () => {
    const { id } = await newOrder();
    expect(await rows(staff, `update public.orders set design_notes = 'x' where id = $1 returning id`, [id])).toEqual([]);
    expect(await rows(staff, `update public.boutiques set name = 'Hacked' where id = $1 returning id`, [A])).toEqual([]);
    // 0011 revoked the direct UPDATE grant on appointments (owners use
    // set_appointment_status / reschedule_appointment), so this is now refused
    // outright instead of matching zero rows.
    await expect(rows(staff, `update public.appointments set status = 'accepted' where id = $1 returning id`, [apptA]))
      .rejects.toThrow(/permission denied/);
  });
  it('cannot change status with a direct update', async () => {
    const { id } = await newOrder();
    await expect(rows(staff, `update public.orders set status = 'cutting' where id = $1`, [id])).rejects.toThrow(/permission denied/);
  });
  it('cannot change status of an order in another boutique', async () => {
    const { id } = await newOrder();
    await expect(rows(ownerOfB, `select public.update_order_status($1, 'cutting')`, [id])).rejects.toThrow(/Order not found/);
  });
});

describe('owner column grants', () => {
  it('creates an order that starts as created, version 1, with a token', async () => {
    const o = await one<{ id: string; status: string; design_version: number }>(owner,
      `insert into public.orders (boutique_id, customer_id, measurement_id, garment_type, due_date)
       values ($1, $2, $3, 'lehenga', current_date + 5) returning id, status, design_version`, [A, cA1, mA1]);
    expect(o.status).toBe('created');
    expect(o.design_version).toBe(1);
    const t = await one<{ token: string }>(owner, `select token from public.order_tokens where order_id = $1`, [o.id]);
    expect(t.token).toMatch(/^[0-9a-f]{64}$/);
    expect(await rows(staff, `select * from public.order_tokens where order_id = $1`, [o.id])).toEqual([]);
  });
  it('cannot insert an order with its own status or version', async () => {
    await expect(rows(owner, `insert into public.orders (boutique_id, customer_id, garment_type, due_date, status) values ($1, $2, 'x', current_date, 'cutting')`, [A, cA1]))
      .rejects.toThrow(/permission denied/);
    await expect(rows(owner, `insert into public.orders (boutique_id, customer_id, garment_type, due_date, design_version) values ($1, $2, 'x', current_date, 9)`, [A, cA1]))
      .rejects.toThrow(/permission denied/);
  });
  it('cannot update status or version directly', async () => {
    const { id } = await newOrder();
    await expect(rows(owner, `update public.orders set status = 'cutting' where id = $1`, [id])).rejects.toThrow(/permission denied/);
    await expect(rows(owner, `update public.orders set design_version = 1 where id = $1`, [id])).rejects.toThrow(/permission denied/);
  });
  it('cannot change plan or deletion flag of the boutique', async () => {
    await expect(rows(owner, `update public.boutiques set plan = 'pro' where id = $1`, [A])).rejects.toThrow(/permission denied/);
  });
  it('can edit settings and measurements are append-only', async () => {
    expect((await rows(owner, `update public.boutiques set daily_capacity = 8 where id = $1 returning id`, [A])).length).toBe(1);
    await expect(rows(owner, `update public.measurements set garment_type = 'x' where id = $1`, [mA1])).rejects.toThrow(/permission denied/);
    await expect(rows(owner, `delete from public.measurements where id = $1`, [mA1])).rejects.toThrow(/permission denied/);
  });
});

describe('status flow and confirmation', () => {
  it('rejects skipping steps and direct confirmed without a response', async () => {
    const { id } = await newOrder();
    await expect(rows(staff, `select public.update_order_status($1, 'cutting')`, [id])).rejects.toThrow(/Invalid status change/);
    await expect(rows(staff, `select public.update_order_status($1, 'confirmed')`, [id])).rejects.toThrow(/set by the customer/);
    await expect(rows(admin, `update public.orders set status = 'confirmed' where id = $1`, [id])).rejects.toThrow(/is not confirmed/);
  });

  it('customer response: validates token, note, and one response per version', async () => {
    const { id, token } = await newOrder();
    await expect(rows(server, `select public.respond_to_design('nope', 'confirmed')`)).rejects.toThrow(/Invalid link/);
    await expect(rows(server, `select public.respond_to_design($1, 'maybe')`, [token])).rejects.toThrow(/Invalid response/);
    await expect(rows(server, `select public.respond_to_design($1, 'change_requested', '  ')`, [token])).rejects.toThrow(/check constraint/);
    await rows(server, `select public.respond_to_design($1, 'change_requested', 'Make the neck deeper')`, [token]);
    expect((await orderState(id)).status).toBe('created');
    await expect(rows(server, `select public.respond_to_design($1, 'confirmed')`, [token])).rejects.toThrow(/already has a response/);
  });

  it('walks the full flow with history, including trial back to stitching', async () => {
    const { id, token } = await newOrder();
    await rows(server, `select public.respond_to_design($1, 'confirmed')`, [token]);
    const c = await one<{ snapshot: { garment_type: string; design_version: number; measurement: { values: { chest: number } } }; response: string; created_at: string }>(admin, `select snapshot, response, created_at from public.confirmations where order_id = $1`, [id]);
    expect(c.response).toBe('confirmed');
    expect(c.snapshot.garment_type).toBe('blouse');
    expect(c.snapshot.design_version).toBe(1);
    expect(c.snapshot.measurement.values.chest).toBe(34);
    expect(c.created_at).toBeTruthy();

    for (const s of ['cutting', 'stitching', 'trial', 'stitching', 'trial', 'ready', 'delivered']) {
      await rows(staff, `select public.update_order_status($1, $2)`, [id, s]);
    }
    await expect(rows(owner, `select public.update_order_status($1, 'ready')`, [id])).rejects.toThrow(/Invalid status change/);
    const h = await rows<{ status: string; changed_by: string | null }>(admin, `select status, changed_by from public.status_history where order_id = $1 order by created_at, id`, [id]);
    expect(h.map((x) => x.status)).toEqual(['created', 'confirmed', 'cutting', 'stitching', 'trial', 'stitching', 'trial', 'ready', 'delivered']);
    expect(h[0].changed_by).toBeNull();
    expect(h[2].changed_by).toBe(U.staffA);
  });
});

describe('design version', () => {
  it('increases on design edits and sends a confirmed order back to created', async () => {
    const { id, token } = await newOrder();
    await rows(server, `select public.respond_to_design($1, 'confirmed')`, [token]);
    expect(await orderState(id)).toEqual({ status: 'confirmed', design_version: 1 });

    await rows(owner, `update public.orders set design_notes = 'deeper neck' where id = $1`, [id]);
    expect(await orderState(id)).toEqual({ status: 'created', design_version: 2 });
    await expect(rows(staff, `select public.update_order_status($1, 'cutting')`, [id])).rejects.toThrow(/Invalid status change/);

    await rows(server, `select public.respond_to_design($1, 'confirmed')`, [token]);
    expect(await orderState(id)).toEqual({ status: 'confirmed', design_version: 2 });
    expect((await rows(admin, `select 1 from public.confirmations where order_id = $1`, [id])).length).toBe(2);

    // Changing the due date is not a design change.
    await rows(owner, `update public.orders set due_date = due_date + 1 where id = $1`, [id]);
    expect((await orderState(id)).design_version).toBe(2);

    // Switching to a newer measurement of the same customer is a design change.
    const m2 = await one<{ id: string }>(admin,
      `insert into public.measurements (boutique_id, customer_id, garment_type, "values") values ($1, $2, 'blouse', '{"chest": 35}') returning id`, [A, cA1]);
    await rows(owner, `update public.orders set measurement_id = $2 where id = $1`, [id, m2.id]);
    expect(await orderState(id)).toEqual({ status: 'created', design_version: 3 });
  });

  it('increases when cloth or design media changes, not for voice notes', async () => {
    const { id } = await newOrder();
    const path = (n: string) => `${A}/${id}/${n}`;
    await rows(owner, `insert into public.order_media (boutique_id, order_id, type, file_path) values ($1, $2, 'voice', $3)`, [A, id, path('v.webm')]);
    expect((await orderState(id)).design_version).toBe(1);
    await rows(owner, `insert into public.order_media (boutique_id, order_id, type, file_path) values ($1, $2, 'design', $3)`, [A, id, path('d.jpg')]);
    expect((await orderState(id)).design_version).toBe(2);
    await rows(owner, `insert into public.order_media (boutique_id, order_id, type, file_path) values ($1, $2, 'cloth', $3)`, [A, id, path('c.jpg')]);
    expect((await orderState(id)).design_version).toBe(3);
    await rows(owner, `delete from public.order_media where file_path = $1`, [path('c.jpg')]);
    expect((await orderState(id)).design_version).toBe(4);
  });

  it('reverts a confirmed order when design media is added', async () => {
    const { id, token } = await newOrder();
    await rows(server, `select public.respond_to_design($1, 'confirmed')`, [token]);
    await rows(owner, `insert into public.order_media (boutique_id, order_id, type, file_path) values ($1, $2, 'design', $3)`, [A, id, `${A}/${id}/n.jpg`]);
    expect(await orderState(id)).toEqual({ status: 'created', design_version: 2 });
    const h = await rows<{ status: string }>(admin, `select status from public.status_history where order_id = $1 order by created_at, id`, [id]);
    expect(h.map((x) => x.status)).toEqual(['created', 'confirmed', 'created']);
  });

  it('keeps the status when the design changes after cutting started', async () => {
    const { id, token } = await newOrder();
    await rows(server, `select public.respond_to_design($1, 'confirmed')`, [token]);
    await rows(staff, `select public.update_order_status($1, 'cutting')`, [id]);
    await rows(owner, `update public.orders set garment_type = 'kurti' where id = $1`, [id]);
    expect(await orderState(id)).toEqual({ status: 'cutting', design_version: 2 });
  });
});

describe('create_boutique', () => {
  it('requires a signed-in user, a valid slug and one boutique per user', async () => {
    await expect(rows({ role: 'authenticated' }, `select public.create_boutique('Nope', 'nope-shop')`)).rejects.toThrow(/Not signed in/);
    await expect(rows({ role: 'authenticated', uid: U.nobody }, `select public.create_boutique('Bad', 'A')`)).rejects.toThrow(/check constraint/);
    await expect(rows(owner, `select public.create_boutique('Again', 'again-shop')`)).rejects.toThrow(/members_user_id_key/);
    await expect(rows({ role: 'authenticated', uid: U.nobody }, `select public.create_boutique('Dup', 'shop-a')`)).rejects.toThrow(/boutiques_slug_key/);
  });
});

describe('same-boutique composite foreign keys', () => {
  // Each case inserts a child in boutique B that points at a parent in boutique A.
  // The insert runs as the database owner, so only the foreign key can stop it.
  it('rejects children that point at a parent in another boutique', async () => {
    const o = await newOrder();
    const spare = await newOrder();
    const fresh = await one<{ id: string }>(admin, `insert into public.customers (boutique_id, name) values ($1, 'Spare') returning id`, [A]);
    await db.query(`delete from public.order_tokens where order_id = $1`, [spare.id]);
    const apptNoContact = (await one<{ id: string }>(admin,
      `insert into public.appointments (boutique_id, service, name, starts_at, ends_at)
       values ($1, 'pickup', 'Other', now() + interval '2 days', now() + interval '2 days 30 minutes') returning id`, [A])).id;

    const cases: [string, string, unknown[]][] = [
      ['customer_contacts', `insert into public.customer_contacts (customer_id, boutique_id, phone) values ($1, $2, '919811111111')`, [fresh.id, B]],
      ['measurements', `insert into public.measurements (boutique_id, customer_id, garment_type) values ($2, $1, 'x')`, [cA1, B]],
      ['orders (customer)', `insert into public.orders (boutique_id, customer_id, garment_type, due_date) values ($2, $1, 'x', current_date)`, [cA1, B]],
      ['order_tokens', `insert into public.order_tokens (order_id, boutique_id) values ($1, $2)`, [spare.id, B]],
      ['order_amounts', `insert into public.order_amounts (order_id, boutique_id, total) values ($1, $2, 1)`, [o.id, B]],
      ['order_media', `insert into public.order_media (boutique_id, order_id, type, file_path) values ($2, $1, 'voice', $3)`, [o.id, B, `${B}/x.webm`]],
      ['confirmations', `insert into public.confirmations (boutique_id, order_id, design_version, snapshot, response) values ($2, $1, 99, '{}', 'confirmed')`, [o.id, B]],
      ['status_history', `insert into public.status_history (boutique_id, order_id, status) values ($2, $1, 'created')`, [o.id, B]],
      ['payments', `insert into public.payments (boutique_id, order_id, amount, method) values ($2, $1, 5, 'cash')`, [o.id, B]],
      ['appointment_contacts', `insert into public.appointment_contacts (appointment_id, boutique_id, phone) values ($1, $2, '919822222222')`, [apptNoContact, B]],
    ];
    for (const [name, sql, params] of cases) {
      await expect(db.query(sql, params), name).rejects.toThrow(/foreign key/);
    }
  });

  it("rejects an order whose measurement belongs to another customer", async () => {
    await expect(db.query(
      `insert into public.orders (boutique_id, customer_id, measurement_id, garment_type, due_date) values ($1, $2, $3, 'x', current_date)`,
      [A, cA1, mA2],
    )).rejects.toThrow(/foreign key/);
  });

  it("rejects switching an order to another customer's measurement", async () => {
    const { id } = await newOrder();
    await expect(rows(owner, `update public.orders set measurement_id = $2 where id = $1`, [id, mA2])).rejects.toThrow(/foreign key/);
  });

  it('rejects an order for a customer of another boutique even when the owner passes RLS', async () => {
    await expect(rows(owner, `insert into public.orders (boutique_id, customer_id, garment_type, due_date) values ($1, $2, 'x', current_date)`, [A, cB1]))
      .rejects.toThrow(/foreign key/);
  });
});
