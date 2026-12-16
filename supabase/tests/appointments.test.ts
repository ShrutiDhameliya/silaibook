// Phase 5 database tests (migration 0011): opening hours, free_slots (time
// zones, holidays, capacity, notice, booking window), book_slot and the
// reschedule functions accept ONLY times free_slots returns, the per-phone
// limit, owner and customer actions, the photo attachment checks, roles and
// grants, and what the customer's functions may return.
// The clock is fixed by replacing app.clock() in the test database:
//   NOW = 2030-03-04T05:00:00Z = Monday 10:30 in India.
// Runs on PGlite by default and on real Postgres 17 with `npm run test:pg17`.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { BACKEND, migrationsDir, openDb, prepare, type Db, type OpenDb } from './backend';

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

let handle: OpenDb;
let db: Db;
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
async function errOf(who: Who, sql: string, params: unknown[] = []) {
  try {
    await rows(who, sql, params);
  } catch (e) {
    const err = e as { code?: string; message?: string };
    return { code: err.code, message: err.message ?? '' };
  }
  throw new Error('expected an error: ' + sql);
}
const errCode = async (who: Who, sql: string, params: unknown[] = []) => (await errOf(who, sql, params)).code;

// ---- time -------------------------------------------------------------------
const NOW = '2030-03-04T05:00:00Z'; // Monday 10:30 IST
const SAT0 = '2030-03-02';
const MON = '2030-03-04';
const TUE = '2030-03-05';
const WED = '2030-03-06';
const THU = '2030-03-07';
const SUN = '2030-03-10';
// India has no daylight saving: a local time is always UTC+05:30.
const at = (date: string, time: string) => new Date(`${date}T${time}:00+05:30`).toISOString().replace('.000Z', 'Z');
async function setNow(iso: string) {
  await db.exec(`create or replace function app.clock() returns timestamptz language sql stable set search_path = '' as $$ select '${iso}'::timestamptz $$`);
}
const TUE_TIMES = ['10:00', '10:30', '11:00', '11:30', '12:00', '12:30', '15:00', '15:30', '16:00', '16:30', '17:00', '17:30'];

// ---- shop settings ----------------------------------------------------------
type Hours = Record<string, { open: string; close: string }[]>;
const DAY = [
  { open: '10:00', close: '13:00' },
  { open: '15:00', close: '18:00' },
];
const DEFAULT_TIMINGS: Hours = { mon: DAY, tue: DAY, wed: DAY, thu: DAY, fri: DAY, sat: DAY };
async function configure(over: { timings?: Hours; holidays?: string[]; slot_minutes?: number; slot_capacity?: number; booking_days?: number } = {}) {
  const s = { timings: DEFAULT_TIMINGS, holidays: [] as string[], slot_minutes: 30, slot_capacity: 1, booking_days: 30, ...over };
  await rows(admin, `delete from public.appointments where boutique_id = $1`, [A]);
  await rows(
    admin,
    `update public.boutiques set timings = $2::jsonb, holidays = $3::date[], slot_minutes = $4, slot_capacity = $5, booking_days = $6 where id = $1`,
    [A, JSON.stringify(s.timings), `{${s.holidays.join(',')}}`, s.slot_minutes, s.slot_capacity, s.booking_days],
  );
}
async function freeAt(from: string, to: string, exclude: string | null = null, boutique = A) {
  return (
    await rows<{ at: string; free: number }>(
      admin,
      `select app.iso_utc(starts_at) as at, free::int as free from app.free_slots($1, $2::date, $3::date, $4::uuid) order by starts_at`,
      [boutique, from, to, exclude],
    )
  );
}
const freeTimes = async (from: string, to: string) => (await freeAt(from, to)).map((r) => r.at);

// ---- bookings ---------------------------------------------------------------
type Booked = { token: string; appointment_id: string; boutique_id: string; at: string; date: string; time: string };
let phoneN = 0;
const nextPhone = () => `+9198${String(++phoneN).padStart(8, '0')}`;
async function book(startsAt: string, over: Partial<{ slug: string; service: string; name: string; phone: string; consent: boolean; locale: string }> = {}) {
  const a = { slug: 'shop-a', service: 'trial', name: 'Guest', phone: nextPhone(), consent: true, locale: 'gu', ...over };
  return (await one<{ r: Booked }>(server, `select public.book_slot($1, $2, $3::timestamptz, $4, $5, $6, $7) as r`, [a.slug, a.service, startsAt, a.name, a.phone, a.consent, a.locale])).r;
}
const bookErr = (startsAt: string, over: Parameters<typeof book>[1] = {}) => {
  const a = { slug: 'shop-a', service: 'trial', name: 'Guest', phone: nextPhone(), consent: true, locale: 'gu', ...over };
  return errCode(server, `select public.book_slot($1, $2, $3::timestamptz, $4, $5, $6, $7)`, [a.slug, a.service, startsAt, a.name, a.phone, a.consent, a.locale]);
};
// 'OK' when the booking was made, otherwise the SQLSTATE of the refusal.
async function tryBook(startsAt: string): Promise<string> {
  try {
    await book(startsAt);
    return 'OK';
  } catch (e) {
    const code = (e as { code?: string }).code;
    if (!code) throw e;
    return code;
  }
}
const statusOf = async (id: string) => (await one<{ status: string; at: string }>(admin, `select status, app.iso_utc(starts_at) as at from public.appointments where id = $1`, [id]));
const countAppts = async () => (await one<{ n: number }>(admin, `select count(*)::int as n from public.appointments where boutique_id = $1`, [A])).n;
const uuid = () => crypto.randomUUID();
const UUID_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/;

beforeAll(async () => {
  handle = await openDb();
  db = handle.db;
  await prepare(db);
  for (const [email, id] of Object.entries(U)) await db.query(`insert into auth.users (id, email) values ($1, $2)`, [id, `${email}@example.com`]);
  A = (await one<{ b: string }>(owner, `select public.create_boutique('Shop A', 'shop-a') as b`)).b;
  B = (await one<{ b: string }>(ownerOfB, `select public.create_boutique('Shop B', 'shop-b') as b`)).b;
  await db.query(`insert into public.members (boutique_id, user_id, role) values ($1, $2, 'staff')`, [A, U.staffA]);
  await setNow(NOW);
}, 180_000);
afterAll(async () => {
  await handle?.close();
}, 60_000);
beforeEach(async () => {
  await db.exec('reset time zone');
  await setNow(NOW);
  await configure();
});

describe('test setup', () => {
  it('runs on the expected backend, and the dates used here have the weekdays assumed', async () => {
    const v = (await one<{ v: string }>(admin, `select current_setting('server_version') as v`)).v;
    if (BACKEND === 'pg17') expect(v).toMatch(/^17\./);
    for (const [d, dow] of [[MON, 1], [TUE, 2], [WED, 3], [SUN, 0], [SAT0, 6]] as const) expect(new Date(`${d}T00:00:00Z`).getUTCDay()).toBe(dow);
  });
});

