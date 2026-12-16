import { describe, expect, it } from "vitest";
import en from "../../../messages/en.json";
import { PHONE_PATTERN, customerSchema, normalizePhone, phoneDigits, searchPattern } from "./schema";

describe("normalizePhone", () => {
  it.each([
    ["98765 43210", "+919876543210"],
    ["098765-43210", "+919876543210"],
    ["+91 98765 43210", "+919876543210"],
    ["919876543210", "+919876543210"],
    ["0091 98765 43210", "+919876543210"],
    ["(0261) 2345678", "02612345678"],
    ["+1 (415) 555-0100", "+14155550100"],
    ["", ""],
    ["   ", ""],
  ])("%j -> %j", (input, out) => {
    expect(normalizePhone(input)).toBe(out);
  });
  it("every normalised Indian mobile matches the database check", () => {
    for (const p of ["98765 43210", "+91-98765-43210", "6000000000"]) expect(PHONE_PATTERN.test(normalizePhone(p))).toBe(true);
  });
});

describe("customerSchema", () => {
  const ok = (v: Partial<{ name: string; notes: string; phone: string }>) =>
    customerSchema.safeParse({ name: "Rani", notes: "", phone: "", ...v });
  const issues = (v: Partial<{ name: string; notes: string; phone: string }>) => {
    const r = ok(v);
    return r.success ? [] : r.error.issues.map((i) => `${i.path.join(".")}:${i.message}`);
  };

  it("trims, NFC-normalises and normalises the phone", () => {
    const decomposed = "Rani\u0301"; // i + combining acute
    const r = customerSchema.parse({ name: `  ${decomposed} `, notes: " note ", phone: "98765 43210" });
    expect(r).toEqual({ name: "Rani\u0301".normalize("NFC"), notes: "note", phone: "+919876543210" });
  });
  it("accepts Gujarati and Hindi names and an empty phone", () => {
    expect(ok({ name: "રાની પટેલ" }).success).toBe(true);
    expect(ok({ name: "रानी पटेल" }).success).toBe(true);
  });
  it.each([
    [{ name: "   " }, "name:customerNameRequired"],
    [{ name: "x".repeat(121) }, "name:customerNameTooLong"],
    [{ notes: "x".repeat(2001) }, "notes:notesTooLong"],
    [{ phone: "12345" }, "phone:phoneInvalid"],
    [{ phone: "98765abcde" }, "phone:phoneInvalid"],
  ])("%j -> %s", (input, expected) => {
    expect(issues(input)).toEqual([expected]);
  });
  it("every message is a Validation key", () => {
    const r = customerSchema.safeParse({ name: "", notes: "x".repeat(2001), phone: "1" });
    for (const i of r.success ? [] : r.error.issues) expect(Object.keys(en.Validation)).toContain(i.message);
  });
});

describe("search", () => {
  it("escapes LIKE wildcards and drops PostgREST's *", () => {
    expect(searchPattern("50%_off\\*")).toBe("%50\\%\\_off\\\\%");
  });
  it("is null for empty input and NFC-normalises", () => {
    expect(searchPattern("   ")).toBeNull();
    expect(searchPattern("Rani\u0301")).toBe(`%${"Rani\u0301".normalize("NFC")}%`);
  });
  it("phone digits need at least 3 digits", () => {
    expect(phoneDigits("98 76")).toBe("9876");
    expect(phoneDigits("Rani 12")).toBeNull();
  });
});
