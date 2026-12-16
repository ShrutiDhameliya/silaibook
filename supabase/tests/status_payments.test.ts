// Phase 4 database tests (migration 0010): order numbers, trial dates, status
// changes and timeline, payments (record, void, overpay), customer link v2,
// and the UPI link builder compared with src/lib/upi.ts.
// 0001-0009 are applied first and orders are created, THEN 0010 runs, so the
// backfill of order numbers is tested on existing data.
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { beforeAll, describe, expect, it } from 'vitest';
import { STATUSES, type Status } from '../../src/lib/orders/status';
import { canTransition } from '../../src/lib/orders/transitions';
import { upiLink, upiPayeeName, urlEncode } from '../../src/lib/upi';

const here = __dirname;
const migrationsDir = join(here, '..', 'migrations');

const U = {
  ownerA: '00000000-0000-4000-8000-0000000000a1',
  staffA: '00000000-0000-4000-8000-0000000000a2',
  ownerB: '00000000-0000-4000-8000-0000000000b1',
};
type Who = { role: 'postgres' | 'anon' | 'authenticated' | 'service_role'; uid?: string };
const owner: Who = { role: 'authenticated', uid: U.ownerA };
const staff: Who = { role: 'authenticated', uid: U.staffA };
const ownerOfB: Who = { role: 'authenticated', uid: U.ownerB };
const anon: Who = { role: 'anon' };
const server: Who = { role: 'service_role' };
const admin: Who = { role: 'postgres' };

let db: PGlite;
let A: string;
let B: string;
let cA: string;
let cB: string;
const preexisting: { A: string[]; B: string[] } = { A: [], B: [] };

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
async function upload(path: string) {
  await rows(owner, `insert into storage.objects (bucket_id, name, metadata) values ('order-media', $1, '{"size": 1000, "mimetype": "image/jpeg"}'::jsonb)`, [path]);
  return path;
}
// Creates an order through create_order (owner), total in rupees as text.
async function newOrder(opts: { boutique?: string; who?: Who; customer?: string; total?: string; advance?: string } = {}) {
  const b = opts.boutique ?? A;
  const who = opts.who ?? owner;
  const id = uuid();
  const path = `${b}/${id}/${uuid()}.jpg`;
  await rows(who, `insert into storage.objects (bucket_id, name, metadata) values ('order-media', $1, '{"size": 1000, "mimetype": "image/jpeg"}'::jsonb)`, [path]);
  const advance = opts.advance ?? '0';
  await rows(
    who,
    `select public.create_order($1, $2, 'blouse', null, 'notes', app.today_ist() + 7, $3::numeric, $4::numeric, $5, $6::jsonb)`,
    [id, opts.customer ?? cA, opts.total ?? '1500', advance, advance === '0' ? null : 'cash', JSON.stringify([{ type: 'design', path }])],
  );
  return id;
}
const tokenOf = async (id: string) => (await one<{ token: string }>(admin, `select token from public.order_tokens where order_id = $1`, [id])).token;
const statusOf = async (id: string) => (await one<{ status: string; design_version: number }>(admin, `select status, design_version from public.orders where id = $1`, [id]));
async function toReady(id: string) {
  await rows(server, `select public.respond_to_design_version($1, 1, 'confirmed')`, [await tokenOf(id)]);
  for (const s of ['cutting', 'stitching', 'trial', 'ready']) await rows(owner, `select public.update_order_status($1, $2)`, [id, s]);
}
const v2 = async (token: string) => (await one<{ j: Record<string, unknown> | null }>(server, `select public.get_order_for_link_v2($1) as j`, [token])).j;