describe('opening hours format', () => {
  const t = async (j: unknown) => (await one<{ v: boolean }>(admin, `select app.valid_timings($1::jsonb) as v`, [JSON.stringify(j)])).v;
  it('accepts valid hours', async () => {
    for (const j of [{}, { mon: [] }, DEFAULT_TIMINGS, { sun: [{ open: '00:00', close: '23:59' }] }, { mon: [{ open: '10:00', close: '12:00' }, { open: '12:00', close: '14:00' }] }]) {
      expect(await t(j), JSON.stringify(j)).toBe(true);
    }
  });
  it('rejects bad hours', async () => {
    const bad: unknown[] = [
      [],
      'x',
      { monday: [] },
      { mon: {} },
      { mon: 'x' },
      { mon: [1] },
      { mon: [{ open: '9:00', close: '17:00' }] },
      { mon: [{ open: '09:00', close: '09:00' }] },
      { mon: [{ open: '17:00', close: '09:00' }] },
      { mon: [{ open: '09:00', close: '24:00' }] },
      { mon: [{ open: '09:00', close: '17:60' }] },
      { mon: [{ open: '09:00', close: '17:00', extra: 1 }] },
      { mon: [{ open: '09:00' }] },
      { mon: [{ open: 9, close: 17 }] },
      { mon: [{ open: '10:00', close: '13:00' }, { open: '12:00', close: '14:00' }] },
      { mon: Array.from({ length: 5 }, (_, i) => ({ open: `0${i}:00`, close: `0${i}:30` })) },
    ];
    for (const j of bad) expect(await t(j), JSON.stringify(j)).toBe(false);
    expect((await one<{ v: boolean }>(admin, `select app.valid_timings(null) as v`)).v).toBe(false);
  });
  it('the database refuses bad hours and too many holidays from the owner', async () => {
    expect(await errCode(owner, `update public.boutiques set timings = '{"mon":[{"open":"10:00","close":"09:00"}]}'::jsonb where id = $1`, [A])).toBe('23514');
    expect(await errCode(owner, `update public.boutiques set holidays = (select array_agg(d::date) from generate_series('2030-01-01'::date, '2031-03-01'::date, '1 day') d) where id = $1`, [A])).toBe('23514');
    expect(await rows(owner, `update public.boutiques set timings = $2::jsonb where id = $1 returning id`, [A, JSON.stringify(DEFAULT_TIMINGS)])).toHaveLength(1);
  });
});

describe('free_slots: the slot maths', () => {
  it('lists the slots of an open day: whole slots inside the opening ranges, none in the lunch gap', async () => {
    expect(await freeTimes(TUE, TUE)).toEqual(TUE_TIMES.map((x) => at(TUE, x)));
  });
  it('gives the same instants under any session time zone', async () => {
    const expected = TUE_TIMES.map((x) => at(TUE, x));
    expect(expected[0]).toBe('2030-03-05T04:30:00Z');
    for (const z of ['UTC', 'America/New_York', 'America/Los_Angeles', 'Pacific/Kiritimati', 'Pacific/Pago_Pago', 'Australia/Lord_Howe', 'Asia/Kolkata', 'Asia/Kathmandu']) {
      await db.exec(`set time zone '${z}'`);
      expect(await freeTimes(TUE, TUE), z).toEqual(expected);
      const p = (await one<{ j: { slots: { at: string; date: string; time: string }[] } }>(server, `select public.get_slots('shop-a', $1::date, $1::date) as j`, [TUE])).j;
      expect(p.slots.map((s) => s.at), z).toEqual(expected);
      expect(p.slots[0], z).toEqual({ at: '2030-03-05T04:30:00Z', date: TUE, time: '10:00' });
    }
  });
  it('a slot after midnight in India belongs to the Indian date, not the UTC date', async () => {
    await configure({ timings: { tue: [{ open: '00:00', close: '02:00' }] } });
    for (const z of ['UTC', 'America/New_York']) {
      await db.exec(`set time zone '${z}'`);
      const tue = (await one<{ j: { slots: { at: string; date: string; time: string }[] } }>(server, `select public.get_slots('shop-a', $1::date, $1::date) as j`, [TUE])).j.slots;
      expect(tue.map((s) => [s.at, s.date, s.time]), z).toEqual([
        ['2030-03-04T18:30:00Z', TUE, '00:00'],
        ['2030-03-04T19:00:00Z', TUE, '00:30'],
        ['2030-03-04T19:30:00Z', TUE, '01:00'],
        ['2030-03-04T20:00:00Z', TUE, '01:30'],
      ]);
      const mon = (await one<{ j: { slots: unknown[] } }>(server, `select public.get_slots('shop-a', $1::date, $1::date) as j`, [MON])).j.slots;
      expect(mon, z).toEqual([]);
    }
  });
  it("'today' is the Indian date: at 00:30 Tuesday in India it is still Monday in UTC and New York", async () => {
    await setNow('2030-03-04T19:00:00Z');
    for (const z of ['UTC', 'America/New_York', 'Asia/Kolkata']) {
      await db.exec(`set time zone '${z}'`);
      const p = (await one<{ j: { today: string; last_day: string; slots: { date: string }[] } }>(server, `select public.get_slots('shop-a', $1::date, $2::date) as j`, [MON, TUE])).j;
      expect(p.today, z).toBe(TUE);
      expect(p.last_day, z).toBe('2030-04-04');
      expect(p.slots.every((s) => s.date === TUE), z).toBe(true);
      expect(p.slots[0].date).toBe(TUE);
    }
    await setNow('2030-03-04T18:29:00Z'); // Monday 23:59 in India
    expect((await one<{ j: { today: string } }>(server, `select public.get_slots('shop-a', $1::date, $1::date) as j`, [MON])).j.today).toBe(MON);
  });
  it('hides past slots and slots inside the 60 minute notice; the boundary is included', async () => {
    // now = Monday 10:30. 11:00 is 30 min away, 11:30 is exactly 60 min away.
    expect(await freeTimes(MON, MON)).toEqual(['11:30', '12:00', '12:30', '15:00', '15:30', '16:00', '16:30', '17:00', '17:30'].map((x) => at(MON, x)));
    await setNow('2030-03-04T05:00:01Z');
    expect((await freeTimes(MON, MON))[0]).toBe(at(MON, '12:00')); // 11:30 is now 59 min 59 s away
  });
  it('a date range in the past gives nothing', async () => {
    expect(await freeTimes(SAT0, '2030-03-03')).toEqual([]);
  });
  it('skips holidays and closed days', async () => {
    await configure({ holidays: [WED] });
    expect(await freeTimes(WED, WED)).toEqual([]);
    expect((await freeTimes(TUE, THU)).length).toBe(TUE_TIMES.length * 2);
    expect(await freeTimes(SUN, SUN)).toEqual([]); // no "sun" entry
    await configure({ timings: { ...DEFAULT_TIMINGS, sun: [] } });
    expect(await freeTimes(SUN, SUN)).toEqual([]);
  });
  it('booking_days: today + booking_days is the last bookable day', async () => {
    await configure({ booking_days: 7 });
    expect((await freeTimes('2030-03-11', '2030-03-11')).length).toBe(TUE_TIMES.length); // Monday, +7
    expect(await freeTimes('2030-03-12', '2030-03-12')).toEqual([]);
  });
  it('split ranges and slot lengths that do not divide the range', async () => {
    await configure({ timings: { tue: [{ open: '10:00', close: '10:45' }] } });
    expect(await freeTimes(TUE, TUE)).toEqual([at(TUE, '10:00')]);
    await configure({ slot_minutes: 45, timings: { tue: [{ open: '10:00', close: '13:00' }] } });
    expect(await freeTimes(TUE, TUE)).toEqual(['10:00', '10:45', '11:30', '12:15'].map((x) => at(TUE, x)));
    await configure({ timings: {} });
    expect(await freeTimes(TUE, TUE)).toEqual([]);
  });
  it('capacity: pending and accepted bookings count; cancelled and rejected do not; shared by every service', async () => {
    await configure({ slot_capacity: 2 });
    const s = at(TUE, '10:00');
    const first = await book(s, { service: 'measurement' });
    expect((await freeAt(TUE, TUE)).find((x) => x.at === s)!.free).toBe(1);
    const second = await book(s, { service: 'pickup' });
    expect((await freeAt(TUE, TUE)).find((x) => x.at === s)).toBeUndefined();
    expect(await bookErr(s)).toBe('SB409');
    await rows(owner, `select public.set_appointment_status($1, 'rejected')`, [first.appointment_id]);
    expect((await freeAt(TUE, TUE)).find((x) => x.at === s)!.free).toBe(1);
    await rows(owner, `select public.set_appointment_status($1, 'accepted')`, [second.appointment_id]);
    expect((await freeAt(TUE, TUE)).find((x) => x.at === s)!.free).toBe(1); // accepted still counts
    await rows(server, `select public.cancel_booking($1)`, [second.token]);
    expect((await freeAt(TUE, TUE)).find((x) => x.at === s)!.free).toBe(2);
  });
  it('one booking uses one slot: the next slot stays free', async () => {
    await book(at(TUE, '10:00'));
    const times = await freeTimes(TUE, TUE);
    expect(times).not.toContain(at(TUE, '10:00'));
    expect(times).toContain(at(TUE, '10:30'));
  });
  it('a booking made with an older slot length blocks every new slot it overlaps', async () => {
    await configure({ slot_minutes: 60, timings: { tue: [{ open: '10:00', close: '14:00' }] } });
    await book(at(TUE, '10:00')); // 10:00-11:00
    await rows(admin, `update public.boutiques set slot_minutes = 30 where id = $1`, [A]);
    const times = await freeTimes(TUE, TUE);
    expect(times).not.toContain(at(TUE, '10:00'));
    expect(times).not.toContain(at(TUE, '10:30'));
    expect(times).toContain(at(TUE, '11:00'));
  });
  it('an unknown shop has no slots', async () => {
    expect(await freeAt(TUE, TUE, null, uuid())).toEqual([]);
    expect((await one<{ j: unknown }>(server, `select public.get_slots('nope-nope', $1::date, $1::date) as j`, [TUE])).j).toBeNull();
  });
  it('get_slots refuses a bad range', async () => {
    expect(await errCode(server, `select public.get_slots('shop-a', $1::date, $2::date)`, [TUE, MON])).toBe('22023');
    expect(await errCode(server, `select public.get_slots('shop-a', $1::date, $2::date)`, [MON, '2030-05-01'])).toBe('22023');
    expect(await errCode(server, `select public.get_slots('shop-a', null, $1::date)`, [MON])).toBe('22023');
  });
});

