// Staff must never receive amounts, payments, customer phones or link tokens.
// These tests run the real orders data layer against a fake Supabase client
// that records every table and RPC it is asked for, and check the objects
// pages would receive. Money is integer paise.
import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import type { Membership } from "@/lib/auth";
import { getOrder, listBoard, listOrders } from "./data";

const BOUTIQUE = "00000000-0000-4000-8000-0000000000aa";
const ORDER = "00000000-0000-4000-8000-0000000000d1";
const ORDER2 = "00000000-0000-4000-8000-0000000000d2";
const CUSTOMER = "00000000-0000-4000-8000-0000000000c1";
const TOKEN = "f".repeat(64);
const PHONE = "+919876543210";
const UPI = "shopa@okaxis";
const photoPath = `${BOUTIQUE}/${ORDER}/00000000-0000-4000-8000-0000000000e1.jpg`;
const voicePath = `${BOUTIQUE}/${ORDER}/00000000-0000-4000-8000-0000000000e2.webm`;

const order = (id: string, number: number, status: string, version: number) => ({
  id,
  number,
  status,
  garment_type: "blouse",
  design_notes: "deep back",
  due_date: "2026-12-23",
  trial_date: "2026-12-20",
  design_version: version,
  created_at: "2026-12-16T10:00:00Z",
  updated_at: "2026-12-16T10:00:00Z",
  measurement_id: null,
  customer: { id: CUSTOMER, name: "Rani Patel" },
});

const tables: Record<string, Record<string, unknown>[]> = {
  orders: [order(ORDER, 7, "confirmed", 2), order(ORDER2, 8, "trial", 1)],
  order_media: [
    { id: "m1", order_id: ORDER, type: "design", file_path: photoPath, created_at: "2026-12-16T10:00:00Z" },
    { id: "m2", order_id: ORDER, type: "voice", file_path: voicePath, created_at: "2026-12-16T10:00:01Z" },
  ],
  confirmations: [
    { order_id: ORDER, design_version: 1, response: "confirmed", note: null, created_at: "2026-12-16T11:00:00Z" },
    { order_id: ORDER, design_version: 2, response: "confirmed", note: null, created_at: "2026-12-16T12:00:00Z" },
  ],
  measurements: [],
  order_amounts: [
    { order_id: ORDER, total_text: "4321.50" },
    { order_id: ORDER2, total_text: "900.00" },
  ],
  payments: [
    { id: "p1", order_id: ORDER, amount_text: "1234.00", method: "cash", kind: "advance", received_at: "2026-12-16T10:00:00Z", voided_at: null },
    { id: "p2", order_id: ORDER, amount_text: "777.00", method: "upi", kind: "payment", received_at: "2026-12-16T11:00:00Z", voided_at: "2026-12-16T11:05:00Z" },
  ],
  order_tokens: [{ order_id: ORDER, token: TOKEN }],
  customer_contacts: [{ customer_id: CUSTOMER, phone: PHONE }],
  boutiques: [{ id: BOUTIQUE, locale: "gu", upi_id: UPI, daily_capacity: 5 }],
};
const timeline = [
  { status: "created", at: "2026-12-16T10:00:00Z", actor: "owner" },
  { status: "confirmed", at: "2026-12-16T11:00:00Z", actor: "customer" },
  { status: "created", at: "2026-12-16T11:30:00Z", actor: "design_changed" },
  { status: "confirmed", at: "2026-12-16T12:00:00Z", actor: "customer" },
];

function fakeDb() {
  const calls: string[] = [];
  const client = {
    from(table: string) {
      calls.push(table);
      let rows = [...(tables[table] ?? [])];
      const b = {
        select: () => b,
        eq(col: string, v: unknown) {
          if (col !== "boutique_id") rows = rows.filter((r) => r[col] === undefined || r[col] === v);
          return b;
        },
        neq(col: string, v: unknown) {
          rows = rows.filter((r) => r[col] !== v);
          return b;
        },
        in(col: string, vs: unknown[]) {
          rows = rows.filter((r) => vs.includes(r[col]));
          return b;
        },
        or: () => b,
        ilike: () => b,
        lt: () => b,
        gte: () => b,
        lte: () => b,
        order: () => b,
        limit: () => b,
        maybeSingle: async () => ({ data: rows[0] ?? null, error: null }),
        then: (resolve: (v: { data: unknown[]; error: null }) => unknown) => resolve({ data: rows, error: null }),
      };
      return b;
    },
    rpc: async (fn: string) => {
      calls.push(`rpc:${fn}`);
      return { data: fn === "order_timeline" ? timeline : null, error: null };
    },
    storage: {
      from: () => ({
        createSignedUrls: async (paths: string[]) => ({ data: paths.map((p) => ({ path: p, signedUrl: `https://signed.example/${p}?token=s`, error: null })), error: null }),
      }),
    },
  };
  return { db: client as unknown as SupabaseClient, calls };
}

