import type { Role } from "@/lib/auth";

// Role rules for the UI and server actions. RLS enforces the same rules in the
// database; these decide what to show and what an action may attempt.
const OWNER_ONLY = [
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
] as const;

export type Permission =
  | (typeof OWNER_ONLY)[number]
  | "customer.view"
  | "measurement.view"
  | "order.view"
  | "order.updateStatus"
  | "calendar.view";

export function can(role: Role, permission: Permission): boolean {
  if (role === "owner") return true;
  return !(OWNER_ONLY as readonly string[]).includes(permission);
}