beforeAll(async () => {
  db = new PGlite();
  await db.exec(readFileSync(join(here, 'setup.sql'), 'utf8'));
  const files = readdirSync(migrationsDir).filter((f) => f.endsWith('.sql')).sort();
  const before = files.filter((f) => f < '0010');
  const after = files.filter((f) => f >= '0010');
  for (const f of before) await db.exec(readFileSync(join(migrationsDir, f), 'utf8'));

  for (const [email, id] of Object.entries(U)) await db.query(`insert into auth.users (id, email) values ($1, $2)`, [id, `${email}@example.com`]);
  A = (await one<{ b: string }>(owner, `select public.create_boutique('Shop A', 'shop-a') as b`)).b;
  B = (await one<{ b: string }>(ownerOfB, `select public.create_boutique('રાની બુટિક', 'rani-boutique') as b`)).b;
  await db.query(`insert into public.members (boutique_id, user_id, role) values ($1, $2, 'staff')`, [A, U.staffA]);
  cA = (await one<{ id: string }>(owner, `select public.create_customer('Rani Patel', null, '+919876543210') as id`)).id;
  cB = (await one<{ id: string }>(ownerOfB, `select public.create_customer('Other') as id`)).id;

  // Orders that exist BEFORE 0010 (created a few ms apart).
  preexisting.A.push(await newOrder());
  preexisting.B.push(await newOrder({ boutique: B, who: ownerOfB, customer: cB }));
  preexisting.A.push(await newOrder());

  for (const f of after) await db.exec(readFileSync(join(migrationsDir, f), 'utf8'));
});

describe('grants and setup', () => {
  it('get_order_for_link_v2 is service_role only', async () => {
    const r = await one(
      admin,
      `select has_function_privilege('anon', 'public.get_order_for_link_v2(text)', 'execute') as anon,
              has_function_privilege('authenticated', 'public.get_order_for_link_v2(text)', 'execute') as auth,
              has_function_privilege('service_role', 'public.get_order_for_link_v2(text)', 'execute') as service`,
    );
    expect(r).toEqual({ anon: false, auth: false, service: true });
    for (const who of [anon, owner]) expect((await errCode(who, `select public.get_order_for_link_v2($1)`, ['a'.repeat(64)])).code).toBe('42501');
  });
  it('payment and timeline functions: authenticated yes, anon no; definer/invoker as designed', async () => {
    const r = await rows<{ fn: string; anon: boolean; auth: boolean; definer: boolean }>(
      admin,
      `select p.proname as fn, has_function_privilege('anon', p.oid, 'execute') as anon,
              has_function_privilege('authenticated', p.oid, 'execute') as auth, p.prosecdef as definer
       from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public' and p.proname in ('record_payment', 'void_payment', 'order_timeline') order by 1`,
    );
    expect(r).toEqual([
      { fn: 'order_timeline', anon: false, auth: true, definer: false },
      { fn: 'record_payment', anon: false, auth: true, definer: false },
      { fn: 'void_payment', anon: false, auth: true, definer: true },
    ]);
  });
  it('the order-number trigger is SECURITY DEFINER with a fixed search_path', async () => {
    const r = await one<{ definer: boolean; config: string[] }>(
      admin,
      `select p.prosecdef as definer, p.proconfig as config from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'app' and p.proname = 'orders_assign_number'`,
    );
    expect(r.definer).toBe(true);
    expect(r.config).toEqual(['search_path=""']);
  });
  it('clients cannot write order numbers or delete/update payments; trial_date is writable', async () => {
    const r = await one(
      admin,
      `select has_column_privilege('authenticated', 'public.orders', 'number', 'insert') as num_ins,
              has_column_privilege('authenticated', 'public.orders', 'number', 'update') as num_upd,
              has_column_privilege('authenticated', 'public.orders', 'trial_date', 'insert') as trial_ins,
              has_column_privilege('authenticated', 'public.orders', 'trial_date', 'update') as trial_upd,
              has_table_privilege('authenticated', 'public.payments', 'delete') as pay_del,
              has_table_privilege('authenticated', 'public.payments', 'update') as pay_upd,
              has_column_privilege('authenticated', 'public.payments', 'voided_at', 'update') as void_upd`,
    );
    expect(r).toEqual({ num_ins: false, num_upd: false, trial_ins: true, trial_upd: true, pay_del: false, pay_upd: false, void_upd: false });
  });
});

describe('upi_id check (fixed in 0010)', () => {
  it('a valid UPI ID can be saved; invalid ones are refused', async () => {
    expect(await rows(owner, `update public.boutiques set upi_id = 'shopa@okaxis' where id = $1 returning upi_id`, [A])).toEqual([{ upi_id: 'shopa@okaxis' }]);
    for (const bad of ['shopa', '@okaxis', 'a@b', 'shop a@okaxis', 'shop@ok-axis']) {
      expect((await errCode(owner, `update public.boutiques set upi_id = $2 where id = $1`, [A, bad])).code, bad).toBe('23514');
    }
    expect(await rows(owner, `update public.boutiques set upi_id = $2 where id = $1 returning upi_id`, [A, 'a'.repeat(255) + '@okaxis'])).toHaveLength(1);
    await rows(owner, `update public.boutiques set upi_id = null where id = $1`, [A]);
  });
});

