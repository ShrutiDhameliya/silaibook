import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Membership } from "@/lib/auth";
import { searchPattern } from "@/lib/customers/schema";
import { APP_URL_SECONDS, signPaths } from "@/lib/media/signed-urls";
import { isGarment, type Garment } from "@/lib/measurements/garments";
import { readStoredValues, type MeasurementValues } from "@/lib/measurements/schema";
import { can } from "@/lib/permissions";
import { addDays, isStatus, type Status } from "./status";
import type { DueFilter } from "./schema";

// What pages receive. Owner-only data (amounts, link token, phone, shop
// language) lives under `owner`, which does not exist for staff. For staff the
// owner-only tables (order_amounts, payments, order_tokens, customer_contacts)
// are never queried. See data.test.ts.

export type OrderListItem = {
  id: string;
  status: Status;
  garment: string;
  dueDate: string;
  designVersion: number;
  customerName: string;
  thumbUrl: string | null;
};

export type OrderView = {
  id: string;
  status: Status;
  garment: string;
  notes: string | null;
  dueDate: string;
  createdAt: string;
  designVersion: number;
  customer: { id: string; name: string };
  measurement: { id: string; garment: Garment; values: MeasurementValues; createdAt: string } | null;
  photos: { id: string; type: "cloth" | "design"; url: string | null }[];
  voice: { id: string; url: string | null } | null;
  history: { status: Status; at: string }[];
  // Response for the current design version, and the latest change request.
  confirmation: { response: "confirmed" | "change_requested"; note: string | null; at: string } | null;
  lastChangeRequest: { version: number; note: string | null; at: string } | null;
  owner?: {
    total: number | null;
    paid: number;
    balance: number | null;
    linkUrl: string | null;
    phone: string | null;
    shopLocale: "en" | "hi" | "gu";
  };
};

export const ORDER_LIST_LIMIT = 50;

export type OrderFilters = { q: string; status: Status | null; due: DueFilter | null; garment: Garment | null; today: string };

type CustomerEmbed = { name: string } | { name: string }[] | null;
const embedName = (c: CustomerEmbed) => (Array.isArray(c) ? c[0]?.name : c?.name) ?? "";

export async function listOrders(db: SupabaseClient, m: Membership, f: OrderFilters): Promise<OrderListItem[]> {
  let query = db
    .from("orders")
    .select("id, status, garment_type, due_date, design_version, customer:customers!inner(name)")
    .eq("boutique_id", m.boutique.id)
    .order("due_date", { ascending: true })
    .limit(ORDER_LIST_LIMIT);
  const pattern = searchPattern(f.q);
  if (pattern) query = query.ilike("customer.name", pattern);
  if (f.status) query = query.eq("status", f.status);
  if (f.garment) query = query.eq("garment_type", f.garment);
  if (f.due === "overdue") query = query.lt("due_date", f.today).neq("status", "delivered");
  if (f.due === "today") query = query.eq("due_date", f.today);
  if (f.due === "week") query = query.gte("due_date", f.today).lte("due_date", addDays(f.today, 6));
  const { data, error } = await query;
  if (error) throw new Error("Could not load orders.");
  const rows = (data ?? []) as { id: string; status: string; garment_type: string; due_date: string; design_version: number; customer: CustomerEmbed }[];

  const ids = rows.map((r) => r.id);
  const firstPhoto = new Map<string, string>();
  if (ids.length) {
    const { data: media, error: e2 } = await db
      .from("order_media")
      .select("order_id, file_path, type, created_at")
      .eq("boutique_id", m.boutique.id)
      .in("order_id", ids)
      .neq("type", "voice")
      .order("created_at", { ascending: true });
    if (e2) throw new Error("Could not load photos.");
    for (const r of media ?? []) if (!firstPhoto.has(r.order_id as string)) firstPhoto.set(r.order_id as string, r.file_path as string);
  }
  const urls = await signPaths(db, [...firstPhoto.values()], APP_URL_SECONDS);

  return rows.map((r) => ({
    id: r.id,
    status: isStatus(r.status) ? r.status : "created",
    garment: r.garment_type,
    dueDate: r.due_date,
    designVersion: r.design_version,
    customerName: embedName(r.customer),
    thumbUrl: firstPhoto.has(r.id) ? (urls.get(firstPhoto.get(r.id)!) ?? null) : null,
  }));
}

