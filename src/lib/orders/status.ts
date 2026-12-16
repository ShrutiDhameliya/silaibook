// Order statuses in workflow order (decisions.md, allowed transitions).
export const STATUSES = ["created", "confirmed", "cutting", "stitching", "trial", "ready", "delivered"] as const;
export type Status = (typeof STATUSES)[number];

export const isStatus = (v: unknown): v is Status => typeof v === "string" && (STATUSES as readonly string[]).includes(v);

// Work has started: a design change now needs a warning (decision 4).
export const workStarted = (s: Status) => STATUSES.indexOf(s) >= STATUSES.indexOf("cutting");

export const PAYMENT_METHODS = ["cash", "upi", "card", "other"] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

// YYYY-MM-DD "today" in India, for due dates. Call at request time only.
export function todayInIndia(now: Date): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

// A YYYY-MM-DD date as a Date at noon UTC, so formatting it in Asia/Kolkata
// (or any zone within ±12h) shows the same calendar day.
export function dateOnly(isoDate: string): Date {
  return new Date(`${isoDate}T12:00:00Z`);
}

export function addDays(isoDate: string, days: number): string {
  const d = new Date(`${isoDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
