import { describe, expect, it } from "vitest";
import en from "../../../messages/en.json";
import { settingsSchema } from "../settings/schema";
import { recordPaymentSchema } from "./schema";

const NOW = Date.parse("2026-12-16T10:00:00+05:30");
const parse = (v: Record<string, string>) => recordPaymentSchema(NOW).safeParse({ amount: "", method: "cash", receivedAt: "", allowOverpay: "", ...v });
const issues = (v: Record<string, string>) => {
  const r = parse(v);
  return r.success ? [] : r.error.issues.map((i) => `${i.path.join(".")}:${i.message}`);
};

describe("recordPaymentSchema", () => {
  it("paise, method, India time, overpay flag", () => {
    expect(parse({ amount: "1,000.50", method: "upi", receivedAt: "2026-12-16T09:30", allowOverpay: "on" }).data).toEqual({
      amount: 100050,
      method: "upi",
      receivedAt: "2026-12-16T09:30:00+05:30",
      allowOverpay: true,
    });
    expect(parse({ amount: "10" }).data).toMatchObject({ receivedAt: null, allowOverpay: false });
  });
  it.each([
    [{ amount: "" }, "amount:amountRequired"],
    [{ amount: "0" }, "amount:amountRequired"],
    [{ amount: "1.005" }, "amount:moneyInvalid"],
    [{ amount: "10", method: "cheque" }, "method:methodRequired"],
    [{ amount: "10", receivedAt: "2026-12-16T11:00" }, "receivedAt:paymentInFuture"],
    [{ amount: "10", receivedAt: "16/12/2026" }, "receivedAt:dateInvalid"],
  ])("%j -> %s", (v, expected) => expect(issues(v)).toContain(expected));
  it("every message is a Validation key", () => {
    for (const i of issues({ amount: "x", method: "x", receivedAt: "x" })) expect(Object.keys(en.Validation)).toContain(i.split(":")[1]);
  });
});

describe("settingsSchema", () => {
  const base = { upiId: "", dailyCapacity: "5", locale: "gu" };
  it("normalises the UPI ID and allows clearing it", () => {
    expect(settingsSchema.parse({ ...base, upiId: " ShopA@OKAXIS " })).toEqual({ upiId: "shopa@okaxis", dailyCapacity: 5, locale: "gu" });
    expect(settingsSchema.parse(base).upiId).toBeNull();
  });
  it.each(["shopa", "@okaxis", "a@b", "shop a@okaxis", "shop@ok-axis", "x".repeat(256) + "@okaxis"])("refuses UPI ID %j", (upiId) => {
    const r = settingsSchema.safeParse({ ...base, upiId });
    expect(r.success ? [] : r.error.issues.map((i) => i.message)).toEqual(["upiIdInvalid"]);
  });
  it.each(["0", "201", "abc", "", "1.5"])("refuses capacity %j", (dailyCapacity) => {
    expect(settingsSchema.safeParse({ ...base, dailyCapacity }).success).toBe(false);
  });
});
