import type { Role } from "@/lib/auth";

// Blueprint routes. ownerOnly items are hidden from staff. Hiding is UX only:
// RLS and owner-only tables protect the data. Pages arrive in later phases.
export const NAV = [
  { href: "/app", label: "Today", ownerOnly: false },
  { href: "/app/orders", label: "Orders", ownerOnly: false },
  { href: "/app/customers", label: "Customers", ownerOnly: false },
  { href: "/app/calendar", label: "Calendar", ownerOnly: false },
  { href: "/app/appointments", label: "Appointments", ownerOnly: false },
  { href: "/app/reports", label: "Reports", ownerOnly: true },
  { href: "/app/settings", label: "Settings", ownerOnly: true },
] as const;

export function navFor(role: Role) {
  return NAV.filter((i) => role === "owner" || !i.ownerOnly).map(({ href, label }) => ({ href, label }));
}