describe('order numbers', () => {
  it('existing orders were backfilled per shop in creation order', async () => {
    const n = async (id: string) => (await one<{ number: number }>(admin, `select number from public.orders where id = $1`, [id])).number;
    expect([await n(preexisting.A[0]), await n(preexisting.A[1])]).toEqual([1, 2]);
    expect(await n(preexisting.B[0])).toBe(1);
    expect((await one(admin, `select order_seq from public.boutiques where id = $1`, [A])).order_seq).toBe(2);
  });
  it('new orders continue the sequence, per shop', async () => {
    const a = await newOrder();
    const b = await newOrder({ boutique: B, who: ownerOfB, customer: cB });
    expect((await one(admin, `select number from public.orders where id = $1`, [a])).number).toBe(3);
    expect((await one(admin, `select number from public.orders where id = $1`, [b])).number).toBe(2);
  });
  it('two orders inserted at the same time get different numbers', async () => {
    // PGlite runs one connection, so two real transactions cannot overlap here.
    // The closest test: two rows in ONE insert statement (the trigger fires for
    // each row inside the same statement and transaction). In real Postgres the
    // row lock on boutiques serialises concurrent transactions; the unique
    // constraint below is the backstop.
    const r = await rows<{ number: number }>(
      admin,
      `insert into public.orders (boutique_id, customer_id, garment_type, due_date)
       values ($1, $2, 'kurti', current_date + 3), ($1, $2, 'gown', current_date + 3)
       returning number`,
      [A, cA],
    );
    const nums = r.map((x) => x.number);
    expect(new Set(nums).size).toBe(2);
    expect(nums[1] - nums[0]).toBe(1);
  });
  it('(boutique_id, number) is unique', async () => {
    const [x, y] = preexisting.A;
    const n = (await one<{ number: number }>(admin, `select number from public.orders where id = $1`, [x])).number;
    expect((await errCode(admin, `update public.orders set number = $2 where id = $1`, [y, n])).code).toBe('23505');
  });
  it('the client cannot choose or change a number', async () => {
    expect((await errCode(owner, `update public.orders set number = 999 where id = $1`, [preexisting.A[0]])).code).toBe('42501');
    expect(
      (await errCode(owner, `insert into public.orders (boutique_id, customer_id, garment_type, due_date, number) values ($1, $2, 'x', current_date, 999)`, [A, cA])).code,
    ).toBe('42501');
  });
});

describe('trial date', () => {
  it('owner sets it without bumping the design version; staff cannot', async () => {
    const id = await newOrder();
    expect(await rows(owner, `update public.orders set trial_date = app.today_ist() + 3 where id = $1 returning design_version`, [id])).toEqual([{ design_version: 1 }]);
    expect(await rows(staff, `update public.orders set trial_date = app.today_ist() + 4 where id = $1 returning id`, [id])).toEqual([]);
  });
});

