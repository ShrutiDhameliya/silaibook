import { paiseToDb } from "./money";

// UPI deep link: upi://pay?pa=<id>&pn=<name>&am=<amount>&tn=<note>&cu=INR
// Same rules as app.upi_link in migration 0010; a SQL test compares the two.
// Real UPI apps (Google Pay, PhonePe, Paytm, BHIM) must be tested by hand:
// some refuse prefilled amounts for personal UPI IDs.

// Same check as public.boutiques.upi_id (as fixed in 0010: {2,255}, the
// Postgres regex repeat limit).
export const UPI_ID_RE = /^[A-Za-z0-9._-]{2,255}@[A-Za-z0-9]{2,64}$/;

// Percent-encodes UTF-8 bytes; keeps only RFC 3986 unreserved characters.
// Unlike encodeURIComponent, it also encodes ! ' ( ) *.
export function urlEncode(text: string): string {
  let out = "";
  for (const byte of new TextEncoder().encode(text)) {
    const c = String.fromCharCode(byte);
    out += /[A-Za-z0-9\-._~]/.test(c) ? c : `%${byte.toString(16).toUpperCase().padStart(2, "0")}`;
  }
  return out;
}

// pn: several UPI apps mangle non-ASCII payee names, so a shop name that is
// not plain ASCII falls back to the shop's booking slug (always ASCII).
export function upiPayeeName(name: string, slug: string): string {
  return /^[A-Za-z0-9 .&'-]{1,60}$/.test(name) ? name : slug;
}

export function upiLink(p: { upiId: string | null; shopName: string; slug: string; amountPaise: number; orderNumber: number }): string | null {
  if (!p.upiId || !UPI_ID_RE.test(p.upiId) || p.amountPaise <= 0) return null;
  // pa is not encoded: [A-Za-z0-9._-] and one "@" are allowed in a URL query,
  // and some UPI apps reject "%40".
  return (
    `upi://pay?pa=${p.upiId}` +
    `&pn=${urlEncode(upiPayeeName(p.shopName, p.slug))}` +
    `&am=${paiseToDb(p.amountPaise)}` +
    `&tn=${urlEncode(`Order #${p.orderNumber}`)}` +
    `&cu=INR`
  );
}
