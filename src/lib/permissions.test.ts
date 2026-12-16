import { describe, expect, it } from "vitest";
import { can, type Permission } from "./permissions";

const ownerOnly: Permission[] = [
  "customer.create",
  "customer.edit",
  "customer.delete",
  "customer.viewPhone",
  "measurement.create",
  "order.create",
  "order.edit",
  "order.viewAmounts",
  "order.share",
  "shop.editLocale",
  "shop.editSettings",
  "payment.record",
  "payment.void",
];
const everyone: Permission[] = ["customer.view", "measurement.view", "order.view", "order.updateStatus", "calendar.view"];

describe("role rules", () => {
  it.each(ownerOnly)("owner may %s, staff may not", (p) => {
    expect(can("owner", p)).toBe(true);
    expect(can("staff", p)).toBe(false);
  });
  it.each(everyone)("owner and staff may %s", (p) => {
    expect(can("owner", p)).toBe(true);
    expect(can("staff", p)).toBe(true);
  });
});
