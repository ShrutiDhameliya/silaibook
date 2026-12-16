// The phone must never reach staff. These tests run the real data layer against
// a fake Supabase client that records every table and column it is asked for.
import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import type { Membership } from "@/lib/auth";
import { getCustomer, listCustomers } from "./data";

const BOUTIQUE = "00000000-0000-4000-8000-0000000000aa";
const C1 = "00000000-0000-4000-8000-000000000001";
const C2 = "00000000-0000-4000-8000-000000000002";
const PHONE = "+919876543210";

const tables: Record<string, Record<string, unknown>[]> = {
  customers: [
    { id: C1, name: "Rani", notes: "deep neck", updated_at: "2026-12-01T10:00:00Z" },
    { id: C2, name: "Meena", notes: null, updated_at: "2026-12-02T10:00:00Z" },
  ],
  customer_contacts: [{ customer_id: C1, phone: PHONE }],
};

function fakeDb() {
  const calls: { table: string; columns: string }[] = [];
  const client = {
    from(table: string) {
      const call = { table, columns: "" };
      calls.push(call);
      let rows = [...(tables[table] ?? [])];
      const builder = {
        select(columns: string) {
          call.columns = columns;
          return builder;
        },
        eq(col: string, v: unknown) {
          if (col !== "boutique_id") rows = rows.filter((r) => r[col] === v);
          return builder;
        },
        in(col: string, vs: unknown[]) {
          rows = rows.filter((r) => vs.includes(r[col]));
          return builder;
        },
        ilike(col: string, pattern: string) {
          const needle = pattern.replace(/^%|%$/g, "").toLowerCase();
          rows = rows.filter((r) => String(r[col]).toLowerCase().includes(needle));
          return builder;
        },
        like(col: string, pattern: string) {
          const needle = pattern.replace(/^%|%$/g, "");
          rows = rows.filter((r) => String(r[col]).includes(needle));
          return builder;
        },
        order: () => builder,
        limit: () => builder,
        maybeSingle: async () => ({ data: rows[0] ?? null, error: null }),
        then: (resolve: (v: { data: unknown[]; error: null }) => unknown) => resolve({ data: rows, error: null }),
      };
      return builder;
    },
  };
  return { db: client as unknown as SupabaseClient, calls };
}

const member = (role: "owner" | "staff"): Membership => ({
  userId: "u",
  email: null,
  role,
  boutique: { id: BOUTIQUE, name: "Shop", slug: "shop" },
});

describe("staff never receive phone numbers", () => {
  it("list: no customer_contacts query, no phone key, no phone digits anywhere in the result", async () => {
    const { db, calls } = fakeDb();
    const list = await listCustomers(db, member("staff"), "");
    expect(calls.map((c) => c.table)).toEqual(["customers"]);
    expect(calls.every((c) => !c.columns.includes("phone"))).toBe(true);
    expect(list.map((c) => c.name)).toEqual(["Rani", "Meena"]);
    for (const c of list) expect("phone" in c).toBe(false);
    expect(JSON.stringify(list)).not.toContain("9876543210");
  });
  it("search by phone digits does not search phones for staff", async () => {
    const { db, calls } = fakeDb();
    const list = await listCustomers(db, member("staff"), "98765");
    expect(calls.map((c) => c.table)).toEqual(["customers"]);
    expect(list).toEqual([]);
  });
  it("detail: no customer_contacts query, no phone key", async () => {
    const { db, calls } = fakeDb();
    const c = await getCustomer(db, member("staff"), C1);
    expect(calls.map((x) => x.table)).toEqual(["customers"]);
    expect(c).toEqual({ id: C1, name: "Rani", notes: "deep neck", updatedAt: "2026-12-01T10:00:00Z" });
    expect(JSON.stringify(c)).not.toContain("9876543210");
  });
});

describe("owner gets phone numbers", () => {
  it("list includes the phone (null when none)", async () => {
    const { db, calls } = fakeDb();
    const list = await listCustomers(db, member("owner"), "");
    expect(calls.map((c) => c.table)).toEqual(["customers", "customer_contacts"]);
    expect(list.find((c) => c.id === C1)?.phone).toBe(PHONE);
    expect(list.find((c) => c.id === C2)?.phone).toBeNull();
  });
  it("search by phone digits finds the customer", async () => {
    const { db } = fakeDb();
    const list = await listCustomers(db, member("owner"), "98765");
    expect(list.map((c) => c.id)).toEqual([C1]);
  });
  it("detail includes the phone", async () => {
    const { db } = fakeDb();
    expect((await getCustomer(db, member("owner"), C1))?.phone).toBe(PHONE);
  });
});
