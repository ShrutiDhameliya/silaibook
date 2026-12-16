// Phase 3 database tests (migration 0009): storage path policy, create/update
// orders, media add/remove, customer link, design response, rate limiting.
// Runs every migration on PGlite with the Supabase stub (setup.sql).
// Uploads are simulated by inserting into storage.objects with the metadata the
// Storage API records. The real Storage API is NOT tested here.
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

type Who = { role: 'postgres' | 'anon' | 'authenticated' | 'service_role'; uid?: string };
const owner: Who = { role: 'authenticated', uid: U.ownerA };
const staff: Who = { role: 'authenticated', uid: U.staffA };
const ownerOfB: Who = { role: 'authenticated', uid: U.ownerB };
const nobody: Who = { role: 'authenticated', uid: U.nobody };
const anon: Who = { role: 'anon' };
const server: Who = { role: 'service_role' };
const admin: Who = { role: 'postgres' };

let db: PGlite;
let A: string;
let B: string;
let cA: string; // customer in A
let cA2: string; // second customer in A
let cB: string; // customer in B
let mA: string; // measurement of cA
let mA2: string; // measurement of cA2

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
async function errCode(who: Who, sql: string, params: unknown[] = []) {
  try {
    await rows(who, sql, params);
  } catch (e) {
    const err = e as { code?: string; message?: string };
    return { code: err.code, message: err.message ?? '' };
  }
  throw new Error('expected an error: ' + sql);
}

const uuid = () => crypto.randomUUID();
const MB = 1024 * 1024;
const today = async () => (await one<{ d: string }>(admin, `select app.today_ist()::text as d`)).d;
const daysFromToday = async (n: number) =>
  (await one<{ d: string }>(admin, `select (app.today_ist() + $1::int)::text as d`, [n])).d;

// Simulates a Storage API upload (row + recorded metadata), as `who`.
async function upload(who: Who, path: string, mimetype: string, size: number) {
  await rows(who, `insert into storage.objects (bucket_id, name, metadata) values ('order-media', $1, $2::jsonb)`, [
    path,
    JSON.stringify({ size, mimetype }),
  ]);
  return path;
}
const photoPath = (b: string, order: string) => `${b}/${order}/${uuid()}.jpg`;
const voicePath = (b: string, order: string) => `${b}/${order}/${uuid()}.webm`;

type Media = { type: 'cloth' | 'design' | 'voice'; path: string };
type OrderArgs = {
  id?: string;
  customer?: string;
  garment?: string;
  measurement?: string | null;
  notes?: string | null;
  due?: string;
  total?: number;
  advance?: number;
  method?: string | null;
  media?: Media[];
};
const createSql = `select public.create_order($1, $2, $3, $4, $5, $6::date, $7, $8, $9, $10::jsonb) as id`;
async function orderParams(a: OrderArgs) {
  return [
    a.id ?? uuid(),
    a.customer ?? cA,
    a.garment ?? 'blouse',
    a.measurement === undefined ? mA : a.measurement,
    a.notes ?? 'deep back neck',
    a.due ?? (await daysFromToday(7)),
    a.total ?? 1500,
    a.advance ?? 0,
    a.method ?? null,
    JSON.stringify(a.media ?? []),
  ];
}
// Uploads one photo as the owner and creates the order.
async function newOrder(a: OrderArgs = {}) {
  const id = a.id ?? uuid();
  const media = a.media ?? [{ type: 'design' as const, path: await upload(owner, photoPath(A, id), 'image/jpeg', 2 * MB) }];
  const r = await one<{ id: string }>(owner, createSql, await orderParams({ ...a, id, media }));
  return r.id;
}
const state = (id: string) =>
  one<{ status: string; design_version: number }>(admin, `select status, design_version from public.orders where id = $1`, [id]);