const member = (role: "owner" | "staff"): Membership => ({ userId: "u", email: null, role, boutique: { id: BOUTIQUE, name: "Shop", slug: "shop" } });
const OWNER_TABLES = ["order_amounts", "payments", "order_tokens", "customer_contacts", "boutiques"];
// Amounts in rupees and paise forms, phone, token and UPI ID.
const FORBIDDEN_TEXT = [TOKEN, PHONE, "9876543210", "4321", "432150", "1234", "123400", "777", "900", "90000", UPI, "upi://", "Paise", "total", "payments"];

describe("staff never receive amounts, payments, phones or tokens", () => {
  it("detail: no owner-only table is queried; no `owner` key; nothing secret in the payload", async () => {
    const { db, calls } = fakeDb();
    const view = await getOrder(db, member("staff"), ORDER, { origin: "https://shop.example" });
    for (const t of OWNER_TABLES) expect(calls).not.toContain(t);
    expect("owner" in view!).toBe(false);
    const text = JSON.stringify(view);
    for (const s of FORBIDDEN_TEXT) expect(text, s).not.toContain(s);
    expect(text).not.toContain("/o/");
    // staff get the status workflow data
    expect(view!.number).toBe(7);
    expect(view!.trialDate).toBe("2026-12-20");
    expect(view!.currentVersionConfirmed).toBe(true);
    expect(view!.timeline.map((h) => h.actor)).toEqual(["owner", "customer", "design_changed", "customer"]);
  });
  it("list: only orders and photos are queried; items carry no amounts", async () => {
    const { db, calls } = fakeDb();
    const list = await listOrders(db, member("staff"), { q: "", status: null, due: null, garment: null, today: "2026-12-16" });
    expect([...new Set(calls)]).toEqual(["orders", "order_media"]);
    expect(Object.keys(list[0]).sort()).toEqual(["customerName", "designVersion", "dueDate", "garment", "id", "number", "status", "thumbUrl"]);
    for (const s of FORBIDDEN_TEXT) expect(JSON.stringify(list), s).not.toContain(s);
  });
  it("board: orders, confirmations and photos only; no `owner` key", async () => {
    const { db, calls } = fakeDb();
    const board = await listBoard(db, member("staff"), { q: "", today: "2026-12-16" });
    expect([...new Set(calls)].sort()).toEqual(["confirmations", "order_media", "orders"]);
    for (const i of board) expect("owner" in i).toBe(false);
    expect(board.find((i) => i.id === ORDER)?.currentVersionConfirmed).toBe(true);
    expect(board.find((i) => i.id === ORDER2)?.currentVersionConfirmed).toBe(false);
    for (const s of FORBIDDEN_TEXT) expect(JSON.stringify(board), s).not.toContain(s);
  });
});

describe("owner gets money in paise, payments, phone, link and UPI ID", () => {
  it("detail: voided payments are listed but do not count", async () => {
    const { db } = fakeDb();
    const view = await getOrder(db, member("owner"), ORDER, { origin: "https://shop.example" });
    expect(view!.owner).toMatchObject({
      totalPaise: 432150,
      paidPaise: 123400,
      balancePaise: 308750,
      overpaidPaise: 0,
      linkUrl: `https://shop.example/o/${TOKEN}`,
      phone: PHONE,
      shopLocale: "gu",
      upiId: UPI,
    });
    expect(view!.owner!.payments.map((p) => [p.amountPaise, p.voidedAt !== null])).toEqual([
      [123400, false],
      [77700, true],
    ]);
    for (const n of [view!.owner!.totalPaise!, view!.owner!.paidPaise, view!.owner!.balancePaise!]) expect(Number.isInteger(n)).toBe(true);
  });
  it("board: balance per order under `owner`", async () => {
    const { db } = fakeDb();
    const board = await listBoard(db, member("owner"), { q: "", today: "2026-12-16" });
    expect(board.find((i) => i.id === ORDER)?.owner).toEqual({ balancePaise: 308750 });
    expect(board.find((i) => i.id === ORDER2)?.owner).toEqual({ balancePaise: 90000 });
  });
});

describe("media", () => {
  it("only signed URLs are returned, never raw storage paths", async () => {
    const { db } = fakeDb();
    const view = await getOrder(db, member("staff"), ORDER, { origin: "https://shop.example" });
    const text = JSON.stringify({ ...view, photos: [], voice: null });
    expect(text).not.toContain(photoPath);
    expect(text).not.toContain(voicePath);
    expect(JSON.stringify(view)).not.toContain('"file_path"');
  });
});
