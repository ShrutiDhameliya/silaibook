// Staff must never receive amounts, customer phones or link tokens. These tests
// run the real orders data layer against a fake Supabase client that records
// every table it is asked for, and check the objects pages would receive.
import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import type { Membership } from "@/lib/auth";
import { getOrder, listOrders } from "./data";

const BOUTIQUE = "00000000-0000-4000-8000-0000000000aa";
const ORDER = "00000000-0000-4000-8000-0000000000d1";
const CUSTOMER = "00000000-0000-4000-8000-0000000000c1";
const TOKEN = "f".repeat(64);
const PHONE = "+919876543210";
const TOTAL = 4321.5;
const ADVANCE = 1234;
const photoPath = `${BOUTIQUE}/${ORDER}/00000000-0000-4000-8000-0000000000e1.jpg`;
const voicePath = `${BOUTIQUE}/${ORDER}/00000000-0000-4000-8000-0000000000e2.webm`;

const tables: Record<string, Record<string, unknown>[]> = {
  orders: [
    {
      id: ORDER,
      status: "created",
      garment_type: "blouse",
      design_notes: "deep back",
      due_date: "2026-12-23",
      design_version: 1,
      created_at: "2026-12-16T10:00:00Z",
      measurement_id: null,
      customer: { id: CUSTOMER, name: "Rani Patel" },
    },
  ],
  order_media: [
    { id: "m1", order_id: ORDER, type: "design", file_path: photoPath, created_at: "2026-12-16T10:00:00Z" },
    { id: "m2", order_id: ORDER, type: "voice", file_path: voicePath, created_at: "2026-12-16T10:00:01Z" },
  ],
  status_history: [{ order_id: ORDER, status: "created", created_at: "2026-12-16T10:00:00Z" }],
  confirmations: [],
  measurements: [],
  order_amounts: [{ order_id: ORDER, total: TOTAL }],
  payments: [{ order_id: ORDER, amount: ADVANCE }],
  order_tokens: [{ order_id: ORDER, token: TOKEN }],
  customer_contacts: [{ customer_id: CUSTOMER, phone: PHONE }],
  boutiques: [{ id: BOUTIQUE, locale: "gu" }],
};

function fakeDb() {
  const calls: string[] = [];
  const signed: string[] = [];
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
    storage: {
      from: () => ({
        createSignedUrls: async (paths: string[]) => {
          signed.push(...paths);
          return { data: paths.map((p) => ({ path: p, signedUrl: `https://signed.example/${p}?token=s`, error: null })), error: null };
        },
      }),
    },
  };
  return { db: client as unknown as SupabaseClient, calls, signed };
}

const member = (role: "owner" | "staff"): Membership => ({ userId: "u", email: null, role, boutique: { id: BOUTIQUE, name: "Shop", slug: "shop" } });
const OWNER_TABLES = ["order_amounts", "payments", "order_tokens", "customer_contacts", "boutiques"];
const FORBIDDEN_TEXT = [TOKEN, PHONE, "9876543210", String(TOTAL), String(ADVANCE), "4321", "1234"];

describe("staff never receive amounts, phones or tokens", () => {
  it("detail: no owner-only table is queried; no `owner` key; nothing secret in the payload", async () => {
    const { db, calls } = fakeDb();
    const view = await getOrder(db, member("staff"), ORDER, { origin: "https://shop.example" });
    expect(view).not.toBeNull();
    for (const t of OWNER_TABLES) expect(calls).not.toContain(t);
    expect("owner" in view!).toBe(false);
    const text = JSON.stringify(view);
    for (const s of FORBIDDEN_TEXT) expect(text).not.toContain(s);
    expect(text).not.toContain("/o/");
    // Staff still get the design: photos and voice as signed URLs.
    expect(view!.photos[0].url).toContain("https://signed.example/");
    expect(view!.voice?.url).toContain("https://signed.example/");
  });
  it("list: only orders and photos are queried; items carry no amounts", async () => {
    const { db, calls } = fakeDb();
    const list = await listOrders(db, member("staff"), { q: "", status: null, due: null, garment: null, today: "2026-12-16" });
    expect([...new Set(calls)]).toEqual(["orders", "order_media"]);
    expect(Object.keys(list[0]).sort()).toEqual(["customerName", "designVersion", "dueDate", "garment", "id", "status", "thumbUrl"]);
    for (const s of FORBIDDEN_TEXT) expect(JSON.stringify(list)).not.toContain(s);
  });
});

describe("owner gets amounts, phone and the link", () => {
  it("detail includes total, paid, balance, link and phone", async () => {
    const { db } = fakeDb();
    const view = await getOrder(db, member("owner"), ORDER, { origin: "https://shop.example" });
    expect(view!.owner).toEqual({
      total: TOTAL,
      paid: ADVANCE,
      balance: TOTAL - ADVANCE,
      linkUrl: `https://shop.example/o/${TOKEN}`,
      phone: PHONE,
      shopLocale: "gu",
    });
  });
});

describe("media", () => {
  it("only signed URLs are returned, never raw storage paths", async () => {
    const { db, signed } = fakeDb();
    const view = await getOrder(db, member("staff"), ORDER, { origin: "https://shop.example" });
    expect(signed.sort()).toEqual([photoPath, voicePath].sort());
    const text = JSON.stringify({ ...view, photos: [], voice: null });
    expect(text).not.toContain(photoPath);
    expect(text).not.toContain(voicePath);
    expect(JSON.stringify(view)).not.toContain('"file_path"');
  });
});