const tokenOf = async (id: string) =>
  (await one<{ token: string }>(admin, `select token from public.order_tokens where order_id = $1`, [id])).token;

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
  cA = (await one<{ id: string }>(owner, `select public.create_customer('Rani Patel', null, '+919876543210') as id`)).id;
  cA2 = (await one<{ id: string }>(owner, `select public.create_customer('Meena Shah') as id`)).id;
  cB = (await one<{ id: string }>(ownerOfB, `select public.create_customer('Other shop customer') as id`)).id;
  mA = (await one<{ id: string }>(owner, `insert into public.measurements (boutique_id, customer_id, garment_type, "values") values ($1, $2, 'blouse', '{"bust": 34}') returning id`, [A, cA])).id;
  mA2 = (await one<{ id: string }>(owner, `insert into public.measurements (boutique_id, customer_id, garment_type, "values") values ($1, $2, 'blouse', '{"bust": 36}') returning id`, [A, cA2])).id;
});

describe('grants and setup', () => {
  it('only service_role can execute the link, response and rate-limit functions', async () => {
    const r = await rows<{ fn: string; anon: boolean; auth: boolean; service: boolean }>(
      admin,
      `select p.proname as fn,
              has_function_privilege('anon', p.oid, 'execute') as anon,
              has_function_privilege('authenticated', p.oid, 'execute') as auth,
              has_function_privilege('service_role', p.oid, 'execute') as service
       from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public' and p.proname in ('get_order_for_link', 'respond_to_design_version', 'rate_limit_hit')
       order by 1`,
    );
    expect(r).toEqual([
      { fn: 'get_order_for_link', anon: false, auth: false, service: true },
      { fn: 'rate_limit_hit', anon: false, auth: false, service: true },
      { fn: 'respond_to_design_version', anon: false, auth: false, service: true },
    ]);
  });
  it('order functions: authenticated yes (owner checked inside), anon no; all run as the caller', async () => {
    const r = await rows<{ fn: string; anon: boolean; auth: boolean; definer: boolean }>(
      admin,
      `select p.proname as fn,
              has_function_privilege('anon', p.oid, 'execute') as anon,
              has_function_privilege('authenticated', p.oid, 'execute') as auth,
              p.prosecdef as definer
       from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public' and p.proname in ('create_order', 'update_order', 'add_order_media', 'remove_order_media')
       order by 1`,
    );
    expect(r.map((x) => [x.fn, x.anon, x.auth, x.definer])).toEqual([
      ['add_order_media', false, true, false],
      ['create_order', false, true, false],
      ['remove_order_media', false, true, false],
      ['update_order', false, true, false],
    ]);
  });
  it('calls from anon and authenticated are refused', async () => {
    for (const who of [anon, owner]) {
      expect((await errCode(who, `select public.get_order_for_link($1)`, ['a'.repeat(64)])).code).toBe('42501');
      expect((await errCode(who, `select public.respond_to_design_version($1, 1, 'confirmed')`, ['a'.repeat(64)])).code).toBe('42501');
      expect((await errCode(who, `select public.rate_limit_hit('k', 1, 60)`)).code).toBe('42501');
    }
  });
  it('app.rate_limits has RLS on and no grants for anon or authenticated', async () => {
    const r = await one<{ rls: boolean; anon: boolean; auth: boolean }>(
      admin,
      `select c.relrowsecurity as rls,
              has_table_privilege('anon', 'app.rate_limits', 'select,insert,update,delete') as anon,
              has_table_privilege('authenticated', 'app.rate_limits', 'select,insert,update,delete') as auth
       from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'app' and c.relname = 'rate_limits'`,
    );
    expect(r).toEqual({ rls: true, anon: false, auth: false });
  });
  it('bucket limit is 10 MB and allows the phone recorder types', async () => {
    const r = await one<{ size: number; mimes: string[] }>(admin, `select file_size_limit::int as size, allowed_mime_types as mimes from storage.buckets where id = 'order-media'`);
    expect(r.size).toBe(10 * MB);
    expect(r.mimes).toEqual(expect.arrayContaining(['image/jpeg', 'audio/webm', 'audio/mp4', 'audio/x-m4a', 'audio/aac']));
  });
  it('boutiques.locale defaults to gu; only the owner changes it; only en, hi, gu', async () => {
    expect((await one<{ locale: string }>(admin, `select locale from public.boutiques where id = $1`, [A])).locale).toBe('gu');
    expect(await rows(owner, `update public.boutiques set locale = 'hi' where id = $1 returning locale`, [A])).toEqual([{ locale: 'hi' }]);
    expect(await rows(staff, `update public.boutiques set locale = 'en' where id = $1 returning locale`, [A])).toEqual([]);
    expect((await errCode(owner, `update public.boutiques set locale = 'fr' where id = $1`, [A])).code).toBe('23514');
    await rows(owner, `update public.boutiques set locale = 'gu' where id = $1`, [A]);
  });
});

