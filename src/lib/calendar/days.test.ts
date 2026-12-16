import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import type { Membership } from "@/lib/auth";
import { todayInIndia } from "@/lib/orders/status";
import { loadCalendar } from "./data";
import { buildDays, isIsoDate, weekStart, type CalRow } from "./days";

const row = (n: number, due: string, trial: string | null = null): CalRow => ({
  id: `o${n}`,
  number: n,
  status: "stitching",
  garment: "blouse",
  customerName: `C${n}`,
  dueDate: due,
  trialDate: trial,
});

describe("weekStart (Monday, India calendar day)", () => {
  it.each([
    ["2026-12-16", "2026-12-14"], // Wednesday
    ["2026-12-14", "2026-12-14"], // Monday
    ["2026-12-20", "2026-12-14"], // Sunday belongs to the week that started Monday
    ["2027-01-01", "2026-12-28"], // across the year
  ])("%s -> %s", (d, monday) => expect(weekStart(d)).toBe(monday));
  it("today in India decides the day, not UTC", () => {
    // 20:00 UTC on the 16th is already the 17th in India
    expect(todayInIndia(new Date("2026-12-16T20:00:00Z"))).toBe("2026-12-17");
  });
  it("validates dates from the URL", () => {
    expect(isIsoDate("2026-12-16")).toBe(true);
    expect(isIsoDate("2026-13-40")).toBe(false);
    expect(isIsoDate("x")).toBe(false);
    expect(isIsoDate(undefined)).toBe(false);
  });
});

describe("buildDays", () => {
  it("counts deliveries against capacity; full at capacity, over above it", () => {
    const rows = [row(1, "2026-12-14"), row(2, "2026-12-14"), row(3, "2026-12-15"), row(4, "2026-12-15"), row(5, "2026-12-15")];
    const days = buildDays("2026-12-14", 7, 2, rows);
    expect(days).toHaveLength(7);
    expect(days[0]).toMatchObject({ date: "2026-12-14", full: true, over: false });
    expect(days[0].deliveries.map((i) => i.number)).toEqual([1, 2]);
    expect(days[1]).toMatchObject({ date: "2026-12-15", full: true, over: true });
    expect(days[2]).toMatchObject({ full: false, over: false, deliveries: [], trials: [] });
  });
  it("shows trials separately and does not count them as deliveries", () => {
    const days = buildDays("2026-12-14", 7, 1, [row(1, "2026-12-20", "2026-12-16"), row(2, "2026-12-16")]);
    const wed = days.find((d) => d.date === "2026-12-16")!;
    expect(wed.trials.map((i) => i.number)).toEqual([1]);
    expect(wed.deliveries.map((i) => i.number)).toEqual([2]);
    expect(wed.over).toBe(false);
  });
  it("ignores dates outside the range", () => {
    const days = buildDays("2026-12-14", 7, 5, [row(1, "2026-12-30", "2026-12-01")]);
    expect(days.every((d) => d.deliveries.length === 0 && d.trials.length === 0)).toBe(true);
  });
});

describe("loadCalendar payload (staff)", () => {
  it("reads only orders and the capacity; items carry no amounts, phones or tokens", async () => {
    const calls: string[] = [];
    const data: Record<string, unknown[]> = {
      orders: [{ id: "o1", number: 3, status: "trial", garment_type: "kurti", due_date: "2026-12-16", trial_date: "2026-12-15", customer: { name: "Rani" } }],
      boutiques: [{ daily_capacity: 4 }],
    };
    const db = {
      from(table: string) {
        calls.push(table);
        const rows = data[table] ?? [];
        const b = {
          select: () => b, eq: () => b, neq: () => b, or: () => b, lt: () => b, order: () => b, limit: () => b,
          maybeSingle: async () => ({ data: rows[0] ?? null, error: null }),
          then: (resolve: (v: { data: unknown[]; error: null }) => unknown) => resolve({ data: rows, error: null }),
        };
        return b;
      },
    } as unknown as SupabaseClient;
    const m: Membership = { userId: "u", email: null, role: "staff", boutique: { id: "b", name: "Shop", slug: "shop" } };
    const r = await loadCalendar(db, m, { from: "2026-12-14", today: "2026-12-14" });
    expect([...new Set(calls)].sort()).toEqual(["boutiques", "orders"]);
    expect(r.capacity).toBe(4);
    const wed = r.days.find((d) => d.date === "2026-12-16")!;
    expect(Object.keys(wed.deliveries[0]).sort()).toEqual(["customerName", "garment", "id", "number", "status"]);
    expect(r.days.find((d) => d.date === "2026-12-15")!.trials).toHaveLength(1);
  });
});
