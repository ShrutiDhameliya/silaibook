"use server";

import { io } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { getMembership, type Membership } from "@/lib/auth";
import { paiseToDb } from "@/lib/money";
import { UUID_RE } from "@/lib/orders/upload-rules";
import { can, type Permission } from "@/lib/permissions";
import { createClient } from "@/lib/supabase/server";
import type { ValidationKey } from "@/lib/validation/boutique";
import { recordPaymentSchema } from "./schema";

// Owner only. Message keys under Payments.errors and Validation.
export type PaymentErrorKey = "forbidden" | "notFound" | "needsOverpayConfirm" | "alreadyVoided" | "invalid" | "generic";
export type PaymentFormState = { ok?: boolean; error?: PaymentErrorKey; fieldErrors?: Record<string, ValidationKey> };

async function authorize(permission: Permission): Promise<Membership | null> {
  await io(); // session read follows (see src/lib/auth.ts)
  const m = await getMembership();
  if (!m) redirect("/login");
  return can(m.role, permission) ? m : null;
}

export async function recordPayment(orderId: string, _prev: PaymentFormState, formData: FormData): Promise<PaymentFormState> {
  const m = await authorize("payment.record");
  if (!m) return { error: "forbidden" };
  if (!UUID_RE.test(orderId)) return { error: "notFound" };
  const parsed = recordPaymentSchema(Date.now()).safeParse({
    amount: String(formData.get("amount") ?? ""),
    method: String(formData.get("method") ?? ""),
    receivedAt: String(formData.get("receivedAt") ?? ""),
    allowOverpay: formData.get("allowOverpay") === "on" ? "on" : "",
  });
  if (!parsed.success) {
    const fe: Record<string, ValidationKey> = {};
    for (const i of parsed.error.issues) fe[i.path.join(".") || "_form"] ??= i.message as ValidationKey;
    return { fieldErrors: fe };
  }
  const v = parsed.data;
  const db = await createClient();
  const { error } = await db.rpc("record_payment", {
    p_order_id: orderId,
    p_amount: paiseToDb(v.amount),
    p_method: v.method,
    p_received_at: v.receivedAt,
    p_allow_overpay: v.allowOverpay,
  });
  if (error) {
    if (error.code === "SB422") return { error: "needsOverpayConfirm" };
    if (error.code === "42501") return { error: "forbidden" };
    if (error.code === "P0002") return { error: "notFound" };
    if (error.code === "22023" || error.code === "23514") return { error: "invalid" };
    console.error("recordPayment failed", { code: error.code });
    return { error: "generic" };
  }
  return { ok: true };
}

export async function voidPayment(paymentId: string): Promise<{ ok: boolean; error?: PaymentErrorKey }> {
  const m = await authorize("payment.void");
  if (!m) return { ok: false, error: "forbidden" };
  if (!z.string().regex(UUID_RE).safeParse(paymentId).success) return { ok: false, error: "notFound" };
  const db = await createClient();
  const { error } = await db.rpc("void_payment", { p_payment_id: paymentId });
  if (!error) return { ok: true };
  if (error.code === "23514") return { ok: false, error: "alreadyVoided" };
  if (error.code === "42501") return { ok: false, error: "forbidden" };
  if (error.code === "P0002") return { ok: false, error: "notFound" };
  console.error("voidPayment failed", { code: error.code });
  return { ok: false, error: "generic" };
}