// Times that app.free_slots does not return. Used against book_slot,
// reschedule_booking and reschedule_appointment.
const BAD_TIMES: [string, string][] = [
  ['between slots', at(TUE, '10:15')],
  ['one second after a slot start', new Date(new Date(at(TUE, '10:00')).getTime() + 1000).toISOString()],
  ['before opening', at(TUE, '09:30')],
  ['at closing time (the last slot ends there)', at(TUE, '13:00')],
  ['in the lunch gap', at(TUE, '14:00')],
  ['after closing', at(TUE, '18:00')],
  ['late evening', at(TUE, '21:00')],
  ['closed weekday', at(SUN, '10:00')],
  ['holiday', at(WED, '10:00')],
  ['in the past, inside opening hours', at(MON, '10:00')],
  ['days in the past', at(SAT0, '10:00')],
  ['now', NOW],
  ['inside the 60 minute notice (30 min away)', at(MON, '11:00')],
  ['beyond booking_days (day 31)', at('2030-04-04', '10:00')],
  ['far in the future', at('2031-03-05', '10:00')],
];
const GOOD_TIMES: [string, string][] = [
  ['exactly 60 minutes away', at(MON, '11:30')],
  ['normal slot', at(TUE, '10:00')],
  ['last slot of a range', at(TUE, '12:30')],
  ['first slot after lunch', at(TUE, '15:00')],
  ['last bookable day (today + 30)', at('2030-04-03', '10:00')],
];

describe('book_slot accepts only times that free_slots returns', () => {
  beforeEach(async () => {
    await configure({ holidays: [WED] });
  });
  it.each(BAD_TIMES)('refuses: %s', async (_label, t) => {
    expect(await bookErr(t)).toBe('SB409');
    expect(await countAppts()).toBe(0);
  });
  it.each(GOOD_TIMES)('accepts: %s', async (_label, t) => {
    const b = await book(t);
    expect(b.at).toBe(t);
    expect(await countAppts()).toBe(1);
  });
  it('accepts the same instant written with another UTC offset', async () => {
    const b = await one<{ r: Booked }>(server, `select public.book_slot('shop-a', 'trial', '2030-03-05 10:00:00+05:30'::timestamptz, 'Guest', $1, true, 'en') as r`, [nextPhone()]);
    expect(b.r.date).toBe(TUE);
    expect(b.r.time).toBe('10:00');
  });
  it('exhaustive: over every 15 minutes of three days, it accepts exactly the times free_slots returns', async () => {
    await configure({ holidays: [], slot_capacity: 100 });
    const expected = new Set(await freeTimes(MON, WED));
    expect(expected.size).toBeGreaterThan(20);
    const accepted = new Set<string>();
    const start = new Date(at(MON, '00:00')).getTime();
    for (let i = 0; i < 3 * 96; i++) {
      const t = new Date(start + i * 15 * 60_000).toISOString().replace('.000Z', 'Z');
      const code = await tryBook(t);
      if (code === 'OK') accepted.add(t);
      else expect(code, t).toBe('SB409');
    }
    expect([...accepted].sort()).toEqual([...expected].sort());
    expect(await countAppts()).toBe(expected.size);
  });
  it('the same results under another session time zone', async () => {
    await db.exec(`set time zone 'Pacific/Kiritimati'`);
    for (const [, t] of BAD_TIMES) expect(await bookErr(t), t).toBe('SB409');
    const b = await book(at(TUE, '10:00'));
    expect([b.at, b.date, b.time]).toEqual(['2030-03-05T04:30:00Z', TUE, '10:00']);
    const row = await one<{ s: string; e: string }>(admin, `select app.iso_utc(starts_at) as s, app.iso_utc(ends_at) as e from public.appointments where id = $1`, [b.appointment_id]);
    expect(row).toEqual({ s: '2030-03-05T04:30:00Z', e: '2030-03-05T05:00:00Z' });
  });
  it('a second booking for the same slot is refused, and nothing is stored for it', async () => {
    await book(at(TUE, '10:00'));
    expect(await bookErr(at(TUE, '10:00'))).toBe('SB409');
    expect(await countAppts()).toBe(1);
    expect((await one<{ n: number }>(admin, `select count(*)::int as n from public.appointment_contacts where boutique_id = $1`, [A])).n).toBe(1);
  });
});

