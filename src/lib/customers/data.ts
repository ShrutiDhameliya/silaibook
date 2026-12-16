import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Membership } from "@/lib/auth";
import { can } from "@/lib/permissions";
import { phoneDigits, searchPattern } from "./schema";

// What pages receive. `phone` exists only for the owner: for staff the key is
// absent, and customer_contacts is never queried (see data.test.ts).
export type CustomerView = {
  id: string;
  name: string;
  notes: string | null;
  updatedAt: string;
  phone?: string | null;
};

type CustomerRow = { id: string; name: string; notes: string | null; updated_at: string };

export const LIST_LIMIT = 50;

function toView(row: CustomerRow, phone: string | null | undefined, m: Membership): CustomerView {
  const view: CustomerView = { id: row.id, name: row.name, notes: row.notes, updatedAt: row.updated_at };
  if (can(m.role, "customer.viewPhone")) view.phone = phone ?? null;
  return view;
}

async function phonesFor(db: SupabaseClient, m: Membership, ids: string[]) {
  const map = new Map<string, string>();
  if (!can(m.role, "customer.viewPhone") || ids.length === 0) return map;
  const { data, error } = await db
    .from("customer_contacts")
    .select("customer_id, phone")
    .eq("boutique_id", m.boutique.id)
    .in("customer_id", ids);
  if (error) throw new Error("Could not load phone numbers.");
  for (const r of data ?? []) map.set(r.customer_id as string, r.phone as string);
  return map;
}

// Search by name (everyone) and by phone digits (owner only). Max LIST_LIMIT.
export async function listCustomers(db: SupabaseClient, m: Membership, q: string): Promise<CustomerView[]> {
  const pattern = searchPattern(q);
  let query = db
    .from("customers")
    .select("id, name, notes, updated_at")
    .eq("boutique_id", m.boutique.id)
    .order("name", { ascending: true })
    .limit(LIST_LIMIT);
  if (pattern) query = query.ilike("name", pattern);
  const { data, error } = await query;
  if (error) throw new Error("Could not load customers.");
  const rows = (data ?? []) as CustomerRow[];

  const digits = phoneDigits(q);
  if (pattern && digits && can(m.role, "customer.viewPhone")) {
    const { data: hits, error: e2 } = await db
      .from("customer_contacts")
      .select("customer_id")
      .eq("boutique_id", m.boutique.id)
      .like("phone", `%${digits}%`)
      .limit(LIST_LIMIT);
    if (e2) throw new Error("Could not search phone numbers.");
    const known = new Set(rows.map((r) => r.id));
    const extra = (hits ?? []).map((h) => h.customer_id as string).filter((id) => !known.has(id));
    if (extra.length) {
      const { data: more, error: e3 } = await db
        .from("customers")
        .select("id, name, notes, updated_at")
        .eq("boutique_id", m.boutique.id)
        .in("id", extra);
      if (e3) throw new Error("Could not load customers.");
      rows.push(...((more ?? []) as CustomerRow[]));
      rows.sort((a, b) => a.name.localeCompare(b.name));
      rows.splice(LIST_LIMIT);
    }
  }

  const phones = await phonesFor(db, m, rows.map((r) => r.id));
  return rows.map((r) => toView(r, phones.get(r.id), m));
}

export async function getCustomer(db: SupabaseClient, m: Membership, id: string): Promise<CustomerView | null> {
  const { data, error } = await db
    .from("customers")
    .select("id, name, notes, updated_at")
    .eq("boutique_id", m.boutique.id)
    .eq("id", id)
    .maybeSingle();
  if (error) throw new Error("Could not load the customer.");
  if (!data) return null;
  const phones = await phonesFor(db, m, [id]);
  return toView(data as CustomerRow, phones.get(id), m);
}
