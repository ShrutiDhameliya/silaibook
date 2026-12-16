"use server";

import { io } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { getMembership, type Membership } from "@/lib/auth";
import { listCustomers } from "@/lib/customers/data";
import { customerSchema } from "@/lib/customers/schema";
import { listMeasurements } from "@/lib/measurements/data";
import { isGarment } from "@/lib/measurements/garments";
import { measurementSchema } from "@/lib/measurements/schema";
import { can, type Permission } from "@/lib/permissions";
import { createClient } from "@/lib/supabase/server";
import type { ValidationKey } from "@/lib/validation/boutique";
import { paiseToDb } from "@/lib/money";
import { dayLoad } from "./data";
import { createOrderSchema, mediaItemSchema, updateOrderSchema } from "./schema";
import { todayInIndia } from "./status";
import { MANUAL_TARGETS } from "./transitions";
import { UUID_RE, pathBelongsTo } from "./upload-rules";

// Message keys under Orders.errors and Validation. Actions never translate.
export type OrderErrorKey = "forbidden" | "notFound" | "mediaInvalid" | "mediaMissing" | "invalid" | "duplicate" | "generic";
export type OrderFormState = { error?: OrderErrorKey; fieldErrors?: Record<string, ValidationKey> };

// Server Actions are public endpoints: re-check the session and the role here.
async function authorize(permission: Permission): Promise<Membership | null> {
  await io(); // session read follows (see src/lib/auth.ts)
  const m = await getMembership();
  if (!m) redirect("/login");
  return can(m.role, permission) ? m : null;
}

function fieldErrors(error: z.ZodError): Record<string, ValidationKey> {
  const out: Record<string, ValidationKey> = {};
  for (const i of error.issues) out[i.path.join(".") || "_form"] ??= i.message as ValidationKey;
  return out;
}

function mapDbError(e: { code?: string; message?: string }): OrderFormState {
  switch (e.code) {
    case "42501":
      return { error: "forbidden" };
    case "P0002":
      return { error: e.message?.includes("file") ? "mediaMissing" : "notFound" };
    case "22023":
      return { error: "mediaInvalid" };
    case "23503":
      return { error: "notFound" };
    case "23505":
      return { error: "duplicate" };
    case "23514":
      return { error: "invalid" };
    default:
      console.error("order action failed", { code: e.code, message: e.message });
      return { error: "generic" };
  }
}

const isUuid = (v: unknown): v is string => typeof v === "string" && UUID_RE.test(v);

// ---------------------------------------------------------------------------
// Create and edit
// ---------------------------------------------------------------------------

// The wizard sends one JSON payload (field "payload").
export async function createOrder(_prev: OrderFormState, formData: FormData): Promise<OrderFormState> {
  const m = await authorize("order.create");
  if (!m) return { error: "forbidden" };
  let raw: unknown;
  try {
    raw = JSON.parse(String(formData.get("payload") ?? ""));
  } catch {
    return { error: "invalid" };
  }
  const parsed = createOrderSchema(todayInIndia(new Date())).safeParse(raw);
  if (!parsed.success) return { fieldErrors: fieldErrors(parsed.error) };
  const v = parsed.data;
  if (!v.media.every((x) => pathBelongsTo(x.path, m.boutique.id, v.id))) return { error: "mediaInvalid" };

  const db = await createClient();
  // Money goes to the database as text built from integer paise (no floats).
  const { error } = await db.rpc("create_order", {
    p_id: v.id,
    p_customer_id: v.customerId,
    p_garment_type: v.garment,
    p_measurement_id: v.measurementId,
    p_design_notes: v.notes || null,
    p_due_date: v.dueDate,
    p_total: paiseToDb(v.total),
    p_advance: paiseToDb(v.advance),
    p_advance_method: v.advance > 0 ? v.method : null,
    p_media: v.media,
  });
  if (error) return mapDbError(error);
  if (v.trialDate) {
    // Separate update (create_order of 0009 has no trial date). If it fails the
    // order still exists; the owner can set the trial date on the edit page.
    const { error: e2 } = await db.from("orders").update({ trial_date: v.trialDate }).eq("id", v.id).eq("boutique_id", m.boutique.id);
    if (e2) console.error("could not set trial date", { code: e2.code });
  }
  redirect(`/app/orders/${v.id}?created=1`);
}