describe('status changes (update_order_status and the trigger)', () => {
  it('the app transition table matches app.valid_transition for every pair', async () => {
    const r = await rows<{ a: Status; b: Status; ok: boolean }>(
      admin,
      `select a, b, app.valid_transition(a, b) as ok from unnest($1::text[]) a, unnest($1::text[]) b`,
      [STATUSES as unknown as string[]],
    );
    expect(r).toHaveLength(49);
    for (const { a, b, ok } of r) expect(canTransition(a, b), `${a} -> ${b}`).toBe(ok);
  });
  it('"confirmed" cannot be set by a button; cutting needs a confirmed design', async () => {
    const id = await newOrder();
    expect((await errCode(owner, `select public.update_order_status($1, 'confirmed')`, [id])).code).toBe('23514');
    expect((await errCode(staff, `select public.update_order_status($1, 'cutting')`, [id])).message).toMatch(/Invalid status change|not confirmed/);
    await rows(server, `select public.respond_to_design_version($1, 1, 'confirmed')`, [await tokenOf(id)]);
    expect((await statusOf(id)).status).toBe('confirmed');
    // design changed after confirmation: back to created, cutting refused
    const path = await upload(`${A}/${id}/${uuid()}.jpg`);
    await rows(owner, `select public.add_order_media($1, 'design', $2)`, [id, path]);
    expect(await statusOf(id)).toEqual({ status: 'created', design_version: 2 });
    expect((await errCode(owner, `select public.update_order_status($1, 'cutting')`, [id])).code).toBe('23514');
  });
  it('staff move the order through the workflow; trial can go back to stitching; delivered is final', async () => {
    const id = await newOrder();
    await rows(server, `select public.respond_to_design_version($1, 1, 'confirmed')`, [await tokenOf(id)]);
    for (const s of ['cutting', 'stitching', 'trial', 'stitching', 'trial', 'ready', 'delivered']) {
      await rows(staff, `select public.update_order_status($1, $2)`, [id, s]);
      expect((await statusOf(id)).status).toBe(s);
    }
    for (const s of ['ready', 'stitching', 'created']) expect((await errCode(staff, `select public.update_order_status($1, $2)`, [id, s])).code).toBe('23514');
  });
  it('another shop cannot change the status; anon cannot call it', async () => {
    const id = await newOrder();
    expect((await errCode(ownerOfB, `select public.update_order_status($1, 'cutting')`, [id])).code).toBe('P0002');
    expect((await errCode(anon, `select public.update_order_status($1, 'cutting')`, [id])).code).toBe('42501');
  });
});

describe('order_timeline', () => {
  it('labels who changed each status; created after confirmed is always "design_changed"', async () => {
    const id = await newOrder();
    await rows(server, `select public.respond_to_design_version($1, 1, 'confirmed')`, [await tokenOf(id)]);
    // owner changes the design -> automatic created (made by the owner)
    await rows(owner, `select public.update_order($1, 'blouse', null, 'changed', app.today_ist() + 7, 1500)`, [id]);
    await rows(server, `select public.respond_to_design_version($1, 2, 'confirmed')`, [await tokenOf(id)]);
    await rows(staff, `select public.update_order_status($1, 'cutting')`, [id]);
    // a design change after a NEW confirmation, made through the media trigger
    await rows(owner, `select public.update_order_status($1, 'stitching')`, [id]);
    const t = await rows<{ status: string; actor: string }>(staff, `select status, actor from public.order_timeline($1)`, [id]);
    expect(t.map((x) => `${x.status}:${x.actor}`)).toEqual([
      'created:owner',
      'confirmed:customer',
      'created:design_changed',
      'confirmed:customer',
      'cutting:staff',
      'stitching:owner',
    ]);
  });
  it('a design change made through media is labelled the same', async () => {
    const id = await newOrder();
    await rows(server, `select public.respond_to_design_version($1, 1, 'confirmed')`, [await tokenOf(id)]);
    await rows(owner, `select public.add_order_media($1, 'cloth', $2)`, [id, await upload(`${A}/${id}/${uuid()}.jpg`)]);
    const t = await rows<{ status: string; actor: string }>(owner, `select status, actor from public.order_timeline($1)`, [id]);
    expect(t.map((x) => x.actor)).toEqual(['owner', 'customer', 'design_changed']);
  });
  it('another shop sees nothing', async () => {
    const id = await newOrder();
    expect(await rows(ownerOfB, `select * from public.order_timeline($1)`, [id])).toEqual([]);
  });
});

