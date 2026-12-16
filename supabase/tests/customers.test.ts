// Phase 2 database tests: create_customer, update_customer, customer delete.
// Runs every migration (including 0008) on PGlite with the Supabase stub (setup.sql).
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

type Who = { role: 'postgres' | 'anon' | 'authenticated'; uid?: string };
const owner: Who = { role: 'authenticated', uid: U.ownerA };
const staff: Who = { role: 'authenticated', uid: U.staffA };
const ownerOfB: Who = { role: 'authenticated', uid: U.ownerB };
const nobody: Who = { role: 'authenticated', uid: U.nobody };
const anon: Who = { role: 'anon' };
const admin: Who = { role: 'postgres' };

let db: PGlite;
let A: string;
let B: string;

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
  return (await rows<T>(who, sql, params))[0];
}
// Postgres error code (SQLSTATE) of a failing statement.
async function errCode(who: Who, sql: string, params: unknown[] = []) {
  try {
    await rows(who, sql, params);
  } catch (e) {
    const err = e as { code?: string; message?: string };
    return { code: err.code, message: err.message ?? '' };
  }
  throw new Error('expected an error: ' + sql);
}

const create = (who: Who, name: string, notes: string | null = null, phone: string | null = null) =>
  one<{ id: string }>(who, `select public.create_customer($1, $2, $3) as id`, [name, notes, phone]).then((r) => r.id);
const update = (who: Who, id: string, name: string, notes: string | null, phone: string | null) =>
  rows(who, `select public.update_customer($1, $2, $3, $4)`, [id, name, notes, phone]);
const contact = (id: string) =>
  one<{ phone: string }>(admin, `select phone from public.customer_contacts where customer_id = $1`, [id]);
const customer = (id: string) =>
  one<{ name: string; notes: string | null; boutique_id: string }>(admin, `select name, notes, boutique_id from public.customers where id = $1`, [id]);
const customerCount = async (b: string) =>
  Number((await one<{ n: number }>(admin, `select count(*)::int as n from public.customers where boutique_id = $1`, [b])).n);

beforeAll(async () => {
  db = new PGlite();
  await db.exec(readFileSync(join(here, 'setup.sql'), 'utf8'));
  for (const f of readdirSync(migrationsDir).filter((f) => f.endsWith('.sql')).sort()) {
    await db.exec(readFileSync(join(migrationsDir, f), 'utf8'));
  }
  for (const [email, id] of Object.entries(U)) {
    await db.query(`insert into auth.users (id, email) values ($1, $2)`, [id, `${email}@example.com`]);
  }
  A = (await one<{ b: string }>(owner, `select public.create_boutique('Shop A', 'shop-a') as b`)).b;
  B = (await one<{ b: string }>(ownerOfB, `select public.create_boutique('Shop B', 'shop-b') as b`)).b;
  await db.query(`insert into public.members (boutique_id, user_id, role) values ($1, $2, 'staff')`, [A, U.staffA]);
});

describe('function setup', () => {
  it('both functions run as the caller (not security definer)', async () => {
    const r = await rows<{ proname: string; prosecdef: boolean }>(
      admin,
      `select proname, prosecdef from pg_proc where proname in ('create_customer', 'update_customer') order by proname`,
    );
    expect(r).toEqual([
      { proname: 'create_customer', prosecdef: false },
      { proname: 'update_customer', prosecdef: false },
    ]);
  });
  it('authenticated can execute them, anon cannot', async () => {
    const r = await rows<{ fn: string; auth: boolean; anon: boolean }>(
      admin,
      `select p.proname as fn,
              has_function_privilege('authenticated', p.oid, 'execute') as auth,
              has_function_privilege('anon', p.oid, 'execute') as anon
       from pg_proc p where p.proname in ('create_customer', 'update_customer') order by 1`,
    );
    expect(r).toEqual([
      { fn: 'create_customer', auth: true, anon: false },
      { fn: 'update_customer', auth: true, anon: false },
    ]);
    expect((await errCode(anon, `select public.create_customer('X')`)).code).toBe('42501');
  });
});