describe('book_slot input rules', () => {
  const T = at(TUE, '10:00');
  it('refuses bad input with 22023 and stores nothing', async () => {
    expect(await bookErr(T, { service: 'haircut' })).toBe('22023');
    expect(await bookErr(T, { name: '   ' })).toBe('22023');
    expect(await bookErr(T, { name: 'x'.repeat(121) })).toBe('22023');
    expect(await bookErr(T, { phone: '12345' })).toBe('22023');
    expect(await bookErr(T, { phone: '98765 43210' })).toBe('22023');
    expect(await bookErr(T, { phone: '+91abcdefghij' })).toBe('22023');
    expect(await bookErr(T, { consent: false })).toBe('22023');
    expect(await bookErr(T, { locale: 'fr' })).toBe('22023');
    expect(await errCode(server, `select public.book_slot('shop-a', 'trial', null, 'G', '+919800000000', true, 'en')`)).toBe('22023');
    expect(await countAppts()).toBe(0);
  });
  it('an unknown shop is P0002', async () => {
    expect(await bookErr(T, { slug: 'nope-nope' })).toBe('P0002');
  });
  it('trims the name, stores the language, starts as pending, and sets end = start + slot length', async () => {
    const b = await book(T, { name: '  Rani Patel  ', locale: 'hi', service: 'consultation' });
    const a = await one<{ name: string; status: string; service: string; e: string; consent: boolean }>(
      admin,
      `select name, status, service, app.iso_utc(ends_at) as e, consent_at is not null as consent from public.appointments where id = $1`,
      [b.appointment_id],
    );
    expect(a).toEqual({ name: 'Rani Patel', status: 'pending', service: 'consultation', e: at(TUE, '10:30'), consent: true });
    const c = await one<{ phone: string; locale: string; token: string }>(admin, `select phone, locale, token from public.appointment_contacts where appointment_id = $1`, [b.appointment_id]);
    expect(c.locale).toBe('hi');
    expect(c.token).toBe(b.token);
    expect(c.token).toMatch(/^[0-9a-f]{64}$/);
  });
  it('all four services work', async () => {
    let i = 0;
    for (const s of ['measurement', 'trial', 'pickup', 'consultation']) await book(at(TUE, TUE_TIMES[i++]), { service: s });
    expect(await countAppts()).toBe(4);
  });
  it('limits one phone to 3 active future bookings per shop', async () => {
    const p = '+919811111111';
    await book(at(TUE, '10:00'), { phone: p });
    await book(at(TUE, '10:30'), { phone: p });
    const third = await book(at(TUE, '11:00'), { phone: p });
    expect(await bookErr(at(TUE, '11:30'), { phone: p })).toBe('SB429');
    await book(at(TUE, '11:30')); // another phone is not affected
    await rows(server, `select public.cancel_booking($1)`, [third.token]);
    await book(at(TUE, '12:00'), { phone: p }); // a cancelled booking frees a place
  });
});