describe('payments: record, overpay, void', () => {
  const pay = (who: Who, id: string, amount: string, allow = false, at: string | null = null) =>
    rows(who, `select public.record_payment($1, $2::numeric, 'upi', $3::timestamptz, $4) as id`, [id, amount, at, allow]);
  const paid = async (id: string) =>
    (await one<{ s: string }>(admin, `select coalesce(sum(amount), 0)::text as s from public.payments where order_id = $1 and voided_at is null`, [id])).s;

  it('owner records part and balance payments up to the total', async () => {
    const id = await newOrder({ total: '1500', advance: '500' });
    await pay(owner, id, '400.50');
    await pay(owner, id, '599.50');
    expect(await paid(id)).toBe('1500.00');
    expect((await one(admin, `select kind from public.payments where order_id = $1 and amount = 400.50`, [id])).kind).toBe('payment');
  });
  it('more than the balance needs an explicit allow (SB422)', async () => {
    const id = await newOrder({ total: '1000' });
    await pay(owner, id, '1000');
    expect((await errCode(owner, `select public.record_payment($1, 1, 'cash')`, [id])).code).toBe('SB422');
    await pay(owner, id, '1', true);
    expect(await paid(id)).toBe('1001.00');
  });
  it.each([
    ['0', '22023'],
    ['-5', '22023'],
    ['10.555', '22023'],
    ['10000000', '22023'],
  ])('refuses amount %s (%s)', async (amount, code) => {
    const id = await newOrder();
    expect((await errCode(owner, `select public.record_payment($1, $2::numeric, 'cash')`, [id, amount])).code).toBe(code);
  });
  it('refuses a future time; keeps a past time', async () => {
    const id = await newOrder();
    expect((await errCode(owner, `select public.record_payment($1, 10, 'cash', now() + interval '1 hour')`, [id])).code).toBe('23514');
    await rows(owner, `select public.record_payment($1, 10, 'cash', '2026-01-02T10:00:00+05:30')`, [id]);
    expect((await one(admin, `select received_at::text as t from public.payments where order_id = $1`, [id])).t).toMatch(/^2026-01-02 04:30:00/);
  });
  it('staff and the other shop cannot record payments', async () => {
    const id = await newOrder();
    expect((await errCode(staff, `select public.record_payment($1, 10, 'cash')`, [id])).code).toBe('42501');
    expect((await errCode(ownerOfB, `select public.record_payment($1, 10, 'cash')`, [id])).code).toBe('P0002');
  });
  it('void: owner only, once, recorded with who and when; delete and direct update are impossible', async () => {
    const id = await newOrder({ total: '1000' });
    const pid = (await one<{ id: string }>(owner, `select public.record_payment($1, 600, 'cash') as id`, [id])).id;
    expect((await errCode(staff, `select public.void_payment($1)`, [pid])).code).toBe('42501');
    expect((await errCode(ownerOfB, `select public.void_payment($1)`, [pid])).code).toBe('P0002');
    expect((await errCode(owner, `delete from public.payments where id = $1`, [pid])).code).toBe('42501');
    expect((await errCode(owner, `update public.payments set amount = 1 where id = $1`, [pid])).code).toBe('42501');
    await rows(owner, `select public.void_payment($1)`, [pid]);
    const v = await one<{ by: string; at: boolean }>(admin, `select voided_by as by, voided_at is not null as at from public.payments where id = $1`, [pid]);
    expect(v).toEqual({ by: U.ownerA, at: true });
    expect((await errCode(owner, `select public.void_payment($1)`, [pid])).code).toBe('23514');
  });
  it('voided payments count nowhere: record_payment and update_order', async () => {
    const id = await newOrder({ total: '1000' });
    const pid = (await one<{ id: string }>(owner, `select public.record_payment($1, 1000, 'cash') as id`, [id])).id;
    expect((await errCode(owner, `select public.update_order($1, 'blouse', null, 'x', app.today_ist() + 7, 500)`, [id])).code).toBe('23514');
    await rows(owner, `select public.void_payment($1)`, [pid]);
    expect(await paid(id)).toBe('0');
    await pay(owner, id, '1000'); // not an overpay any more
    await rows(owner, `select public.void_payment((select id from public.payments where order_id = $1 and voided_at is null))`, [id]);
    await rows(owner, `select public.update_order($1, 'blouse', null, 'x', app.today_ist() + 7, 500)`, [id]); // total below the voided sums is fine
  });
});

