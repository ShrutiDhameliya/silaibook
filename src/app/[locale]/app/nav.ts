import type { Role } from "@/lib/auth";

// Blueprint routes. ownerOnly items are hidden from staff. Hiding is UX only:
// RLS and owner-only tables protect the data. Pages arrive in later phases.
// `key` is the message key under App.nav.
export const NAV = [
  { href: "/app", key: "today", ownerOnly: false },
  { href: "/app/orders", key: "orders", ownerOnly: false },
  { href: "/app/customers", key: "customers", ownerOnly: false },
  { href: "/app/calendar", key: "calendar", ownerOnly: false },
  { href: "/app/appointments", key: "appointments", ownerOnly: false },
  { href: "/app/reports", key: "reports", ownerOnly: true },
  { href: "/app/settings", key: "settings", ownerOnly: true },
] as const;

export type NavKey = (typeof NAV)[number]["key"];

export function navFor(role: Role) {
  return NAV.filter((i) => role === "owner" || !i.ownerOnly).map(({ href, key }) => ({ href, key }));
}