describe('customer manage link', () => {
  const T = at(TUE, '10:00');
  it('shows only the allowed fields', async () => {
    const b = await book(T, { name: 'Rani Patel', phone: '+919876543210' });
    await book(at(TUE, '10:30'), { name: 'Other Person', phone: '+919800099999' });
    const j = (await one<{ j: Record<string, unknown> }>(server, `select public.get_booking_for_link($1) as j`, [b.token])).j;
    expect(Object.keys(j).sort()).toEqual(['at', 'can_change', 'date', 'has_photo', 'minutes', 'name', 'service', 'shop_name', 'status', 'time']);
    expect(j).toMatchObject({ shop_name: 'Shop A', service: 'trial', name: 'Rani Patel', status: 'pending', at: T, date: TUE, time: '10:00', minutes: 30, has_photo: false, can_change: true });
    const text = JSON.stringify(j);
    for (const s of [b.appointment_id, b.boutique_id, b.token, '9876543210', '9800099999', 'Other Person', 'photo_path']) expect(text, s).not.toContain(s);
    expect(text).not.toMatch(UUID_RE);
  });
  it('wrong, malformed and expired links all give null, and the same error for changes', async () => {
    const b = await book(T);
    await setNow('2030-04-20T05:00:00Z'); // more than 30 days after the start
    const bad = ['', 'abc', 'x'.repeat(5000), 'A'.repeat(64), '0'.repeat(64), '../' + '1'.repeat(61), b.token];
    for (const t of bad) {
      expect((await one<{ j: unknown }>(server, `select public.get_booking_for_link($1) as j`, [t])).j, t.slice(0, 8)).toBeNull();
      expect((await one<{ j: unknown }>(server, `select public.get_slots_for_link($1, $2::date, $3::date) as j`, [t, '2030-04-20', '2030-04-21'])).j).toBeNull();
      // One after the other: they share one connection and each switches role.
      const errs = [
        await errOf(server, `select public.cancel_booking($1)`, [t]),
        await errOf(server, `select public.reschedule_booking($1, $2::timestamptz)`, [t, at('2030-04-22', '10:00')]),
        await errOf(server, `select public.attach_booking_photo($1, 'x')`, [t]),
      ];
      for (const e of errs) expect(e, t.slice(0, 8)).toEqual({ code: 'P0002', message: 'Invalid link' });
    }
  });
  it('the manage page can be read until 30 days after the start', async () => {
    const b = await book(T);
    await setNow('2030-04-03T04:30:00Z');
    expect((await one<{ j: { can_change: boolean } | null }>(server, `select public.get_booking_for_link($1) as j`, [b.token])).j).toMatchObject({ can_change: false });
    await setNow('2030-04-05T04:31:00Z');
    expect((await one<{ j: unknown }>(server, `select public.get_booking_for_link($1) as j`, [b.token])).j).toBeNull();
  });
  it('the reschedule picker lists slots without other bookings, and the booking does not block itself', async () => {
    const b = await book(T);
    await book(at(TUE, '10:30'), { name: 'Other Person' });
    const j = (await one<{ j: { slots: { at: string }[] } }>(server, `select public.get_slots_for_link($1, $2::date, $2::date) as j`, [b.token, TUE])).j;
    const ats = j.slots.map((s) => s.at);
    expect(ats).toContain(T); // its own slot
    expect(ats).not.toContain(at(TUE, '10:30')); // someone else's
    const text = JSON.stringify(j);
    expect(text).not.toContain('Other Person');
    expect(text).not.toMatch(UUID_RE);
    expect(Object.keys(j).sort()).toEqual(['accepting', 'booking_days', 'last_day', 'shop_name', 'slot_minutes', 'slots', 'today']);
    expect(Object.keys(j.slots[0]).sort()).toEqual(['at', 'date', 'time']);
  });
  it('get_slots (public) has no ids, names or phone numbers', async () => {
    await book(T, { name: 'Other Person', phone: '+919800099999' });
    const j = (await one<{ j: unknown }>(server, `select public.get_slots('shop-a', $1::date, $2::date) as j`, [TUE, WED])).j;
    const text = JSON.stringify(j);
    expect(text).not.toMatch(UUID_RE);
    for (const s of ['Other Person', '9800099999', A]) expect(text).not.toContain(s);
  });
  it('cancel: works before the start, not after, and not twice', async () => {
    const b = await book(T);
    expect((await one<{ j: { status: string } }>(server, `select public.cancel_booking($1) as j`, [b.token])).j).toEqual({ status: 'cancelled' });
    expect((await statusOf(b.appointment_id)).status).toBe('cancelled');
    expect(await errCode(server, `select public.cancel_booking($1)`, [b.token])).toBe('SB410');
    const c = await book(at(TUE, '10:30'));
    await setNow('2030-03-05T05:30:00Z'); // after the start (10:30 IST = 05:00Z)
    expect(await errCode(server, `select public.cancel_booking($1)`, [c.token])).toBe('SB410');
    expect((await statusOf(c.appointment_id)).status).toBe('pending');
  });
  it('an accepted booking can be cancelled by the customer', async () => {
    const b = await book(T);
    await rows(owner, `select public.set_appointment_status($1, 'accepted')`, [b.appointment_id]);
    await rows(server, `select public.cancel_booking($1)`, [b.token]);
    expect((await statusOf(b.appointment_id)).status).toBe('cancelled');
    expect((await freeTimes(TUE, TUE))).toContain(T);
  });
  it('reschedule: moves the booking, sets it back to pending, same slot rules', async () => {
    const b = await book(T);
    await rows(owner, `select public.set_appointment_status($1, 'accepted')`, [b.appointment_id]);
    const r = (await one<{ j: { status: string; at: string; date: string; time: string } }>(server, `select public.reschedule_booking($1, $2::timestamptz) as j`, [b.token, at(WED, '15:00')])).j;
    expect(r).toEqual({ status: 'pending', at: at(WED, '15:00'), date: WED, time: '15:00' });
    expect(await statusOf(b.appointment_id)).toEqual({ status: 'pending', at: at(WED, '15:00') });
    expect(await freeTimes(TUE, TUE)).toContain(T); // the old slot is free again
    // duration kept in line with the slot length
    expect((await one<{ e: string }>(admin, `select app.iso_utc(ends_at) as e from public.appointments where id = $1`, [b.appointment_id])).e).toBe(at(WED, '15:30'));
  });
  it('reschedule: refuses the same time, a taken slot, and finished bookings', async () => {
    const b = await book(T);
    await book(at(TUE, '11:00'));
    expect(await errCode(server, `select public.reschedule_booking($1, $2::timestamptz)`, [b.token, T])).toBe('22023');
    expect(await errCode(server, `select public.reschedule_booking($1, $2::timestamptz)`, [b.token, at(TUE, '11:00')])).toBe('SB409');
    expect(await errCode(server, `select public.reschedule_booking($1, null)`, [b.token])).toBe('22023');
    await rows(server, `select public.cancel_booking($1)`, [b.token]);
    expect(await errCode(server, `select public.reschedule_booking($1, $2::timestamptz)`, [b.token, at(TUE, '12:00')])).toBe('SB410');
    const r = await book(at(TUE, '12:30'));
    await rows(owner, `select public.set_appointment_status($1, 'rejected')`, [r.appointment_id]);
    expect(await errCode(server, `select public.reschedule_booking($1, $2::timestamptz)`, [r.token, at(TUE, '15:00')])).toBe('SB410');
  });
  it('the reschedule picker offers the booking its own slot, even after the slot length changed', async () => {
    const b = await book(T);
    await rows(admin, `update public.boutiques set slot_minutes = 60 where id = $1`, [A]);
    // the new 10:00-11:00 slot overlaps only this booking: hidden from the public, offered to its owner
    expect(await freeTimes(TUE, TUE)).not.toContain(at(TUE, '10:00'));
    const j = (await one<{ j: { slots: { at: string }[] } }>(server, `select public.get_slots_for_link($1, $2::date, $2::date) as j`, [b.token, TUE])).j;
    expect(j.slots.map((s) => s.at)).toContain(at(TUE, '10:00'));
  });
});

describe('reschedule functions accept only times free_slots returns', () => {
  beforeEach(async () => {
    await configure({ holidays: [WED] });
  });
  it.each(BAD_TIMES)('customer reschedule refuses: %s', async (_label, t) => {
    const b = await book(at(TUE, '11:00'));
    expect(await errCode(server, `select public.reschedule_booking($1, $2::timestamptz)`, [b.token, t])).toBe('SB409');
    expect(await statusOf(b.appointment_id)).toEqual({ status: 'pending', at: at(TUE, '11:00') });
  });
  it.each(BAD_TIMES)('owner reschedule refuses: %s', async (_label, t) => {
    const b = await book(at(TUE, '11:00'));
    expect(await errCode(owner, `select public.reschedule_appointment($1, $2::timestamptz)`, [b.appointment_id, t])).toBe('SB409');
    expect(await statusOf(b.appointment_id)).toEqual({ status: 'pending', at: at(TUE, '11:00') });
  });
  it.each(GOOD_TIMES)('both accept: %s', async (_label, t) => {
    const b = await book(at(TUE, '11:00'));
    await rows(server, `select public.reschedule_booking($1, $2::timestamptz)`, [b.token, t]);
    expect((await statusOf(b.appointment_id)).at).toBe(t);
    await rows(owner, `select public.reschedule_appointment($1, $2::timestamptz)`, [b.appointment_id, at(TUE, '12:00')]);
    expect((await statusOf(b.appointment_id)).at).toBe(at(TUE, '12:00'));
  });
});

