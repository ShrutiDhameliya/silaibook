import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Membership } from "@/lib/auth";
import { searchPattern } from "@/lib/customers/schema";
import { APP_URL_SECONDS, signPaths } from "@/lib/media/signed-urls";
import { isGarment, type Garment } from "@/lib/measurements/garments";
import { readStoredValues, type MeasurementValues } from "@/lib/measurements/schema";
import { balanceOf, paidOf, paiseFromDb } from "@/lib/money";
import { can } from "@/lib/permissions";
import { addDays, isStatus, type PaymentMethod, type Status } from "./status";
import type { DueFilter } from "./schema";

// What pages receive. Owner-only data (amounts, payments, link token, phone,
// UPI) lives under `owner`, which does not exist for staff. For staff the
// owner-only tables (order_amounts, payments, order_tokens, customer_contacts,
// boutiques) are never queried. Money is integer paise. See data.test.ts.

export type OrderListItem = {
  id: string;
  number: number;
  status: Status;
  garment: string;
  dueDate: string;
  designVersion: number;
  customerName: string;
  thumbUrl: string | null;
};

export type BoardItem = OrderListItem & {
  currentVersionConfirmed: boolean;
  owner?: { balancePaise: number | null };
};

export type Actor = "owner" | "staff" | "customer" | "design_changed" | "former_member";

export type PaymentView = {
  id: string;
  amountPaise: number;
  method: PaymentMethod;
  kind: "advance" | "payment";
  receivedAt: string;
  voidedAt: string | null;
};

export type OrderView = {
  id: string;
  number: number;
  status: Status;
  garment: string;
  notes: string | null;
  dueDate: string;
  trialDate: string | null;
  createdAt: string;
  designVersion: number;
  currentVersionConfirmed: boolean;
  customer: { id: string; name: string };
  measurement: { id: string; garment: Garment; values: MeasurementValues; createdAt: string } | null;
  photos: { id: string; type: "cloth" | "design"; url: string | null }[];
  voice: { id: string; url: string | null } | null;
  timeline: { status: Status; at: string; actor: Actor }[];
  // Response for the current design version, and the latest change request.
  confirmation: { response: "confirmed" | "change_requested"; note: string | null; at: string } | null;
  lastChangeRequest: { version: number; note: string | null; at: string } | null;
  owner?: {
    totalPaise: number | null;
    paidPaise: number;
    balancePaise: number | null;
    overpaidPaise: number;
    payments: PaymentView[];
    linkUrl: string | null;
    phone: string | null;
    shopLocale: "en" | "hi" | "gu";
    upiId: string | null;
  };
};

export const ORDER_LIST_LIMIT = 50;
export const BOARD_LIMIT = 300;

export type OrderFilters = { q: string; status: Status | null; due: DueFilter | null; garment: Garment | null; today: string };

type CustomerEmbed = { name: string } | { name: string }[] | null;
const embedName = (c: CustomerEmbed) => (Array.isArray(c) ? c[0]?.name : c?.name) ?? "";
type ListRow = { id: string; number: number; status: string; garment_type: string; due_date: string; design_version: number; customer: CustomerEmbed };
const LIST_SELECT = "id, number, status, garment_type, due_date, design_version, customer:customers!inner(name)";

async function thumbs(db: SupabaseClient, bid: string, ids: string[]) {
  const first = new Map<string, string>();
  if (ids.length) {
    const { data, error } = await db
      .from("order_media")
      .select("order_id, file_path, type, created_at")
      .eq("boutique_id", bid)
      .in("order_id", ids)
      .neq("type", "voice")
      .order("created_at", { ascending: true });
    if (error) throw new Error("Could not load photos.");
    for (const r of data ?? []) if (!first.has(r.order_id as string)) first.set(r.order_id as string, r.file_path as string);
  }
  const urls = await signPaths(db, [...first.values()], APP_URL_SECONDS);
  return (id: string) => (first.has(id) ? (urls.get(first.get(id)!) ?? null) : null);
}

const toItem = (r: ListRow, thumb: (id: string) => string | null): OrderListItem => ({
  id: r.id,
  number: r.number,
  status: isStatus(r.status) ? r.status : "created",
  garment: r.garment_type,
  dueDate: r.due_date,
  designVersion: r.design_version,
  customerName: embedName(r.customer),
  thumbUrl: thumb(r.id),
});

export async function listOrders(db: SupabaseClient, m: Membership, f: OrderFilters): Promise<OrderListItem[]> {
  let query = db.from("orders").select(LIST_SELECT).eq("boutique_id", m.boutique.id).order("due_date", { ascending: true }).limit(ORDER_LIST_LIMIT);
  const pattern = searchPattern(f.q);
  if (pattern) query = query.ilike("customer.name", pattern);
  if (f.status) query = query.eq("status", f.status);
  if (f.garment) query = query.eq("garment_type", f.garment);
  if (f.due === "overdue") query = query.lt("due_date", f.today).neq("status", "delivered");
  if (f.due === "today") query = query.eq("due_date", f.today);
  if (f.due === "week") query = query.gte("due_date", f.today).lte("due_date", addDays(f.today, 6));
  const { data, error } = await query;
  if (error) throw new Error("Could not load orders.");
  const rows = (data ?? []) as ListRow[];
  const thumb = await thumbs(db, m.boutique.id, rows.map((r) => r.id));
  return rows.map((r) => toItem(r, thumb));
}

