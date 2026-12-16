// Money in the app is integer paise (₹1 = 100 paise). Never floats.
// The database stores numeric(12,2) rupees; PostgREST returns numeric as a JSON
// number (a float), so reads select `amount::text` and writes send text.

export const MAX_PAISE = 999_999_999; // ₹9,999,999.99, the largest numeric(12,2) we accept

// What people type: "1500", "1,500", "₹ 1,500.5", "1500.50".
// null = empty, NaN = not a valid amount. Uses only string and integer maths.
export function parseRupees(input: string): number | null {
  const t = input.replace(/[₹,\s]/g, "");
  if (t === "") return null;
  const m = /^(\d{1,7})(?:\.(\d{1,2}))?$/.exec(t);
  if (!m) return NaN;
  return Number.parseInt(m[1], 10) * 100 + Number.parseInt((m[2] ?? "").padEnd(2, "0") || "0", 10);
}

// From the database text form: "1500", "1500.5", "1500.50", "-3.10".
export function paiseFromDb(text: string | null | undefined): number {
  if (text === null || text === undefined || text === "") return 0;
  const m = /^(-)?(\d+)(?:\.(\d{1,2})\d*)?$/.exec(String(text).trim());
  if (!m) throw new Error("Invalid amount from the database");
  const p = Number.parseInt(m[2], 10) * 100 + Number.parseInt((m[3] ?? "").padEnd(2, "0") || "0", 10);
  return m[1] ? -p : p;
}

// To the database text form, e.g. 150050 -> "1500.50".
export function paiseToDb(paise: number): string {
  if (!Number.isSafeInteger(paise) || paise < 0) throw new Error("Invalid paise");
  return `${Math.trunc(paise / 100)}.${String(paise % 100).padStart(2, "0")}`;
}

// Display: ₹1,50,000.50 (Indian grouping). The integer rupee part is formatted
// by Intl (exact for integers); the paise are appended as two digits.
export function formatPaise(paise: number, locale = "en-IN"): string {
  const neg = paise < 0;
  const abs = Math.abs(paise);
  // App locales are "en" | "hi" | "gu"; a full tag like "en-IN" is used as is.
  const tag = locale.includes("-") ? locale : `${locale}-IN`;
  const rupees = new Intl.NumberFormat(tag, { maximumFractionDigits: 0, numberingSystem: "latn" }).format(
    Math.trunc(abs / 100),
  );
  const p = abs % 100;
  return `${neg ? "-" : ""}₹${rupees}${p ? `.${String(p).padStart(2, "0")}` : ""}`;
}

export type Balance = { totalPaise: number; paidPaise: number; balancePaise: number; overpaidPaise: number };

// Balance never goes below 0; an overpayment is reported separately.
export function balanceOf(totalPaise: number, paidPaise: number): Balance {
  const diff = totalPaise - paidPaise;
  return { totalPaise, paidPaise, balancePaise: Math.max(0, diff), overpaidPaise: Math.max(0, -diff) };
}

// Sum of payments that are not voided.
export function paidOf(payments: { amountPaise: number; voidedAt: string | null }[]): number {
  return payments.reduce((s, p) => (p.voidedAt ? s : s + p.amountPaise), 0);
}
