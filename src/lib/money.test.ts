import { describe, expect, it } from "vitest";
import { MAX_PAISE, balanceOf, formatPaise, paidOf, paiseFromDb, paiseToDb, parseRupees } from "./money";

describe("parseRupees -> integer paise", () => {
  it.each([
    ["1500", 150000],
    ["1,500", 150000],
    ["₹ 1,500.5", 150050],
    ["1500.05", 150005],
    ["0.1", 10],
    ["9999999.99", MAX_PAISE],
    ["", null],
  ])("%j -> %j", (input, out) => expect(parseRupees(input)).toBe(out));
  it.each(["15.555", "-5", "abc", "12345678", "1.2.3"])("%j is invalid", (input) => expect(parseRupees(input)).toBeNaN());
  it("never produces float artefacts", () => {
    // 0.1 + 0.2 style inputs stay exact
    expect(parseRupees("0.29")).toBe(29);
    expect(parseRupees("1234567.89")).toBe(123456789);
    for (let r = 0; r < 1000; r += 7) for (const p of [0, 1, 10, 29, 99]) expect(parseRupees(`${r}.${String(p).padStart(2, "0")}`)).toBe(r * 100 + p);
  });
});

describe("database text <-> paise", () => {
  it.each([
    ["1500", 150000],
    ["1500.5", 150050],
    ["1500.50", 150050],
    ["0.01", 1],
    ["9999999.99", MAX_PAISE],
    ["-3.10", -310],
    ["", 0],
  ])("from %j", (text, p) => expect(paiseFromDb(text)).toBe(p));
  it("to text keeps two decimals", () => {
    expect(paiseToDb(150050)).toBe("1500.50");
    expect(paiseToDb(5)).toBe("0.05");
    expect(paiseToDb(0)).toBe("0.00");
    expect(() => paiseToDb(1.5)).toThrow();
    expect(() => paiseToDb(-1)).toThrow();
  });
  it("round-trips", () => {
    for (const p of [0, 1, 99, 100, 150050, MAX_PAISE]) expect(paiseFromDb(paiseToDb(p))).toBe(p);
  });
  it("rejects junk from the database", () => expect(() => paiseFromDb("12,00")).toThrow());
});

describe("balance", () => {
  it("total, paid, balance and overpaid", () => {
    expect(balanceOf(150000, 50000)).toEqual({ totalPaise: 150000, paidPaise: 50000, balancePaise: 100000, overpaidPaise: 0 });
    expect(balanceOf(100000, 100100)).toEqual({ totalPaise: 100000, paidPaise: 100100, balancePaise: 0, overpaidPaise: 100 });
  });
  it("voided payments do not count", () => {
    expect(paidOf([{ amountPaise: 50000, voidedAt: null }, { amountPaise: 20000, voidedAt: "2026-12-16T10:00:00Z" }, { amountPaise: 1, voidedAt: null }])).toBe(50001);
  });
});

describe("formatPaise", () => {
  it("uses Indian grouping and shows paise only when needed", () => {
    expect(formatPaise(15000050)).toBe("₹1,50,000.50");
    expect(formatPaise(150000)).toBe("₹1,500");
    expect(formatPaise(5)).toBe("₹0.05");
    expect(formatPaise(150000, "gu")).toBe("₹1,500");
    expect(formatPaise(150000, "hi")).toBe("₹1,500");
  });
});