describe('get_order_for_link_v2', () => {
  it('before ready: exactly the v1 result, no payment key', async () => {
    const id = await newOrder({ total: '1500', advance: '500' });
    const token = await tokenOf(id);
    const v1 = (await one<{ j: unknown }>(server, `select public.get_order_for_link($1) as j`, [token])).j;
    expect(await v2(token)).toEqual(v1);
  });
  it('when ready: only balance and the UPI link are added; voided payments do not count', async () => {
    await rows(owner, `update public.boutiques set upi_id = 'shopa@okaxis' where id = $1`, [A]);
    const id = await newOrder({ total: '1500', advance: '500' });
    const pid = (await one<{ id: string }>(owner, `select public.record_payment($1, 200, 'upi') as id`, [id])).id;
    await rows(owner, `select public.void_payment($1)`, [pid]);
    await toReady(id);
    const j = (await v2(await tokenOf(id)))!;
    const num = (await one<{ number: number }>(admin, `select number from public.orders where id = $1`, [id])).number;
    expect(j.payment).toEqual({
      balance: '1000.00',
      upi_link: upiLink({ upiId: 'shopa@okaxis', shopName: 'Shop A', slug: 'shop-a', amountPaise: 100000, orderNumber: num }),
    });
    expect(j.payment).toEqual({ balance: '1000.00', upi_link: `upi://pay?pa=shopa@okaxis&pn=Shop%20A&am=1000.00&tn=Order%20%23${num}&cu=INR` });
    const { media: _m, payment: _p, ...rest } = j;
    void _m;
    void _p;
    const text = JSON.stringify(rest) + JSON.stringify(j.payment);
    for (const s of ['1500', '500', 'Rani Patel', '9876543210', id, A, cA, '"total"', '"payments"', 'phone']) expect(text, s).not.toContain(s);
  });
  it('Gujarati shop name: pn falls back to the slug, same as the TypeScript builder', async () => {
    await rows(ownerOfB, `update public.boutiques set upi_id = 'rani.b-1@ybl' where id = $1`, [B]);
    const id = await newOrder({ boutique: B, who: ownerOfB, customer: cB, total: '999.50' });
    await rows(server, `select public.respond_to_design_version($1, 1, 'confirmed')`, [await tokenOf(id)]);
    for (const s of ['cutting', 'stitching', 'trial', 'ready']) await rows(ownerOfB, `select public.update_order_status($1, $2)`, [id, s]);
    const j = (await v2(await tokenOf(id)))!;
    const num = (await one<{ number: number }>(admin, `select number from public.orders where id = $1`, [id])).number;
    const expected = upiLink({ upiId: 'rani.b-1@ybl', shopName: 'રાની બુટિક', slug: 'rani-boutique', amountPaise: 99950, orderNumber: num });
    expect(expected).toContain('&pn=rani-boutique&');
    expect((j.payment as { upi_link: string }).upi_link).toBe(expected);
  });
  it('no UPI ID or nothing due: balance shown, no link', async () => {
    await rows(owner, `update public.boutiques set upi_id = null where id = $1`, [A]);
    const a = await newOrder({ total: '700' });
    await toReady(a);
    expect((await v2(await tokenOf(a)))!.payment).toEqual({ balance: '700.00', upi_link: null });
    await rows(owner, `update public.boutiques set upi_id = 'shopa@okaxis' where id = $1`, [A]);
    const b = await newOrder({ total: '700', advance: '700' });
    await toReady(b);
    expect((await v2(await tokenOf(b)))!.payment).toEqual({ balance: '0.00', upi_link: null });
  });
  it('after delivery the payment block disappears; expired links are null', async () => {
    const id = await newOrder({ total: '700' });
    await toReady(id);
    await rows(owner, `select public.update_order_status($1, 'delivered')`, [id]);
    expect('payment' in (await v2(await tokenOf(id)))!).toBe(false);
    await db.query(`update public.status_history set created_at = now() - interval '31 days' where order_id = $1 and status = 'delivered'`, [id]);
    expect(await v2(await tokenOf(id))).toBeNull();
  });
});

describe('UPI encoding: SQL and TypeScript agree', () => {
  it.each(["Shop A", "Rani's Boutique & Co.", "રાની બુટિક", "रानी", "50% off (today)!", "a~b_c-d.e", "Order #23", "emoji 🧵"])('%j', async (s) => {
    const r = await one<{ e: string }>(admin, `select app.url_encode($1) as e`, [s]);
    expect(r.e).toBe(urlEncode(s));
  });
  it.each([
    ["Rani's Boutique & Co.", 'rani', "Rani's Boutique & Co."],
    ['રાની બુટિક', 'rani-boutique', 'rani-boutique'],
    ['Shop/One', 'shop-one', 'shop-one'],
    ['x'.repeat(61), 'long', 'long'],
  ])('payee name for %j', async (name, slug, expected) => {
    expect((await one<{ n: string }>(admin, `select app.upi_payee_name($1, $2) as n`, [name, slug])).n).toBe(expected);
    expect(upiPayeeName(name, slug)).toBe(expected);
  });
});