export async function updateOrder(
  id: string,
  current: { dueDate: string; trialDate: string | null },
  _prev: OrderFormState,
  formData: FormData,
): Promise<OrderFormState> {
  const m = await authorize("order.edit");
  if (!m) return { error: "forbidden" };
  if (!isUuid(id)) return { error: "notFound" };
  const mid = String(formData.get("measurementId") ?? "");
  const parsed = updateOrderSchema(todayInIndia(new Date()), current).safeParse({
    garment: String(formData.get("garment") ?? ""),
    measurementId: mid === "" ? null : mid,
    notes: String(formData.get("notes") ?? ""),
    dueDate: String(formData.get("dueDate") ?? ""),
    trialDate: String(formData.get("trialDate") ?? ""),
    total: String(formData.get("total") ?? ""),
  });
  if (!parsed.success) return { fieldErrors: fieldErrors(parsed.error) };
  const v = parsed.data;
  const db = await createClient();
  const { error } = await db.rpc("update_order", {
    p_id: id,
    p_garment_type: v.garment,
    p_measurement_id: v.measurementId,
    p_design_notes: v.notes || null,
    p_due_date: v.dueDate,
    p_total: paiseToDb(v.total),
  });
  if (error) return mapDbError(error);
  if (v.trialDate !== current.trialDate) {
    const { error: e2 } = await db.from("orders").update({ trial_date: v.trialDate }).eq("id", id).eq("boutique_id", m.boutique.id);
    if (e2) return mapDbError(e2);
  }
  redirect(`/app/orders/${id}`);
}

// ---------------------------------------------------------------------------
// Status (owner and staff). Only through update_order_status(); the database
// trigger decides which transitions are allowed. "confirmed" is never accepted.
// ---------------------------------------------------------------------------
export type StatusErrorKey = "forbidden" | "notFound" | "designNotConfirmed" | "staleStatus" | "generic";

export async function changeStatus(orderId: string, to: string): Promise<{ ok: true } | { ok: false; error: StatusErrorKey }> {
  const m = await authorize("order.updateStatus");
  if (!m) return { ok: false, error: "forbidden" };
  const target = z.enum(MANUAL_TARGETS).safeParse(to);
  if (!isUuid(orderId) || !target.success) return { ok: false, error: "staleStatus" };
  const db = await createClient();
  const { error } = await db.rpc("update_order_status", { p_order_id: orderId, p_status: target.data });
  if (!error) return { ok: true };
  if (error.code === "P0002") return { ok: false, error: "notFound" };
  if (error.code === "42501") return { ok: false, error: "forbidden" };
  if (error.code === "23514" && /not confirmed/i.test(error.message)) return { ok: false, error: "designNotConfirmed" };
  if (error.code === "23514") return { ok: false, error: "staleStatus" };
  console.error("changeStatus failed", { code: error.code });
  return { ok: false, error: "generic" };
}

// Capacity warning in the wizard and the edit page (owner only).
export async function deliveriesOnDay(date: string, excludeOrderId?: string): Promise<{ count: number; capacity: number } | null> {
  const m = await authorize("order.create");
  if (!m || !/^\d{4}-\d{2}-\d{2}$/.test(String(date))) return null;
  if (excludeOrderId !== undefined && !isUuid(excludeOrderId)) return null;
  return dayLoad(await createClient(), m, date, excludeOrderId);
}

export type MediaResult = { ok: true; id: string } | { ok: false; error: OrderErrorKey };

// Attaches an uploaded file to an existing order (edit page).
export async function addOrderMedia(orderId: string, type: string, path: string): Promise<MediaResult> {
  const m = await authorize("order.edit");
  if (!m) return { ok: false, error: "forbidden" };
  const item = mediaItemSchema.safeParse({ type, path });
  if (!isUuid(orderId) || !item.success || !pathBelongsTo(item.data.path, m.boutique.id, orderId)) return { ok: false, error: "mediaInvalid" };
  const db = await createClient();
  const { data, error } = await db.rpc("add_order_media", { p_order_id: orderId, p_type: item.data.type, p_path: item.data.path });
  if (error) {
    const e = mapDbError(error);
    return { ok: false, error: e.error ?? "generic" };
  }
  return { ok: true, id: data as string };
}