describe('owner actions', () => {
  const T = at(TUE, '10:00');
  it('accept and reject a pending booking', async () => {
    const a = await book(T);
    const b = await book(at(TUE, '10:30'));
    await rows(owner, `select public.set_appointment_status($1, 'accepted')`, [a.appointment_id]);
    await rows(owner, `select public.set_appointment_status($1, 'rejected')`, [b.appointment_id]);
    expect((await statusOf(a.appointment_id)).status).toBe('accepted');
    expect((await statusOf(b.appointment_id)).status).toBe('rejected');
  });
  it('refuses wrong transitions with SB410', async () => {
    const a = await book(T);
    const set = (id: string, s: string) => errCode(owner, `select public.set_appointment_status($1, $2)`, [id, s]);
    await rows(owner, `select public.set_appointment_status($1, 'accepted')`, [a.appointment_id]);
    expect(await set(a.appointment_id, 'accepted')).toBe('SB410');
    expect(await set(a.appointment_id, 'rejected')).toBe('SB410');
    await rows(owner, `select public.set_appointment_status($1, 'cancelled')`, [a.appointment_id]);
    for (const s of ['accepted', 'rejected', 'cancelled']) expect(await set(a.appointment_id, s)).toBe('SB410');
    expect(await set(a.appointment_id, 'pending')).toBe('22023');
    expect(await set(a.appointment_id, 'nonsense')).toBe('22023');
  });
  it('cannot accept a booking whose time has passed', async () => {
    const a = await book(T);
    await setNow('2030-03-05T05:00:00Z'); // Tuesday 10:30, after the 10:00 start
    expect(await errCode(owner, `select public.set_appointment_status($1, 'accepted')`, [a.appointment_id])).toBe('SB410');
    await rows(owner, `select public.set_appointment_status($1, 'rejected')`, [a.appointment_id]); // rejecting is still fine
  });
  it('owner reschedule sets the booking to accepted', async () => {
    const a = await book(T);
    const r = (await one<{ j: { status: string; at: string } }>(owner, `select public.reschedule_appointment($1, $2::timestamptz) as j`, [a.appointment_id, at(WED, '10:00')])).j;
    expect(r.status).toBe('accepted');
    expect(await statusOf(a.appointment_id)).toEqual({ status: 'accepted', at: at(WED, '10:00') });
  });
  it('owner reschedule refuses the same time, a taken slot, and finished bookings', async () => {
    const a = await book(T);
    await book(at(TUE, '10:30'));
    expect(await errCode(owner, `select public.reschedule_appointment($1, $2::timestamptz)`, [a.appointment_id, T])).toBe('22023');
    expect(await errCode(owner, `select public.reschedule_appointment($1, $2::timestamptz)`, [a.appointment_id, at(TUE, '10:30')])).toBe('SB409');
    await rows(owner, `select public.set_appointment_status($1, 'rejected')`, [a.appointment_id]);
    expect(await errCode(owner, `select public.reschedule_appointment($1, $2::timestamptz)`, [a.appointment_id, at(TUE, '15:00')])).toBe('SB410');
  });
});

describe('roles', () => {
  const T = at(TUE, '10:00');
  it('staff cannot accept, reject, cancel or reschedule', async () => {
    const a = await book(T);
    for (const s of ['accepted', 'rejected', 'cancelled']) {
      expect(await errCode(staff, `select public.set_appointment_status($1, $2)`, [a.appointment_id, s]), s).toBe('42501');
    }
    expect(await errCode(staff, `select public.reschedule_appointment($1, $2::timestamptz)`, [a.appointment_id, at(WED, '10:00')])).toBe('42501');
    expect(await statusOf(a.appointment_id)).toEqual({ status: 'pending', at: T });
  });
  it("another shop's owner and users without a shop get 'not found'", async () => {
    const a = await book(T);
    for (const who of [ownerOfB, nobody]) {
      expect(await errCode(who, `select public.set_appointment_status($1, 'accepted')`, [a.appointment_id])).toBe('P0002');
      expect(await errCode(who, `select public.reschedule_appointment($1, $2::timestamptz)`, [a.appointment_id, at(WED, '10:00')])).toBe('P0002');
    }
    expect(await errCode(owner, `select public.set_appointment_status($1, 'accepted')`, [uuid()])).toBe('P0002');
  });
  it('anon and service_role cannot call the owner functions', async () => {
    const a = await book(T);
    for (const who of [anon, server]) {
      expect(await errCode(who, `select public.set_appointment_status($1, 'accepted')`, [a.appointment_id])).toBe('42501');
      expect(await errCode(who, `select public.reschedule_appointment($1, $2::timestamptz)`, [a.appointment_id, at(WED, '10:00')])).toBe('42501');
    }
  });
  it('anon and signed-in users cannot call the public booking functions; service_role can', async () => {
    const sigs = [
      'public.get_slots(text, date, date)',
      'public.get_slots_for_link(text, date, date)',
      'public.book_slot(text, text, timestamptz, text, text, boolean, text)',
      'public.get_booking_for_link(text)',
      'public.reschedule_booking(text, timestamptz)',
      'public.cancel_booking(text)',
      'public.attach_booking_photo(text, text)',
    ];
    for (const sig of sigs) {
      const r = await one<{ a: boolean; u: boolean; s: boolean }>(admin, `select has_function_privilege('anon', $1, 'execute') as a, has_function_privilege('authenticated', $1, 'execute') as u, has_function_privilege('service_role', $1, 'execute') as s`, [sig]);
      expect(r, sig).toEqual({ a: false, u: false, s: true });
    }
    for (const sig of ['public.set_appointment_status(uuid, text)', 'public.reschedule_appointment(uuid, timestamptz)']) {
      const r = await one<{ a: boolean; u: boolean; s: boolean }>(admin, `select has_function_privilege('anon', $1, 'execute') as a, has_function_privilege('authenticated', $1, 'execute') as u, has_function_privilege('service_role', $1, 'execute') as s`, [sig]);
      expect(r, sig).toEqual({ a: false, u: true, s: false });
    }
    expect(await errCode(anon, `select public.get_slots('shop-a', $1::date, $1::date)`, [TUE])).toBe('42501');
    expect(await errCode(owner, `select public.book_slot('shop-a', 'trial', $1::timestamptz, 'G', '+919800000000', true, 'en')`, [T])).toBe('42501');
    expect(await errCode(staff, `select public.get_booking_for_link('x')`)).toBe('42501');
  });
  it('the internal helpers are not callable by clients', async () => {
    for (const fn of ['app.free_slots(uuid, date, date, uuid)', 'app.slots_payload(uuid, date, date, uuid)', 'app.clock()', 'app.appointments_guard()']) {
      const r = await one<{ a: boolean; u: boolean }>(admin, `select has_function_privilege('anon', $1, 'execute') as a, has_function_privilege('authenticated', $1, 'execute') as u`, [fn]);
      expect(r, fn).toEqual({ a: false, u: false });
    }
  });
  it('staff see name, service and time, but no phone and no token anywhere', async () => {
    const b = await book(T, { name: 'Rani Patel', phone: '+919876543210' });
    const list = await rows<Record<string, unknown>>(staff, `select * from public.appointments where boutique_id = $1`, [A]);
    expect(list.length).toBe(1);
    expect(Object.keys(list[0]).sort()).toEqual(['boutique_id', 'consent_at', 'created_at', 'ends_at', 'id', 'name', 'photo_path', 'service', 'starts_at', 'status', 'updated_at']);
    const text = JSON.stringify(list);
    for (const s of ['9876543210', b.token]) expect(text).not.toContain(s);
    expect(await rows(staff, `select * from public.appointment_contacts`)).toEqual([]);
    expect(await errCode(staff, `select phone from public.appointments`)).toBe('42703');
  });
  it('the owner reads phone, token and language', async () => {
    const b = await book(T, { phone: '+919876543210', locale: 'gu' });
    expect(await one(owner, `select phone, token, locale from public.appointment_contacts where appointment_id = $1`, [b.appointment_id])).toEqual({ phone: '+919876543210', token: b.token, locale: 'gu' });
  });
  it('the other shop sees nothing', async () => {
    await book(T);
    expect(await rows(ownerOfB, `select * from public.appointments`)).toEqual([]);
    expect(await rows(ownerOfB, `select * from public.appointment_contacts`)).toEqual([]);
  });
  it('no client can insert or update appointments directly (0011 revoked the update grant of 0006)', async () => {
    const a = await book(T);
    for (const who of [owner, staff, ownerOfB]) {
      expect(await errCode(who, `update public.appointments set status = 'accepted' where id = $1`, [a.appointment_id])).toBe('42501');
      expect(await errCode(who, `update public.appointments set starts_at = starts_at + interval '1 day' where id = $1`, [a.appointment_id])).toBe('42501');
      expect(await errCode(who, `update public.appointments set ends_at = ends_at + interval '1 day' where id = $1`, [a.appointment_id])).toBe('42501');
      expect(await errCode(who, `insert into public.appointments (boutique_id, service, name, starts_at, ends_at) values ($1, 'trial', 'X', now(), now() + interval '1 hour')`, [A])).toBe('42501');
      expect(await errCode(who, `delete from public.appointments where id = $1`, [a.appointment_id])).toBe('42501');
    }
    const g = await one<{ s: boolean; st: boolean; e: boolean; t: boolean }>(
      admin,
      `select has_column_privilege('authenticated', 'public.appointments', 'status', 'update') as s,
              has_column_privilege('authenticated', 'public.appointments', 'starts_at', 'update') as st,
              has_column_privilege('authenticated', 'public.appointments', 'ends_at', 'update') as e,
              has_table_privilege('authenticated', 'public.appointments', 'update') as t`,
    );
    expect(g).toEqual({ s: false, st: false, e: false, t: false });
    expect((await one<{ n: number }>(admin, `select count(*)::int as n from pg_policies where schemaname = 'public' and tablename = 'appointments' and cmd = 'UPDATE'`)).n).toBe(0);
    expect(await statusOf(a.appointment_id)).toEqual({ status: 'pending', at: T });
  });
  it('anon has no table access at all', async () => {
    for (const t of ['appointments', 'appointment_contacts']) expect(await errCode(anon, `select 1 from public.${t}`)).toBe('42501');
  });
  it('only the owner can change the shop hours', async () => {
    expect(await rows(staff, `update public.boutiques set slot_capacity = 9 where id = $1 returning id`, [A])).toEqual([]);
    expect(await rows(owner, `update public.boutiques set slot_capacity = 2 where id = $1 returning id`, [A])).toHaveLength(1);
  });
});

