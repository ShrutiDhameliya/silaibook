// wa.me links with a prefilled message (no WhatsApp API in v1).
// With a phone: https://wa.me/919876543210?text=...  (digits only, no "+").
// Without one: https://wa.me/?text=... and the owner picks the contact.
export function waLink(phone: string | null | undefined, text: string): string {
  const digits = (phone ?? "").replace(/\D/g, "");
  const target = digits.length >= 8 && digits.length <= 15 ? digits : "";
  return `https://wa.me/${target}?text=${encodeURIComponent(text)}`;
}
