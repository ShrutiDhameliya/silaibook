import { describe, expect, it } from "vitest";
import { UPI_ID_RE, upiLink, upiPayeeName, urlEncode } from "./upi";

// The same cases are compared with the SQL builder in
// supabase/tests/status_payments.test.ts. Real UPI apps must be tested by hand.
describe("upiLink", () => {
  it("builds pa, pn, am, tn, cu", () => {
    expect(upiLink({ upiId: "shopa@okaxis", shopName: "Shop A", slug: "shop-a", amountPaise: 100050, orderNumber: 23 })).toBe(
      "upi://pay?pa=shopa@okaxis&pn=Shop%20A&am=1000.50&tn=Order%20%2323&cu=INR",
    );
  });
  it("non-ASCII shop names use the slug as payee name", () => {
    expect(upiLink({ upiId: "rani@ybl", shopName: "રાની બુટિક", slug: "rani-boutique", amountPaise: 99950, orderNumber: 4 })).toBe(
      "upi://pay?pa=rani@ybl&pn=rani-boutique&am=999.50&tn=Order%20%234&cu=INR",
    );
  });
  it("no link without a valid UPI ID or without anything due", () => {
    expect(upiLink({ upiId: null, shopName: "A", slug: "a", amountPaise: 100, orderNumber: 1 })).toBeNull();
    expect(upiLink({ upiId: "bad", shopName: "A", slug: "a", amountPaise: 100, orderNumber: 1 })).toBeNull();
    expect(upiLink({ upiId: "a@b1", shopName: "A", slug: "a", amountPaise: 0, orderNumber: 1 })).toBeNull();
  });
});

describe("encoding", () => {
  it("encodes everything but unreserved characters, as UTF-8", () => {
    expect(urlEncode("Rani's & Co. (1)!*")).toBe("Rani%27s%20%26%20Co.%20%281%29%21%2A");
    expect(urlEncode("રા")).toBe("%E0%AA%B0%E0%AA%BE");
  });
  it("payee name rule", () => {
    expect(upiPayeeName("Rani's Boutique & Co.", "x")).toBe("Rani's Boutique & Co.");
    expect(upiPayeeName("रानी", "rani")).toBe("rani");
  });
  it("UPI ID rule matches the database (max 255 before @)", () => {
    expect(UPI_ID_RE.test("a".repeat(255) + "@okaxis")).toBe(true);
    expect(UPI_ID_RE.test("a".repeat(256) + "@okaxis")).toBe(false);
  });
});