describe('storage path policy (order_media_insert)', () => {
  it('owner may upload {boutique}/{order}/{uuid}.{ext} into their own boutique', async () => {
    await upload(owner, photoPath(A, uuid()), 'image/jpeg', MB);
    await upload(owner, voicePath(A, uuid()), 'audio/webm', MB);
  });
  it("staff and the other owner cannot upload into A's folder", async () => {
    expect((await errCode(staff, `insert into storage.objects (bucket_id, name) values ('order-media', $1)`, [photoPath(A, uuid())])).code).toBe('42501');
    expect((await errCode(ownerOfB, `insert into storage.objects (bucket_id, name) values ('order-media', $1)`, [photoPath(A, uuid())])).code).toBe('42501');
  });
  it.each([
    ['no order folder', () => `${A}/${uuid()}.jpg`],
    ['not a uuid file name', () => `${A}/${uuid()}/photo.jpg`],
    ['executable extension', () => `${A}/${uuid()}/${uuid()}.exe`],
    ['upper-case extension', () => `${A}/${uuid()}/${uuid()}.JPG`],
    ['extra folder', () => `${A}/${uuid()}/x/${uuid()}.jpg`],
    ['path traversal', () => `${A}/../${uuid()}/${uuid()}.jpg`],
  ])('refuses %s', async (_label, path) => {
    const e = await errCode(owner, `insert into storage.objects (bucket_id, name) values ('order-media', $1)`, [path()]);
    expect(['42501', '22P02']).toContain(e.code); // policy violation or a non-uuid folder
  });
});

