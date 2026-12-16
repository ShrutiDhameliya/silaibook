// Race tests on REAL Postgres 17 (embedded-postgres), several connections at once.
// PGlite has one connection and cannot run two transactions at the same time,
// so the lock in book_slot / reschedule_* can only be tested here.
//   npm run test:race
// Every migration 0001..0011 is applied first, on Postgres 17.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { BACKEND, migrationFiles, migrationsDir, openDb, setupSql, type Db, type OpenDb } from '../tests/backend';

const U = {
  ownerA: '00000000-0000-4000-8000-0000000000a1',
  staffA: '00000000-0000-4000-8000-0000000000a2',
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

let handle: OpenDb;
let db: Db;
let A: string;
const workers: { db: Db; close(): Promise<void> }[] = [];
const applied: string[] = [];
let phoneN = 0;
const nextPhone = () => `+9197${String(++phoneN).padStart(8, '0')}`;

type Job = { c: Db; role: 'service_role' | 'authenticated'; uid?: string; sql: string; params: unknown[] };
type Outcome = { ok: boolean; code: string | null };

// Opens a transaction on every job's connection first, then fires all the
// statements at the same moment, then commits (or rolls back) each one.
async function race(jobs: Job[]): Promise<Outcome[]> {
  for (const j of jobs) {
    await j.c.exec('begin');
    if (j.uid) await j.c.query(`select set_config('request.jwt.claim.sub', $1, true)`, [j.uid]);
    await j.c.exec(`set local role ${j.role}`);
  }
  return Promise.all(
    jobs.map(async (j) => {
      try {
        await j.c.query(j.sql, j.params);
        await j.c.exec('commit');
        return { ok: true, code: null };
      } catch (e) {
        await j.c.exec('rollback');
        return { ok: false, code: (e as { code?: string }).code ?? 'unknown' };
      }
    }),
  );
}
const BOOK = `select public.book_slot('race-shop', 'trial', $1::timestamptz, 'Racer', $2, true, 'en')`;
const bookJob = (c: Db, startsAt: string, fn = 'book_slot'): Job => ({
  c,
  role: 'service_role',
  sql: BOOK.replace('book_slot', fn),
  params: [startsAt, nextPhone()],
});
const summary = (o: Outcome[]) => ({ ok: o.filter((x) => x.ok).length, codes: o.filter((x) => !x.ok).map((x) => x.code) });

async function configure(capacity: number) {
  await db.query(`delete from public.appointments where boutique_id = $1`, [A]);
  const day = [{ open: '10:00', close: '10:30' }]; // exactly one 30-minute slot a day
  const timings = Object.fromEntries(['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'].map((d) => [d, day]));
  await db.query(`update public.boutiques set timings = $2::jsonb, holidays = '{}', slot_minutes = 30, slot_capacity = $3, booking_days = 60 where id = $1`, [A, JSON.stringify(timings), capacity]);
}
// The slot on day (today in India + offset), as a UTC instant, taken from free_slots itself.
async function slotOn(offset: number): Promise<string> {
  const r = await db.query<{ at: string }>(
    `select app.iso_utc(starts_at) as at from app.free_slots($1, app.today_ist() + $2::int, app.today_ist() + $2::int) limit 1`,
    [A, offset],
  );
  if (!r.rows[0]) throw new Error('no slot on day +' + offset);
  return r.rows[0].at;
}
const countAt = async (at: string) =>
  (await db.query<{ n: number }>(`select count(*)::int as n from public.appointments where boutique_id = $1 and starts_at = $2::timestamptz and status in ('pending', 'accepted')`, [A, at])).rows[0].n;
const orphanContacts = async () =>
  (await db.query<{ n: number }>(`select count(*)::int as n from public.appointment_contacts c where not exists (select 1 from public.appointments a where a.id = c.appointment_id)`)).rows[0].n;

beforeAll(async () => {
  if (BACKEND !== 'pg17') throw new Error('Run the race tests with `npm run test:race` (they need real Postgres 17).');
  handle = await openDb();
  db = handle.db;
  await db.exec(setupSql());
  for (const f of migrationFiles()) {
    await db.exec(readFileSync(join(migrationsDir, f), 'utf8'));
    applied.push(f);
  }
  for (const [email, id] of Object.entries(U)) await db.query(`insert into auth.users (id, email) values ($1, $2)`, [id, `${email}@example.com`]);
  await db.query(`select set_config('request.jwt.claim.sub', $1, false)`, [U.ownerA]);
  await db.exec('set role authenticated');
  A = (await db.query<{ b: string }>(`select public.create_boutique('Race Shop', 'race-shop') as b`)).rows[0].b;
  await db.exec('reset role');
  await db.query(`insert into public.members (boutique_id, user_id, role) values ($1, $2, 'staff')`, [A, U.staffA]);
  for (let i = 0; i < 8; i++) workers.push(await handle.connect!());
}, 240_000);
afterAll(async () => {
  for (const w of workers) await w.close();
  await handle?.close();
}, 60_000);

describe('Postgres 17 and the migrations', () => {
  it('runs real Postgres 17', async () => {
    const v = (await db.query<{ v: string }>(`select current_setting('server_version') as v`)).rows[0].v;
    expect(v).toMatch(/^17\./);
  });
  it('applied every migration, 0001 to 0011, in order', () => {
    expect(applied.length).toBe(11);
    expect(applied.map((f) => f.slice(0, 4))).toEqual(['0001', '0002', '0003', '0004', '0005', '0006', '0007', '0008', '0009', '0010', '0011']);
  });
  it('has the Phase 5 functions', async () => {
    const r = await db.query<{ n: number }>(
      `select count(*)::int as n from pg_proc p join pg_namespace s on s.oid = p.pronamespace
       where s.nspname = 'public' and p.proname in ('get_slots', 'get_slots_for_link', 'book_slot', 'get_booking_for_link', 'reschedule_booking', 'cancel_booking', 'attach_booking_photo', 'set_appointment_status', 'reschedule_appointment')`,
    );
    expect(r.rows[0].n).toBe(9);
  });
});

describe('two people book the last slot at the same moment', () => {
  it('the second booking waits for the lock, then is refused: exactly one succeeds', async () => {
    await configure(1);
    const slot = await slotOn(3);
    const [first, second] = workers;
    // Connection 1 books and keeps its transaction open.
    await first.db.exec('begin');
    await first.db.exec('set local role service_role');
    await first.db.query(BOOK, [slot, nextPhone()]);
    // Connection 2 tries the same slot meanwhile.
    await second.db.exec('begin');
    await second.db.exec('set local role service_role');
    let settled = false;
    const attempt = second.db.query(BOOK, [slot, nextPhone()]).then(
      () => ({ ok: true, code: null as string | null }),
      (e: { code?: string }) => ({ ok: false, code: e.code ?? 'unknown' }),
    ).finally(() => {
      settled = true;
    });
    // Proof of a real race: Postgres reports connection 2 as waiting on a lock.
    let waiting = 0;
    for (let i = 0; i < 100 && waiting === 0; i++) {
      await sleep(50);
      waiting = (await db.query<{ n: number }>(
        `select count(*)::int as n from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock' and query ilike '%book_slot%'`,
      )).rows[0].n;
    }
    expect(waiting, 'connection 2 should be waiting for connection 1').toBeGreaterThanOrEqual(1);
    expect(settled, 'connection 2 must not finish before connection 1 commits').toBe(false);
    await first.db.exec('commit');
    const result = await attempt;
    await second.db.exec('rollback');
    expect(result).toEqual({ ok: false, code: 'SB409' });
    expect(await countAt(slot)).toBe(1);
    expect(await orphanContacts()).toBe(0);
  });

  it('8 connections fire at once, 5 rounds: every round has exactly one winner and 7 refusals', async () => {
    await configure(1);
    for (let round = 0; round < 5; round++) {
      const slot = await slotOn(5 + round);
      const out = await race(workers.map((w) => bookJob(w.db, slot)));
      expect(summary(out), `round ${round}`).toEqual({ ok: 1, codes: Array(7).fill('SB409') });
      expect(await countAt(slot), `round ${round}`).toBe(1);
    }
    expect(await orphanContacts()).toBe(0);
  });

  it('capacity 2: 6 connections at once, exactly 2 succeed', async () => {
    await configure(2);
    for (let round = 0; round < 3; round++) {
      const slot = await slotOn(4 + round);
      const out = await race(workers.slice(0, 6).map((w) => bookJob(w.db, slot)));
      expect(summary(out), `round ${round}`).toEqual({ ok: 2, codes: Array(4).fill('SB409') });
      expect(await countAt(slot), `round ${round}`).toBe(2);
    }
  });

  it('different slots do not block each other: all succeed', async () => {
    await configure(1);
    const slots: string[] = [];
    for (const d of [10, 11, 12, 13]) slots.push(await slotOn(d));
    const out = await race(slots.map((s, i) => bookJob(workers[i].db, s)));
    expect(summary(out)).toEqual({ ok: 4, codes: [] });
  });
});

describe('moving and booking at the same moment', () => {
  it('owner reschedule, customer reschedule and a new booking all want one free slot: exactly one wins', async () => {
    await configure(1);
    for (let round = 0; round < 3; round++) {
      const from1 = await slotOn(20 + round * 3);
      const from2 = await slotOn(21 + round * 3);
      const target = await slotOn(22 + round * 3);
      const x = (await db.query<{ r: { appointment_id: string } }>(`select public.book_slot('race-shop', 'trial', $1::timestamptz, 'X', $2, true, 'en') as r`, [from1, nextPhone()])).rows[0].r;
      const y = (await db.query<{ r: { token: string } }>(`select public.book_slot('race-shop', 'trial', $1::timestamptz, 'Y', $2, true, 'en') as r`, [from2, nextPhone()])).rows[0].r;
      const out = await race([
        { c: workers[0].db, role: 'authenticated', uid: U.ownerA, sql: `select public.reschedule_appointment($1, $2::timestamptz)`, params: [x.appointment_id, target] },
        { c: workers[1].db, role: 'service_role', sql: `select public.reschedule_booking($1, $2::timestamptz)`, params: [y.token, target] },
        bookJob(workers[2].db, target),
      ]);
      expect(summary(out), `round ${round}`).toEqual({ ok: 1, codes: ['SB409', 'SB409'] });
      expect(await countAt(target), `round ${round}`).toBe(1);
    }
  });

  it('a cancel and a booking of the same slot at once: never more than one active booking', async () => {
    await configure(1);
    const slot = await slotOn(30);
    const held = (await db.query<{ r: { token: string } }>(`select public.book_slot('race-shop', 'trial', $1::timestamptz, 'Held', $2, true, 'en') as r`, [slot, nextPhone()])).rows[0].r;
    const out = await race([
      { c: workers[0].db, role: 'service_role', sql: `select public.cancel_booking($1)`, params: [held.token] },
      bookJob(workers[1].db, slot),
    ]);
    // The booking either sees the freed slot (2 successes) or is refused (1 success). Never 2 active bookings.
    expect(await countAt(slot)).toBeLessThanOrEqual(1);
    expect(out[0].ok).toBe(true);
  });
});

describe('control: without the lock the same test DOES overbook', () => {
  // A copy of book_slot with the row lock removed and a short pause between
  // the check and the insert. It proves the tests above can detect a missing
  // lock; it is created only in this test database.
  it('book_slot without FOR NO KEY UPDATE lets two connections take the last slot', async () => {
    const src = readFileSync(join(migrationsDir, '0011_appointments_phase5.sql'), 'utf8');
    const start = src.indexOf('create or replace function public.book_slot(');
    const end = src.slice(start).search(/\r?\n\$\$;/);
    expect(start).toBeGreaterThan(0);
    expect(end).toBeGreaterThan(0);
    let fn = src.slice(start, start + end) + '\n$$;';
    expect(fn).toContain('for no key update');
    fn = fn
      .replace('public.book_slot(', 'public.book_slot_nolock(')
      .replace('for no key update;', ';')
      .replace('insert into public.appointments (', 'perform pg_sleep(0.4);\n  insert into public.appointments (');
    expect(fn).not.toContain('for no key update');
    expect(fn).toContain('pg_sleep');
    await db.exec(fn);
    await db.exec(`grant execute on function public.book_slot_nolock(text, text, timestamptz, text, text, boolean, text) to service_role`);
    await configure(1);
    const slot = await slotOn(40);
    const out = await race([bookJob(workers[0].db, slot, 'book_slot_nolock'), bookJob(workers[1].db, slot, 'book_slot_nolock')]);
    expect(summary(out)).toEqual({ ok: 2, codes: [] });
    expect(await countAt(slot)).toBe(2); // overbooked: the lock is what prevents this
    await db.exec(`drop function public.book_slot_nolock(text, text, timestamptz, text, text, boolean, text)`);
  });
});