describe('create_customer', () => {
  it('owner creates a customer with a phone in their own boutique', async () => {
    const id = await create(owner, '  Rani Patel  ', '  likes deep neck ', '+919876543210');
    expect(await customer(id)).toEqual({ name: 'Rani Patel', notes: 'likes deep neck', boutique_id: A });
    expect(await contact(id)).toEqual({ phone: '+919876543210' });
  });
  it('owner creates a customer without a phone; blank notes become null', async () => {
    const id = await create(owner, 'રાની બુટિક', '   ', '  ');
    expect(await customer(id)).toEqual({ name: 'રાની બુટિક', notes: null, boutique_id: A });
    expect(await contact(id)).toBeUndefined();
  });
  it('staff, a user without a shop and the other owner cannot create in A', async () => {
    const before = await customerCount(A);
    expect((await errCode(staff, `select public.create_customer('Staff try')`)).code).toBe('42501');
    expect((await errCode(nobody, `select public.create_customer('Nobody try')`)).code).toBe('42501');
    const idB = await create(ownerOfB, 'In B');
    expect((await customer(idB)).boutique_id).toBe(B); // boutique comes from the caller's membership
    expect(await customerCount(A)).toBe(before);
  });
  it('a duplicate phone in the same boutique fails and leaves no customer behind', async () => {
    await create(owner, 'First', null, '+919800000001');
    const before = await customerCount(A);
    const e = await errCode(owner, `select public.create_customer('Second', null, '+919800000001')`);
    expect(e.code).toBe('23505');
    expect(e.message).toContain('customer_contacts_boutique_id_phone_key'); // the app maps this name
    expect(await customerCount(A)).toBe(before);
  });
  it('the same phone is allowed in another boutique', async () => {
    const id = await create(ownerOfB, 'Other shop', null, '+919800000001');
    expect(await contact(id)).toEqual({ phone: '+919800000001' });
  });
  it('an invalid phone or name fails and leaves no customer behind', async () => {
    const before = await customerCount(A);
    expect((await errCode(owner, `select public.create_customer('Bad phone', null, '12ab')`)).code).toBe('23514');
    expect((await errCode(owner, `select public.create_customer('   ')`)).code).toBe('23514');
    expect((await errCode(owner, `select public.create_customer($1)`, ['x'.repeat(121)])).code).toBe('23514');
    expect(await customerCount(A)).toBe(before);
  });
});

describe('update_customer', () => {
  it('owner edits name and notes, adds, changes and removes the phone', async () => {
    const id = await create(owner, 'Meena');
    await update(owner, id, 'Meena Shah', 'new note', '+919811111111');
    expect(await customer(id)).toEqual({ name: 'Meena Shah', notes: 'new note', boutique_id: A });
    expect(await contact(id)).toEqual({ phone: '+919811111111' });
    await update(owner, id, 'Meena Shah', 'new note', '+919822222222');
    expect(await contact(id)).toEqual({ phone: '+919822222222' });
    await update(owner, id, 'Meena Shah', '', null);
    expect(await contact(id)).toBeUndefined();
    expect((await customer(id)).notes).toBeNull();
  });
  it('staff cannot edit (42501) and nothing changes', async () => {
    const id = await create(owner, 'Kept', 'note', '+919833333333');
    expect((await errCode(staff, `select public.update_customer($1, 'Changed', null, null)`, [id])).code).toBe('42501');
    expect(await customer(id)).toEqual({ name: 'Kept', notes: 'note', boutique_id: A });
    expect(await contact(id)).toEqual({ phone: '+919833333333' });
  });
  it("the other boutique's owner gets not found (P0002) and nothing changes", async () => {
    const id = await create(owner, 'Private');
    expect((await errCode(ownerOfB, `select public.update_customer($1, 'Hacked', null, null)`, [id])).code).toBe('P0002');
    expect((await customer(id)).name).toBe('Private');
  });
  it('a duplicate phone rolls back the whole update', async () => {
    await create(owner, 'Has phone', null, '+919844444444');
    const id = await create(owner, 'Will fail');
    const e = await errCode(owner, `select public.update_customer($1, 'Renamed', null, '+919844444444')`, [id]);
    expect(e.code).toBe('23505');
    expect((await customer(id)).name).toBe('Will fail'); // name change rolled back too
    expect(await contact(id)).toBeUndefined();
  });
});