describe('create_order', () => {
  it('creates order, media, total, advance, token and history in one call; version stays 1', async () => {
    const id = uuid();
    const media: Media[] = [
      { type: 'cloth', path: await upload(owner, photoPath(A, id), 'image/jpeg', 3 * MB) },
      { type: 'design', path: await upload(owner, photoPath(A, id), 'image/webp', 9 * MB) },
      { type: 'voice', path: await upload(owner, voicePath(A, id), 'audio/webm;codecs=opus', 4 * MB) },
    ];
    expect(await newOrder({ id, media, total: 1500, advance: 500, method: 'cash' })).toBe(id);
    expect(await state(id)).toEqual({ status: 'created', design_version: 1 });
    expect(await tokenOf(id)).toMatch(/^[0-9a-f]{64}$/);
    expect(await rows(admin, `select status from public.status_history where order_id = $1`, [id])).toEqual([{ status: 'created' }]);
    expect((await rows(admin, `select type from public.order_media where order_id = $1 order by type`, [id])).map((r) => r.type)).toEqual(['cloth', 'design', 'voice']);
    expect(await one(admin, `select total::float as total from public.order_amounts where order_id = $1`, [id])).toEqual({ total: 1500 });
    expect(await rows(admin, `select amount::float as amount, method, kind from public.payments where order_id = $1`, [id])).toEqual([
      { amount: 500, method: 'cash', kind: 'advance' },
    ]);
  });
  it('no advance means no payment row', async () => {
    const id = await newOrder();
    expect(await rows(admin, `select 1 from public.payments where order_id = $1`, [id])).toEqual([]);
  });
  it('staff and users without a shop cannot create orders', async () => {
    for (const who of [staff, nobody]) {
      const id = uuid();
      const p = await orderParams({ id, media: [{ type: 'design', path: photoPath(A, id) }] });
      expect((await errCode(who, createSql, p)).code).toBe('42501');
    }
  });

  const failing: [string, (id: string) => Promise<OrderArgs>, string][] = [
    ['no photo (voice only)', async (id) => ({ media: [{ type: 'voice', path: await upload(owner, voicePath(A, id), 'audio/webm', MB) }] }), '23514'],
    ['empty media list', async () => ({ media: [] }), '23514'],
    ['file never uploaded', async (id) => ({ media: [{ type: 'design', path: photoPath(A, id) }] }), 'P0002'],
    ['file of another order', async () => ({ media: [{ type: 'design', path: await upload(owner, photoPath(A, uuid()), 'image/jpeg', MB) }] }), '22023'],
    ['file in another boutique', async (id) => ({ media: [{ type: 'design', path: await upload(ownerOfB, photoPath(B, id), 'image/jpeg', MB) }] }), '22023'],
    ['photo over 10 MB', async (id) => ({ media: [{ type: 'design', path: await upload(owner, photoPath(A, id), 'image/jpeg', 10 * MB + 1) }] }), '22023'],
    ['voice over 5 MB', async (id) => ({
      media: [
        { type: 'design', path: await upload(owner, photoPath(A, id), 'image/jpeg', MB) },
        { type: 'voice', path: await upload(owner, voicePath(A, id), 'audio/webm', 5 * MB + 1) },
      ],
    }), '22023'],
    ['audio sent as a photo', async (id) => ({ media: [{ type: 'design', path: await upload(owner, photoPath(A, id), 'audio/webm', MB) }] }), '22023'],
    ['two voice notes', async (id) => ({
      media: [
        { type: 'design', path: await upload(owner, photoPath(A, id), 'image/jpeg', MB) },
        { type: 'voice', path: await upload(owner, voicePath(A, id), 'audio/webm', MB) },
        { type: 'voice', path: await upload(owner, voicePath(A, id), 'audio/webm', MB) },
      ],
    }), '23514'],
    ['advance above the total', async () => ({ total: 100, advance: 101, method: 'cash' }), '23514'],
    ['advance without a method', async () => ({ advance: 100, method: null }), '23514'],
    ['negative total', async () => ({ total: -1 }), '23514'],
    ['due date yesterday', async () => ({ due: await daysFromToday(-1) }), '23514'],
    ["customer of another boutique", async () => ({ customer: cB, measurement: null }), '23503'],
    ["another customer's measurement", async () => ({ measurement: mA2 }), '23503'],
  ];
  it.each(failing)('refuses %s and writes nothing', async (_label, make, code) => {
    const id = uuid();
    const a = await make(id);
    const media = a.media ?? [{ type: 'design' as const, path: await upload(owner, photoPath(A, id), 'image/jpeg', MB) }];
    const e = await errCode(owner, createSql, await orderParams({ ...a, id, media }));
    expect(e.code).toBe(code);
    expect(await rows(admin, `select 1 from public.orders where id = $1`, [id])).toEqual([]);
    expect(await rows(admin, `select 1 from public.order_media where order_id = $1`, [id])).toEqual([]);
  });
  it('a due date of today is allowed; a reused order id is refused', async () => {
    const id = await newOrder({ due: await today() });
    const media = [{ type: 'design' as const, path: await upload(owner, photoPath(A, id), 'image/jpeg', MB) }];
    expect((await errCode(owner, createSql, await orderParams({ id, media }))).code).toBe('23505');
  });
  it('at most 10 photos', async () => {
    const id = uuid();
    const media: Media[] = [];
    for (let i = 0; i < 11; i++) media.push({ type: 'design', path: await upload(owner, photoPath(A, id), 'image/jpeg', MB) });
    expect((await errCode(owner, createSql, await orderParams({ id, media }))).code).toBe('23514');
  });
});

