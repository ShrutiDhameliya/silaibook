import { describe, expect, it } from "vitest";
import en from "../../../messages/en.json";
import { createOrderSchema, parseMoney, responseSchema, updateOrderSchema } from "./schema";
import { addDays, dateOnly, todayInIndia, workStarted } from "./status";

const B = "11111111-1111-4111-8111-111111111111";
const O = "22222222-2222-4222-8222-222222222222";
const C = "44444444-4444-4444-8444-444444444444";
const photo = (n: number) => `${B}/${O}/0000000${n}-0000-4000-8000-000000000000.jpg`;
const voice = `${B}/${O}/00000009-0000-4000-8000-000000000000.webm`;
const TODAY = "2026-12-16";

const base = {
  id: O,
  customerId: C,
  garment: "blouse",
  measurementId: null,
  notes: "",
  dueDate: "2026-12-23",
  total: "1500",
  advance: "",
  method: null,
  media: [{ type: "design", path: photo(1) }],
};
const issues = (v: unknown, today = TODAY) => {
  const r = createOrderSchema(today).safeParse(v);
  return r.success ? [] : r.error.issues.map((i) => `${i.path.join(".")}:${i.message}`);
};

describe("parseMoney", () => {
  it.each([
    ["1500", 1500],
    ["1,500", 1500],
    ["₹ 1,500.50", 1500.5],
    ["", null],
  ])("%j -> %j", (input, out) => expect(parseMoney(input)).toBe(out));
  it.each(["15.555", "-5", "abc", "12345678"])("%j is invalid", (input) => expect(parseMoney(input)).toBeNaN());
});

describe("createOrderSchema", () => {
  it("accepts the minimum: customer, garment, one photo, due date, total", () => {
    const r = createOrderSchema(TODAY).parse(base);
    expect(r).toMatchObject({ total: 1500, advance: 0, dueDate: "2026-12-23", measurementId: null });
  });
  it("accepts a due date of today and an advance with a method", () => {
    expect(issues({ ...base, dueDate: TODAY, advance: "500", method: "upi" })).toEqual([]);
  });
  it.each([
    [{ dueDate: "2026-12-15" }, "dueDate:dueDatePast"],
    [{ total: "" }, "total:totalRequired"],
    [{ total: "12.345" }, "total:moneyInvalid"],
    [{ advance: "2000" }, "advance:advanceTooHigh"],
    [{ advance: "100", method: null }, "method:methodRequired"],
    [{ media: [] }, "media:photoRequired"],
    [{ media: [{ type: "voice", path: voice }] }, "media:photoRequired"],
    [{ media: [{ type: "design", path: photo(1) }, { type: "voice", path: voice }, { type: "voice", path: voice.replace("09", "08") }] }, "media:oneVoiceOnly"],
    [{ media: [{ type: "design", path: photo(1) }, { type: "cloth", path: photo(1) }] }, "media:invalidReference"],
    [{ media: [{ type: "design", path: "../../etc/passwd" }] }, "media.0.path:invalidReference"],
    [{ customerId: "x" }, "customerId:invalidReference"],
    [{ garment: "saree" }, "garment:garmentInvalid"],
    [{ notes: "x".repeat(4001) }, "notes:designNotesTooLong"],
  ])("%j -> %s", (patch, expected) => {
    expect(issues({ ...base, ...patch })).toContain(expected);
  });
  it("every message is a Validation key", () => {
    const all = issues({ ...base, total: "", advance: "x", dueDate: "2020-01-01", media: [] });
    expect(all.length).toBeGreaterThan(0);
    for (const i of all) expect(Object.keys(en.Validation)).toContain(i.split(":")[1]);
  });
});

describe("updateOrderSchema", () => {
  const upd = { garment: "kurti", measurementId: null, notes: "x", dueDate: "2026-12-10", total: "900" };
  it("allows an unchanged past due date, refuses a new past one", () => {
    expect(updateOrderSchema(TODAY, "2026-12-10").safeParse(upd).success).toBe(true);
    expect(updateOrderSchema(TODAY, "2026-12-20").safeParse(upd).success).toBe(false);
  });
});

describe("responseSchema", () => {
  it("a change request needs a note; confirm does not", () => {
    expect(responseSchema.safeParse({ response: "confirmed", note: "", version: "1" }).success).toBe(true);
    const r = responseSchema.safeParse({ response: "change_requested", note: "  ", version: "1" });
    expect(r.success ? [] : r.error.issues.map((i) => i.message)).toEqual(["responseNoteRequired"]);
    expect(responseSchema.safeParse({ response: "change_requested", note: "x".repeat(1001), version: 1 }).success).toBe(false);
    expect(responseSchema.safeParse({ response: "maybe", note: "", version: 1 }).success).toBe(false);
    expect(responseSchema.safeParse({ response: "confirmed", note: "", version: "0" }).success).toBe(false);
  });
});

describe("dates and status", () => {
  it("today in India crosses midnight at 18:30 UTC", () => {
    expect(todayInIndia(new Date("2026-12-16T18:29:00Z"))).toBe("2026-12-16");
    expect(todayInIndia(new Date("2026-12-16T18:31:00Z"))).toBe("2026-12-17");
  });
  it("addDays and dateOnly keep the calendar day", () => {
    expect(addDays("2026-12-30", 3)).toBe("2027-01-02");
    expect(new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(dateOnly("2026-12-23"))).toBe("2026-12-23");
  });
  it("work has started from cutting on", () => {
    expect(workStarted("confirmed")).toBe(false);
    expect(workStarted("cutting")).toBe(true);
    expect(workStarted("delivered")).toBe(true);
  });
});