// Board: every order not yet delivered, plus those delivered in the last 7 days.
export async function listBoard(db: SupabaseClient, m: Membership, f: { q: string; today: string }): Promise<BoardItem[]> {
  const bid = m.boutique.id;
  let query = db
    .from("orders")
    .select(`${LIST_SELECT}, updated_at`)
    .eq("boutique_id", bid)
    .or(`status.neq.delivered,updated_at.gte.${addDays(f.today, -7)}`)
    .order("due_date", { ascending: true })
    .limit(BOARD_LIMIT);
  const pattern = searchPattern(f.q);
  if (pattern) query = query.ilike("customer.name", pattern);
  const { data, error } = await query;
  if (error) throw new Error("Could not load orders.");
  const rows = (data ?? []) as ListRow[];
  const ids = rows.map((r) => r.id);

  const confirmed = new Set<string>();
  if (ids.length) {
    const { data: conf, error: e2 } = await db
      .from("confirmations")
      .select("order_id, design_version, response")
      .eq("boutique_id", bid)
      .in("order_id", ids)
      .eq("response", "confirmed");
    if (e2) throw new Error("Could not load confirmations.");
    const version = new Map(rows.map((r) => [r.id, r.design_version]));
    for (const c of conf ?? []) if (version.get(c.order_id as string) === c.design_version) confirmed.add(c.order_id as string);
  }

  let balances: Map<string, number | null> | null = null;
  if (can(m.role, "order.viewAmounts") && ids.length) {
    const [amounts, payments] = await Promise.all([
      db.from("order_amounts").select("order_id, total_text:total::text").eq("boutique_id", bid).in("order_id", ids),
      db.from("payments").select("order_id, amount_text:amount::text, voided_at").eq("boutique_id", bid).in("order_id", ids),
    ]);
    if (amounts.error || payments.error) throw new Error("Could not load amounts.");
    const paid = new Map<string, number>();
    for (const p of (payments.data ?? []) as { order_id: string; amount_text: string; voided_at: string | null }[]) {
      if (!p.voided_at) paid.set(p.order_id, (paid.get(p.order_id) ?? 0) + paiseFromDb(p.amount_text));
    }
    balances = new Map(ids.map((id) => [id, null]));
    for (const a of (amounts.data ?? []) as { order_id: string; total_text: string }[]) {
      balances.set(a.order_id, balanceOf(paiseFromDb(a.total_text), paid.get(a.order_id) ?? 0).balancePaise);
    }
  }

  const thumb = await thumbs(db, bid, ids);
  return rows.map((r) => {
    const item: BoardItem = { ...toItem(r, thumb), currentVersionConfirmed: confirmed.has(r.id) };
    if (balances) item.owner = { balancePaise: balances.get(r.id) ?? null };
    return item;
  });
}

const ACTORS: readonly Actor[] = ["owner", "staff", "customer", "design_changed", "former_member"];