describe('delete customer', () => {
  async function withChildren() {
    const id = await create(owner, 'To delete', null, `+9198${Math.floor(10000000 + Math.random() * 89999999)}`);
    await rows(owner, `insert into public.measurements (boutique_id, customer_id, garment_type, "values") values ($1, $2, 'blouse', '{"bust": 34}')`, [A, id]);
    return id;
  }
  const measurementCount = async (id: string) =>
    Number((await one<{ n: number }>(admin, `select count(*)::int as n from public.measurements where customer_id = $1`, [id])).n);

  it('owner deletes a customer with no orders; the phone and measurements go too', async () => {
    const id = await withChildren();
    expect(await contact(id)).toBeDefined();
    expect(await measurementCount(id)).toBe(1);
    const deleted = await rows(owner, `delete from public.customers where id = $1 returning id`, [id]);
    expect(deleted).toHaveLength(1);
    expect(await customer(id)).toBeUndefined();
    expect(await contact(id)).toBeUndefined();
    expect(await measurementCount(id)).toBe(0);
  });
  it('a customer with an order is not deleted (0 rows), even by the owner', async () => {
    const id = await withChildren();
    await db.query(
      `insert into public.orders (boutique_id, customer_id, garment_type, due_date) values ($1, $2, 'blouse', current_date + 7)`,
      [A, id],
    );
    expect(await rows(owner, `delete from public.customers where id = $1 returning id`, [id])).toHaveLength(0);
    expect(await customer(id)).toBeDefined();
    expect(await contact(id)).toBeDefined();
  });
  it('the orders foreign key still blocks it when RLS is bypassed', async () => {
    const id = await withChildren();
    await db.query(
      `insert into public.orders (boutique_id, customer_id, garment_type, due_date) values ($1, $2, 'blouse', current_date + 7)`,
      [A, id],
    );
    expect((await errCode(admin, `delete from public.customers where id = $1`, [id])).code).toBe('23503');
  });
  it('staff and the other owner delete nothing', async () => {
    const id = await withChildren();
    expect(await rows(staff, `delete from public.customers where id = $1 returning id`, [id])).toHaveLength(0);
    expect(await rows(ownerOfB, `delete from public.customers where id = $1 returning id`, [id])).toHaveLength(0);
    expect(await customer(id)).toBeDefined();
  });
  it('staff still cannot delete phones directly', async () => {
    const id = await withChildren();
    expect(await rows(staff, `delete from public.customer_contacts where customer_id = $1 returning customer_id`, [id])).toHaveLength(0);
    expect(await contact(id)).toBeDefined();
  });
});

describe('measurements stay append-only and owner-only', () => {
  it('owner cannot update or delete a measurement; staff cannot insert', async () => {
    const id = await create(owner, 'Measured');
    const m = await one<{ id: string }>(
      owner,
      `insert into public.measurements (boutique_id, customer_id, garment_type, "values") values ($1, $2, 'kurti', '{"chest": 36}') returning id`,
      [A, id],
    );
    expect((await errCode(owner, `update public.measurements set "values" = '{}' where id = $1`, [m.id])).code).toBe('42501');
    expect((await errCode(owner, `delete from public.measurements where id = $1`, [m.id])).code).toBe('42501');
    expect(
      (await errCode(staff, `insert into public.measurements (boutique_id, customer_id, garment_type, "values") values ($1, $2, 'kurti', '{}')`, [A, id])).code,
    ).toBe('42501');
  });
  it('staff read measurements and customers of their boutique, but no phones', async () => {
    const id = await create(owner, 'Visible', 'notes ok', '+919855555555');
    expect(await rows(staff, `select name, notes from public.customers where id = $1`, [id])).toEqual([{ name: 'Visible', notes: 'notes ok' }]);
    expect(await rows(staff, `select phone from public.customer_contacts where customer_id = $1`, [id])).toEqual([]);
  });
});