export async function removeOrderMedia(mediaId: string): Promise<{ ok: boolean; error?: OrderErrorKey }> {
  const m = await authorize("order.edit");
  if (!m) return { ok: false, error: "forbidden" };
  if (!isUuid(mediaId)) return { ok: false, error: "notFound" };
  const db = await createClient();
  const { data: path, error } = await db.rpc("remove_order_media", { p_media_id: mediaId });
  if (error) return { ok: false, error: mapDbError(error).error ?? "generic" };
  // The row is gone (design version bumped). Delete the file; a failure only
  // leaves an orphan file, which the Phase 7 cleanup removes.
  const { error: e2 } = await db.storage.from("order-media").remove([path as string]);
  if (e2) console.error("could not delete media file", { message: e2.message });
  return { ok: true };
}

// Deletes files uploaded in the wizard but not attached to an order yet.
export async function discardUpload(path: string): Promise<{ ok: boolean }> {
  const m = await authorize("order.create");
  if (!m) return { ok: false };
  const item = mediaItemSchema.shape.path.safeParse(path);
  if (!item.success || !item.data.startsWith(`${m.boutique.id}/`)) return { ok: false };
  const db = await createClient();
  const { data: attached } = await db.from("order_media").select("id").eq("file_path", item.data).maybeSingle();
  if (attached) return { ok: false }; // never delete files that belong to an order
  const { error } = await db.storage.from("order-media").remove([item.data]);
  return { ok: !error };
}

export async function setShopLocale(locale: string): Promise<{ ok: boolean }> {
  const m = await authorize("shop.editLocale");
  if (!m) return { ok: false };
  const v = z.enum(["en", "hi", "gu"]).safeParse(locale);
  if (!v.success) return { ok: false };
  const db = await createClient();
  const { error } = await db.from("boutiques").update({ locale: v.data }).eq("id", m.boutique.id);
  return { ok: !error };
}

// ---------------------------------------------------------------------------
// Wizard helpers (owner only)
// ---------------------------------------------------------------------------

export type CustomerOption = { id: string; name: string; phone: string | null };

export async function searchCustomersForOrder(q: string): Promise<CustomerOption[]> {
  const m = await authorize("order.create");
  if (!m) return [];
  const list = await listCustomers(await createClient(), m, String(q ?? "").slice(0, 100));
  return list.slice(0, 20).map((c) => ({ id: c.id, name: c.name, phone: c.phone ?? null }));
}

export type LatestMeasurement = { id: string; garment: string; createdAt: string; values: Record<string, unknown> };

export async function latestMeasurementsForOrder(customerId: string): Promise<LatestMeasurement[]> {
  const m = await authorize("order.create");
  if (!m || !isUuid(customerId)) return [];
  const groups = await listMeasurements(await createClient(), m, customerId);
  return groups.map((g) => ({ id: g.latest.id, garment: g.garment, createdAt: g.latest.createdAt, values: g.latest.values as Record<string, unknown> }));
}

export type QuickResult = { ok: true; id: string; name?: string } | { ok: false; error?: OrderErrorKey; fieldErrors?: Record<string, ValidationKey> };

export async function quickCreateCustomer(name: string, phone: string): Promise<QuickResult> {
  const m = await authorize("customer.create");
  if (!m) return { ok: false, error: "forbidden" };
  const parsed = customerSchema.safeParse({ name: String(name ?? ""), notes: "", phone: String(phone ?? "") });
  if (!parsed.success) return { ok: false, fieldErrors: fieldErrors(parsed.error) };
  const db = await createClient();
  const { data, error } = await db.rpc("create_customer", { p_name: parsed.data.name, p_notes: null, p_phone: parsed.data.phone || null });
  if (error) {
    if (error.code === "23505" && error.message.includes("customer_contacts_boutique_id_phone_key")) {
      return { ok: false, fieldErrors: { phone: "phoneTaken" } };
    }
    return { ok: false, error: mapDbError(error).error };
  }
  return { ok: true, id: data as string, name: parsed.data.name };
}

export async function quickCreateMeasurement(customerId: string, garment: string, values: Record<string, unknown>): Promise<QuickResult> {
  const m = await authorize("measurement.create");
  if (!m) return { ok: false, error: "forbidden" };
  if (!isUuid(customerId) || !isGarment(garment)) return { ok: false, error: "notFound" };
  const parsed = measurementSchema(garment).safeParse(values);
  if (!parsed.success) return { ok: false, fieldErrors: fieldErrors(parsed.error) };
  const db = await createClient();
  const { data, error } = await db
    .from("measurements")
    .insert({ boutique_id: m.boutique.id, customer_id: customerId, garment_type: garment, values: parsed.data })
    .select("id")
    .single();
  if (error) return { ok: false, error: mapDbError(error).error };
  return { ok: true, id: data.id as string };
}