export async function getOrder(db: SupabaseClient, m: Membership, id: string, opts: { origin: string }): Promise<OrderView | null> {
  const bid = m.boutique.id;
  const { data: o, error } = await db
    .from("orders")
    .select("id, status, garment_type, design_notes, due_date, design_version, created_at, measurement_id, customer:customers!inner(id, name)")
    .eq("boutique_id", bid)
    .eq("id", id)
    .maybeSingle();
  if (error) throw new Error("Could not load the order.");
  if (!o) return null;
  const customer = (Array.isArray(o.customer) ? o.customer[0] : o.customer) as { id: string; name: string };

  const [media, history, confirmations, measurement] = await Promise.all([
    db.from("order_media").select("id, type, file_path, created_at").eq("boutique_id", bid).eq("order_id", id).order("created_at", { ascending: true }),
    db.from("status_history").select("status, created_at").eq("boutique_id", bid).eq("order_id", id).order("created_at", { ascending: true }),
    db.from("confirmations").select("design_version, response, note, created_at").eq("boutique_id", bid).eq("order_id", id).order("design_version", { ascending: false }),
    o.measurement_id
      ? db.from("measurements").select("id, garment_type, values, created_at").eq("boutique_id", bid).eq("id", o.measurement_id).maybeSingle()
      : Promise.resolve({ data: null, error: null }),
  ]);
  if (media.error || history.error || confirmations.error || measurement.error) throw new Error("Could not load the order.");

  const mediaRows = (media.data ?? []) as { id: string; type: "cloth" | "design" | "voice"; file_path: string }[];
  const urls = await signPaths(db, mediaRows.map((r) => r.file_path), APP_URL_SECONDS);
  const voiceRow = mediaRows.find((r) => r.type === "voice");
  const conf = (confirmations.data ?? []) as { design_version: number; response: "confirmed" | "change_requested"; note: string | null; created_at: string }[];
  const current = conf.find((c) => c.design_version === o.design_version);
  const lastChange = conf.find((c) => c.response === "change_requested");
  const mrow = measurement.data as { id: string; garment_type: string; values: unknown; created_at: string } | null;

  const view: OrderView = {
    id: o.id as string,
    status: isStatus(o.status) ? o.status : "created",
    garment: o.garment_type as string,
    notes: (o.design_notes as string | null) ?? null,
    dueDate: o.due_date as string,
    createdAt: o.created_at as string,
    designVersion: o.design_version as number,
    customer: { id: customer.id, name: customer.name },
    measurement:
      mrow && isGarment(mrow.garment_type)
        ? { id: mrow.id, garment: mrow.garment_type, values: readStoredValues(mrow.garment_type, mrow.values), createdAt: mrow.created_at }
        : null,
    photos: mediaRows.filter((r) => r.type !== "voice").map((r) => ({ id: r.id, type: r.type as "cloth" | "design", url: urls.get(r.file_path) ?? null })),
    voice: voiceRow ? { id: voiceRow.id, url: urls.get(voiceRow.file_path) ?? null } : null,
    history: ((history.data ?? []) as { status: string; created_at: string }[]).filter((h) => isStatus(h.status)).map((h) => ({ status: h.status as Status, at: h.created_at })),
    confirmation: current ? { response: current.response, note: current.note, at: current.created_at } : null,
    lastChangeRequest: lastChange ? { version: lastChange.design_version, note: lastChange.note, at: lastChange.created_at } : null,
  };

  if (can(m.role, "order.viewAmounts")) {
    const [amounts, payments, token, contact, shop] = await Promise.all([
      db.from("order_amounts").select("total").eq("boutique_id", bid).eq("order_id", id).maybeSingle(),
      db.from("payments").select("amount").eq("boutique_id", bid).eq("order_id", id),
      db.from("order_tokens").select("token").eq("boutique_id", bid).eq("order_id", id).maybeSingle(),
      db.from("customer_contacts").select("phone").eq("boutique_id", bid).eq("customer_id", customer.id).maybeSingle(),
      db.from("boutiques").select("locale").eq("id", bid).maybeSingle(),
    ]);
    if (amounts.error || payments.error || token.error || contact.error || shop.error) throw new Error("Could not load order details.");
    const total = amounts.data ? Number(amounts.data.total) : null;
    const paid = ((payments.data ?? []) as { amount: number | string }[]).reduce((s, p) => s + Number(p.amount), 0);
    const loc = (shop.data?.locale as string | undefined) ?? "gu";
    view.owner = {
      total,
      paid,
      balance: total === null ? null : Math.max(0, total - paid),
      linkUrl: token.data?.token ? `${opts.origin}/o/${token.data.token as string}` : null,
      phone: (contact.data?.phone as string | undefined) ?? null,
      shopLocale: loc === "en" || loc === "hi" ? loc : "gu",
    };
  }
  return view;
}