describe('guard trigger: applies to every caller, even the database owner', () => {
  const T = at(TUE, '10:00');
  const upd = (id: string, set: string) => errCode(admin, `update public.appointments set ${set} where id = $1`, [id]);
  it('refuses forbidden status changes', async () => {
    const a = await book(T);
    await rows(owner, `select public.set_appointment_status($1, 'rejected')`, [a.appointment_id]);
    for (const s of ['accepted', 'pending', 'cancelled']) expect(await upd(a.appointment_id, `status = '${s}'`), s).toBe('SB410');
    expect(await upd(a.appointment_id, `starts_at = starts_at + interval '1 hour', ends_at = ends_at + interval '1 hour'`)).toBe('SB410');
    const b = await book(at(TUE, '10:30'));
    await rows(admin, `update public.appointments set status = 'cancelled' where id = $1`, [b.appointment_id]); // allowed: pending -> cancelled
    expect((await statusOf(b.appointment_id)).status).toBe('cancelled');
  });
  it('accepted can only go back to pending when the time moved', async () => {
    const a = await book(T);
    await rows(owner, `select public.set_appointment_status($1, 'accepted')`, [a.appointment_id]);
    expect(await upd(a.appointment_id, `status = 'pending'`)).toBe('SB410');
    await rows(admin, `update public.appointments set status = 'pending', starts_at = starts_at + interval '30 minutes', ends_at = ends_at + interval '30 minutes' where id = $1`, [a.appointment_id]);
    expect((await statusOf(a.appointment_id)).status).toBe('pending');
  });
  it('refuses changes to the shop, service, consent time and creation time', async () => {
    const a = await book(T);
    expect(await upd(a.appointment_id, `boutique_id = '${B}'`)).toBe('SB410');
    expect(await upd(a.appointment_id, `service = 'pickup'`)).toBe('SB410');
    expect(await upd(a.appointment_id, `consent_at = consent_at - interval '1 day'`)).toBe('SB410');
    expect(await upd(a.appointment_id, `created_at = created_at - interval '1 day'`)).toBe('SB410');
  });
});