describe('update_order, add_order_media, remove_order_media', () => {
  it('notes change bumps the version; a due date change alone does not', async () => {
    const id = await newOrder({ total: 1000 });
    await rows(owner, `select public.update_order($1, 'blouse', $2, 'new notes', $3::date, 1000)`, [id, mA, await daysFromToday(7)]);
    expect(await state(id)).toEqual({ status: 'created', design_version: 2 });
    await rows(owner, `select public.update_order($1, 'blouse', $2, 'new notes', $3::date, 1200)`, [id, mA, await daysFromToday(9)]);
    expect(await state(id)).toEqual({ status: 'created', design_version: 2 });
    expect(await one(admin, `select total::float as total from public.order_amounts where order_id = $1`, [id])).toEqual({ total: 1200 });
  });
  it('total cannot go below what was paid; staff and the other owner cannot edit', async () => {
    const id = await newOrder({ total: 1000, advance: 600, method: 'upi' });
    const due = await daysFromToday(7);
    expect((await errCode(owner, `select public.update_order($1, 'blouse', $2, 'x', $3::date, 500)`, [id, mA, due])).code).toBe('23514');
    expect((await errCode(staff, `select public.update_order($1, 'blouse', $2, 'x', $3::date, 1000)`, [id, mA, due])).code).toBe('42501');
    expect((await errCode(ownerOfB, `select public.update_order($1, 'blouse', $2, 'x', $3::date, 1000)`, [id, mA, due])).code).toBe('P0002');
  });
  it('adding a photo after confirmation bumps the version and moves the order back to created', async () => {
    const id = await newOrder();
    await rows(server, `select public.respond_to_design_version($1, 1, 'confirmed')`, [await tokenOf(id)]);
    expect(await state(id)).toEqual({ status: 'confirmed', design_version: 1 });
    const path = await upload(owner, photoPath(A, id), 'image/jpeg', MB);
    await rows(owner, `select public.add_order_media($1, 'design', $2)`, [id, path]);
    expect(await state(id)).toEqual({ status: 'created', design_version: 2 });
  });
  it('one voice note per order; staff cannot add; files must belong to the order', async () => {
    const id = await newOrder();
    await rows(owner, `select public.add_order_media($1, 'voice', $2)`, [id, await upload(owner, voicePath(A, id), 'audio/mp4', MB)]);
    expect(await state(id)).toEqual({ status: 'created', design_version: 1 }); // voice does not bump
    expect((await errCode(owner, `select public.add_order_media($1, 'voice', $2)`, [id, await upload(owner, voicePath(A, id), 'audio/mp4', MB)])).code).toBe('23514');
    expect((await errCode(staff, `select public.add_order_media($1, 'design', $2)`, [id, await upload(owner, photoPath(A, id), 'image/jpeg', MB)])).code).toBe('42501');
    expect((await errCode(owner, `select public.add_order_media($1, 'design', $2)`, [id, await upload(owner, photoPath(A, uuid()), 'image/jpeg', MB)])).code).toBe('22023');
  });
  it('the last photo cannot be removed; removing another returns its path and bumps the version', async () => {
    const id = await newOrder();
    const [only] = await rows<{ id: string }>(admin, `select id from public.order_media where order_id = $1`, [id]);
    expect((await errCode(owner, `select public.remove_order_media($1)`, [only.id])).code).toBe('23514');
    const path = await upload(owner, photoPath(A, id), 'image/jpeg', MB);
    const added = (await one<{ id: string }>(owner, `select public.add_order_media($1, 'cloth', $2) as id`, [id, path])).id;
    expect((await errCode(staff, `select public.remove_order_media($1)`, [added])).code).toBe('42501');
    expect(await one(owner, `select public.remove_order_media($1) as path`, [added])).toEqual({ path });
    expect(await state(id)).toEqual({ status: 'created', design_version: 3 }); // +1 add, +1 remove
  });
});

describe('get_order_for_link', () => {
  it('returns only the allowed fields: no ids, customer, phone, amounts or voice notes', async () => {
    const id = uuid();
    const voice = await upload(owner, voicePath(A, id), 'audio/webm', MB);
    const photo = await upload(owner, photoPath(A, id), 'image/jpeg', MB);
    await newOrder({ id, total: 4321, advance: 1234, method: 'cash', media: [{ type: 'design', path: photo }, { type: 'voice', path: voice }] });
    const r = (await one<{ j: Record<string, unknown> }>(server, `select public.get_order_for_link($1) as j`, [await tokenOf(id)])).j;
    expect(Object.keys(r).sort()).toEqual(
      ['design_notes', 'design_version', 'due_date', 'garment_type', 'history', 'media', 'response', 'shop_locale', 'shop_name', 'status'].sort(),
    );
    expect(r.shop_name).toBe('Shop A');
    // Paths go only to the server, which signs them; the page never receives them
    // (tested in src/lib/order-link/data.test.ts). Only photo paths, never voice.
    expect(r.media).toEqual([{ type: 'design', path: photo }]);
    const { media: _paths, ...rest } = r;
    void _paths;
    const text = JSON.stringify(rest);
    for (const secret of [id, A, cA, 'Rani Patel', '+919876543210', '9876543210', '4321', '1234', voice, 'file_path']) {
      expect(text).not.toContain(secret);
    }
    expect(JSON.stringify(r)).not.toContain(voice);
  });
  it('returns null for a wrong, malformed or unknown token', async () => {
    for (const t of ['', 'abc', 'Z'.repeat(64), 'a'.repeat(64), "' or 1=1 --"]) {
      expect((await one<{ j: unknown }>(server, `select public.get_order_for_link($1) as j`, [t])).j).toBeNull();
    }
  });
  it('expires 30 days after delivery', async () => {
    const id = await newOrder();
    const token = await tokenOf(id);
    await rows(server, `select public.respond_to_design_version($1, 1, 'confirmed')`, [token]);
    for (const s of ['cutting', 'stitching', 'trial', 'ready', 'delivered']) await rows(owner, `select public.update_order_status($1, $2)`, [id, s]);
    const age = async (days: number) =>
      db.query(`update public.status_history set created_at = now() - make_interval(days => $2) where order_id = $1 and status = 'delivered'`, [id, days]);
    await age(29);
    expect((await one<{ j: unknown }>(server, `select public.get_order_for_link($1) as j`, [token])).j).not.toBeNull();
    await age(31);
    expect((await one<{ j: unknown }>(server, `select public.get_order_for_link($1) as j`, [token])).j).toBeNull();
    expect((await errCode(server, `select public.respond_to_design_version($1, 1, 'confirmed')`, [token])).code).toBe('P0002');
  });
});

