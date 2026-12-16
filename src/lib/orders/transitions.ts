import type { Status } from "./status";

// Mirror of app.valid_transition (migration 0005). The database trigger is the
// rule; this copy only decides which buttons to show. A SQL test compares
// every pair with the database (supabase/tests/status_payments.test.ts).
export const NEXT: Record<Status, readonly Status[]> = {
  created: ["confirmed"],
  confirmed: ["cutting"],
  cutting: ["stitching"],
  stitching: ["trial"],
  trial: ["ready", "stitching"],
  ready: ["delivered"],
  delivered: [],
};

export function canTransition(from: Status, to: Status): boolean {
  return NEXT[from].includes(to);
}

// "confirmed" is set only by the customer's response, never by a button.
export const MANUAL_TARGETS = ["cutting", "stitching", "trial", "ready", "delivered"] as const;
export type ManualTarget = (typeof MANUAL_TARGETS)[number];

export type StatusAction = { to: ManualTarget; enabled: boolean; reason?: "designNotConfirmed"; back?: boolean };

// Buttons for the current status. Cutting needs the current design version
// confirmed (the trigger checks the same). From "created" there is no button:
// the page says it is waiting for the customer.
export function statusActions(status: Status, currentVersionConfirmed: boolean): StatusAction[] {
  return NEXT[status]
    .filter((to): to is ManualTarget => (MANUAL_TARGETS as readonly string[]).includes(to))
    .map((to) => {
      if (to === "cutting" && !currentVersionConfirmed) return { to, enabled: false, reason: "designNotConfirmed" as const };
      return { to, enabled: true, back: status === "trial" && to === "stitching" };
    });
}