describe('attach_booking_photo', () => {
  const T = at(TUE, '10:00');
  let b: Booked;
  const path = (ext = 'jpg', id = uuid()) => `${b.boutique_id}/${b.appointment_id}/${id}.${ext}`;
  async function put(p: string, o: { size?: number | null; mime?: string | null; bucket?: string } = {}) {
    const meta: Record<string, unknown> = {};
    if (o.size !== null) meta.size = o.size ?? 1000;
    if (o.mime !== null) meta.mimetype = o.mime ?? 'image/jpeg';
    await rows(admin, `insert into storage.objects (bucket_id, name, metadata) values ($1, $2, $3::jsonb)`, [o.bucket ?? 'booking-photos', p, JSON.stringify(meta)]);
    return p;
  }
  const attach = (token: string, p: string) => errCode(server, `select public.attach_booking_photo($1, $2)`, [token, p]);
  const photoOf = async () => (await one<{ p: string | null }>(admin, `select photo_path as p from public.appointments where id = $1`, [b.appointment_id])).p;
  beforeEach(async () => {
    await rows(admin, `delete from storage.objects`);
    b = await book(T);
  });
  it('attaches a good photo of each allowed type', async () => {
    for (const [ext, mime] of [['jpg', 'image/jpeg'], ['png', 'image/png'], ['webp', 'image/webp']] as const) {
      const x = await book(at(TUE, ext === 'jpg' ? '10:30' : ext === 'png' ? '11:00' : '11:30'));
      const p = `${x.boutique_id}/${x.appointment_id}/${uuid()}.${ext}`;
      await put(p, { mime });
      expect((await one<{ r: boolean }>(server, `select public.attach_booking_photo($1, $2) as r`, [x.token, p])).r).toBe(true);
      expect((await one<{ p: string }>(admin, `select photo_path as p from public.appointments where id = $1`, [x.appointment_id])).p).toBe(p);
    }
  });
  it('accepts a type with a parameter and the 5 MB limit exactly', async () => {
    const p = await put(path(), { mime: 'image/jpeg; charset=binary', size: 5242880 });
    await rows(server, `select public.attach_booking_photo($1, $2)`, [b.token, p]);
    expect(await photoOf()).toBe(p);
  });
  it('refuses a path with the wrong shape', async () => {
    const id = uuid();
    const other = await book(at(TUE, '10:30'));
    const bad = [
      `${other.boutique_id}/${other.appointment_id}/${id}.jpg`, // another booking
      `${B}/${b.appointment_id}/${id}.jpg`, // another shop
      `${b.boutique_id}/${uuid()}/${id}.jpg`, // another appointment id
      `${b.boutique_id}/${b.appointment_id}/${id}.gif`,
      `${b.boutique_id}/${b.appointment_id}/${id}.JPG`,
      `${b.boutique_id}/${b.appointment_id}/${id}.jpg.exe`,
      `${b.boutique_id}/${b.appointment_id}/not-a-uuid.jpg`,
      `${b.boutique_id}/${b.appointment_id}/${id}`,
      `${b.boutique_id}/${b.appointment_id}/sub/${id}.jpg`,
      `${b.boutique_id}/${b.appointment_id}/../${id}.jpg`,
      `${b.boutique_id}/${b.appointment_id}/${id}.jpg\n`,
      `/${b.boutique_id}/${b.appointment_id}/${id}.jpg`,
      `x${b.boutique_id}/${b.appointment_id}/${id}.jpg`,
      '',
      'photo.jpg',
    ];
    for (const p of bad) {
      await put(p).catch(() => undefined); // even when the object exists
      expect(await attach(b.token, p), JSON.stringify(p)).toBe('22023');
    }
    expect(await errCode(server, `select public.attach_booking_photo($1, null)`, [b.token])).toBe('22023');
    expect(await photoOf()).toBeNull();
  });
  it('refuses a path whose object does not exist', async () => {
    expect(await attach(b.token, path())).toBe('SB404');
  });
  it('refuses an object in another bucket', async () => {
    const p = await put(path(), { bucket: 'order-media' });
    expect(await attach(b.token, p)).toBe('SB404');
  });
  it('refuses a photo that is too large, empty or without a recorded size', async () => {
    expect(await attach(b.token, await put(path(), { size: 5242881 }))).toBe('22023');
    expect(await attach(b.token, await put(path(), { size: 0 }))).toBe('22023');
    expect(await attach(b.token, await put(path(), { size: null }))).toBe('22023');
    expect(await photoOf()).toBeNull();
  });
  it('refuses a type that is not allowed, missing, or does not match the extension', async () => {
    expect(await attach(b.token, await put(path(), { mime: 'image/gif' }))).toBe('22023');
    expect(await attach(b.token, await put(path(), { mime: 'text/html' }))).toBe('22023');
    expect(await attach(b.token, await put(path(), { mime: 'application/pdf' }))).toBe('22023');
    expect(await attach(b.token, await put(path(), { mime: null }))).toBe('22023');
    expect(await attach(b.token, await put(path('png'), { mime: 'image/jpeg' }))).toBe('22023');
    expect(await attach(b.token, await put(path('jpg'), { mime: 'image/png' }))).toBe('22023');
    expect(await photoOf()).toBeNull();
  });
  it('only one photo can be attached, and it cannot be replaced', async () => {
    const first = await put(path());
    await rows(server, `select public.attach_booking_photo($1, $2)`, [b.token, first]);
    expect(await attach(b.token, await put(path()))).toBe('SB410');
    expect(await photoOf()).toBe(first);
    expect(await upd(`photo_path = null`)).toBe('SB410'); // the guard also blocks removing it
    async function upd(set: string) {
      return errCode(admin, `update public.appointments set ${set} where id = $1`, [b.appointment_id]);
    }
  });
  it('refuses a wrong token, a cancelled booking and a finished booking', async () => {
    const p = await put(path());
    expect(await attach('0'.repeat(64), p)).toBe('P0002');
    await rows(server, `select public.cancel_booking($1)`, [b.token]);
    expect(await attach(b.token, p)).toBe('SB410');
    expect(await photoOf()).toBeNull();
  });
  it('the photo path never appears in what the customer or the public gets', async () => {
    const p = await put(path());
    await rows(server, `select public.attach_booking_photo($1, $2)`, [b.token, p]);
    const j = (await one<{ j: { has_photo: boolean } }>(server, `select public.get_booking_for_link($1) as j`, [b.token])).j;
    expect(j.has_photo).toBe(true);
    expect(JSON.stringify(j)).not.toContain(p);
    expect(JSON.stringify(j)).not.toContain('booking-photos');
    const s = (await one<{ j: unknown }>(server, `select public.get_slots('shop-a', $1::date, $1::date) as j`, [TUE])).j;
    expect(JSON.stringify(s)).not.toContain(p);
  });
});

describe('upgrade from 0010 (existing data)', () => {
  it('resets unusable hours, keeps bookings, and takes away the direct update', async () => {
    const old = await openDb();
    try {
      const d = old.db;
      await prepare(d, (f) => f < '0011');
      await d.query(`insert into auth.users (id, email) values ($1, 'o@example.com')`, [U.ownerA]);
      await d.exec(`select set_config('request.jwt.claim.sub', '${U.ownerA}', false)`);
      await d.exec('set role authenticated');
      const shop = (await d.query<{ b: string }>(`select public.create_boutique('Old Shop', 'old-shop') as b`)).rows[0].b;
      await d.exec('reset role');
      await d.query(`update public.boutiques set timings = '{"monday": "9 to 5"}'::jsonb where id = $1`, [shop]);
      const ap = (await d.query<{ id: string }>(
        `insert into public.appointments (boutique_id, service, name, starts_at, ends_at) values ($1, 'trial', 'Old Guest', now() + interval '3 days', now() + interval '3 days 30 minutes') returning id`,
        [shop],
      )).rows[0].id;
      await d.query(`insert into public.appointment_contacts (appointment_id, boutique_id, phone) values ($1, $2, '+919800000001')`, [ap, shop]);
      const before = (await d.query<{ g: boolean }>(`select has_column_privilege('authenticated', 'public.appointments', 'status', 'update') as g`)).rows[0].g;
      expect(before).toBe(true); // this is the grant 0011 takes away
      await d.exec(readFileSync(join(migrationsDir, '0011_appointments_phase5.sql'), 'utf8'));
      expect((await d.query<{ t: unknown }>(`select timings as t from public.boutiques where id = $1`, [shop])).rows[0].t).toEqual({});
      expect((await d.query<{ n: string; l: string }>(`select a.name as n, c.locale as l from public.appointments a join public.appointment_contacts c on c.appointment_id = a.id`)).rows).toEqual([{ n: 'Old Guest', l: 'en' }]);
      expect((await d.query<{ g: boolean }>(`select has_column_privilege('authenticated', 'public.appointments', 'status', 'update') as g`)).rows[0].g).toBe(false);
    } finally {
      await old.close();
    }
  }, 120_000);
});