describe('respond_to_design_version', () => {
  it('refuses a stale version (SB409) and saves nothing', async () => {
    const id = await newOrder();
    const e = await errCode(server, `select public.respond_to_design_version($1, 2, 'confirmed')`, [await tokenOf(id)]);
    expect(e.code).toBe('SB409');
    expect(await rows(admin, `select 1 from public.confirmations where order_id = $1`, [id])).toEqual([]);
  });
  it('one response per version; after a design change the customer answers again', async () => {
    const id = await newOrder();
    const token = await tokenOf(id);
    await rows(server, `select public.respond_to_design_version($1, 1, 'change_requested', 'shorter sleeves')`, [token]);
    expect((await errCode(server, `select public.respond_to_design_version($1, 1, 'confirmed')`, [token])).code).toBe('23505');
    const link = (await one<{ j: { response: { response: string; note: string } } }>(server, `select public.get_order_for_link($1) as j`, [token])).j;
    expect(link.response).toMatchObject({ response: 'change_requested', note: 'shorter sleeves' });
    await rows(owner, `select public.update_order($1, 'blouse', $2, 'sleeves shortened', $3::date, 1500)`, [id, mA, await daysFromToday(7)]);
    expect(await state(id)).toEqual({ status: 'created', design_version: 2 });
    await rows(server, `select public.respond_to_design_version($1, 2, 'confirmed')`, [token]);
    expect(await state(id)).toEqual({ status: 'confirmed', design_version: 2 });
  });
  it('a change request needs a note; a bad token is refused', async () => {
    const id = await newOrder();
    expect((await errCode(server, `select public.respond_to_design_version($1, 1, 'change_requested', '  ')`, [await tokenOf(id)])).code).toBe('23514');
    expect((await errCode(server, `select public.respond_to_design_version($1, 1, 'confirmed')`, ['b'.repeat(64)])).code).toBe('P0002');
  });
});

describe('rate_limit_hit', () => {
  it('allows the limit, then refuses; keys are independent; a new window resets', async () => {
    const hit = async (key: string) => (await one<{ ok: boolean }>(server, `select public.rate_limit_hit($1, 3, 600) as ok`, [key])).ok;
    expect([await hit('k1'), await hit('k1'), await hit('k1'), await hit('k1')]).toEqual([true, true, true, false]);
    expect(await hit('k2')).toBe(true);
    await db.query(`update app.rate_limits set window_start = window_start - interval '1 hour' where key = 'k1'`);
    expect(await hit('k1')).toBe(true);
  });
  it('rejects bad arguments', async () => {
    expect((await errCode(server, `select public.rate_limit_hit('', 3, 600)`)).code).toBe('22023');
    expect((await errCode(server, `select public.rate_limit_hit('k', 0, 600)`)).code).toBe('22023');
    expect((await errCode(server, `select public.rate_limit_hit('k', 3, 0)`)).code).toBe('22023');
  });
});