export async function getOrder(db: SupabaseClient, m: Membership, id: string, opts: { origin: string }): Promise<OrderView | null> {
  const bid = m.boutique.id;
  const { data: o, error } = await db
    .from("orders")
    .select("id, number, status, garment_type, design_notes, due_date, trial_date, design_version, created_at, measurement_id, customer:customers!inner(id, name)")
    .eq("boutique_id", bid)
    .eq("id", id)
    .maybeSingle();
  if (error) throw new Error("Could not load the order.");
  if (!o) return null;
  const customer = (Array.isArray(o.customer) ? o.customer[0] : o.customer) as { id: string; name: string };

  const [media, timeline, confirmations, measurement] = await Promise.all([
    db.from("order_media").select("id, type, file_path, created_at").eq("boutique_id", bid).eq("order_id", id).order("created_at", { ascending: true }),
    db.rpc("order_timeline", { p_order_id: id }),
    db.from("confirmations").select("design_version, response, note, created_at").eq("boutique_id", bid).eq("order_id", id).order("design_version", { ascending: false }),
    o.measurement_id
      ? db.from("measurements").select("id, garment_type, values, created_at").eq("boutique_id", bid).eq("id", o.measurement_id).maybeSingle()
      : Promise.resolve({ data: null, error: null }),
  ]);
  if (media.error || timeline.error || confirmations.error || measurement.error) throw new Error("Could not load the order.");

  const mediaRows = (media.data ?? []) as { id: string; type: "cloth" | "design" | "voice"; file_path: string }[];
  const urls = await signPaths(db, mediaRows.map((r) => r.file_path), APP_URL_SECONDS);
  const voiceRow = mediaRows.find((r) => r.type === "voice");
  const conf = (confirmations.data ?? []) as { design_version: number; response: "confirmed" | "change_requested"; note: string | null; created_at: string }[];
  const current = conf.find((c) => c.design_version === o.design_version);
  const lastChange = conf.find((c) => c.response === "change_requested");
  const mrow = measurement.data as { id: string; garment_type: string; values: unknown; created_at: string } | null;

  const view: OrderView = {
    id: o.id as string,
    number: o.number as number,
    status: isStatus(o.status) ? o.status : "created",
    garment: o.garment_type as string,
    notes: (o.design_notes as string | null) ?? null,
    dueDate: o.due_date as string,
    trialDate: (o.trial_date as string | null) ?? null,
    createdAt: o.created_at as string,
    designVersion: o.design_version as number,
    currentVersionConfirmed: current?.response === "confirmed",
    customer: { id: customer.id, name: customer.name },
    measurement:
      mrow && isGarment(mrow.garment_type)
        ? { id: mrow.id, garment: mrow.garment_type, values: readStoredValues(mrow.garment_type, mrow.values), createdAt: mrow.created_at }
        : null,
    photos: mediaRows.filter((r) => r.type !== "voice").map((r) => ({ id: r.id, type: r.type as "cloth" | "design", url: urls.get(r.file_path) ?? null })),
    voice: voiceRow ? { id: voiceRow.id, url: urls.get(voiceRow.file_path) ?? null } : null,
    timeline: ((timeline.data ?? []) as { status: string; at: string; actor: string }[])
      .filter((h) => isStatus(h.status))
      .map((h) => ({ status: h.status as Status, at: h.at, actor: (ACTORS as readonly string[]).includes(h.actor) ? (h.actor as Actor) : "former_member" })),
    confirmation: current ? { response: current.response, note: current.note, at: current.created_at } : null,
    lastChangeRequest: lastChange ? { version: lastChange.design_version, note: lastChange.note, at: lastChange.created_at } : null,
  };

  if (can(m.role, "order.viewAmounts")) {
    const [amounts, payments, token, contact, shop] = await Promise.all([
      db.from("order_amounts").select("total_text:total::text").eq("boutique_id", bid).eq("order_id", id).maybeSingle(),
      db
        .from("payments")
        .select("id, amount_text:amount::text, method, kind, received_at, voided_at")
        .eq("boutique_id", bid)
        .eq("order_id", id)
        .order("received_at", { ascending: true }),
      db.from("order_tokens").select("token").eq("boutique_id", bid).eq("order_id", id).maybeSingle(),
      db.from("customer_contacts").select("phone").eq("boutique_id", bid).eq("customer_id", customer.id).maybeSingle(),
      db.from("boutiques").select("locale, upi_id").eq("id", bid).maybeSingle(),
    ]);
    if (amounts.error || payments.error || token.error || contact.error || shop.error) throw new Error("Could not load order details.");
    const pays: PaymentView[] = ((payments.data ?? []) as { id: string; amount_text: string; method: PaymentMethod; kind: "advance" | "payment"; received_at: string; voided_at: string | null }[]).map(
      (p) => ({ id: p.id, amountPaise: paiseFromDb(p.amount_text), method: p.method, kind: p.kind, receivedAt: p.received_at, voidedAt: p.voided_at }),
    );
    const totalPaise = amounts.data ? paiseFromDb(amounts.data.total_text as string) : null;
    const paid = paidOf(pays);
    const bal = totalPaise === null ? null : balanceOf(totalPaise, paid);
    const loc = (shop.data?.locale as string | undefined) ?? "gu";
    view.owner = {
      totalPaise,
      paidPaise: paid,
      balancePaise: bal?.balancePaise ?? null,
      overpaidPaise: bal?.overpaidPaise ?? 0,
      payments: pays,
      linkUrl: token.data?.token ? `${opts.origin}/o/${token.data.token as string}` : null,
      phone: (contact.data?.phone as string | undefined) ?? null,
      shopLocale: loc === "en" || loc === "hi" ? loc : "gu",
      upiId: (shop.data?.upi_id as string | null | undefined) ?? null,
    };
  }
  return view;
}

// Deliveries due on one day (not yet delivered), for the capacity warning.
export async function dayLoad(db: SupabaseClient, m: Membership, date: string, excludeOrderId?: string): Promise<{ count: number; capacity: number }> {
  let q = db.from("orders").select("id", { count: "exact", head: true }).eq("boutique_id", m.boutique.id).eq("due_date", date).neq("status", "delivered");
  if (excludeOrderId) q = q.neq("id", excludeOrderId);
  const [{ count, error }, shop] = await Promise.all([q, db.from("boutiques").select("daily_capacity").eq("id", m.boutique.id).maybeSingle()]);
  if (error || shop.error) throw new Error("Could not load the workload.");
  return { count: count ?? 0, capacity: (shop.data?.daily_capacity as number | undefined) ?? 5 };
}
