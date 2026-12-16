"use server";

import { io } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { getMembership } from "@/lib/auth";
import { can } from "@/lib/permissions";
import { createClient } from "@/lib/supabase/server";
import type { ValidationKey } from "@/lib/validation/boutique";
import { isGarment } from "./garments";
import { measurementSchema, readMeasurementForm } from "./schema";

export type MeasurementErrorKey = "forbidden" | "notFound" | "generic";
export type MeasurementFormState = {
  error?: MeasurementErrorKey;
  // Keyed by field path: "bust", "custom.0.label", "_form".
  fieldErrors?: Record<string, ValidationKey>;
};

// Append-only: always inserts a new row (decision 8).
export async function createMeasurement(
  customerId: string,
  garment: string,
  _prev: MeasurementFormState,
  formData: FormData,
): Promise<MeasurementFormState> {
  await io(); // session read follows (see src/lib/auth.ts)
  const m = await getMembership();
  if (!m) redirect("/login");
  if (!can(m.role, "measurement.create")) return { error: "forbidden" };
  if (!z.uuid().safeParse(customerId).success || !isGarment(garment)) return { error: "notFound" };

  const parsed = measurementSchema(garment).safeParse(readMeasurementForm(garment, formData));
  if (!parsed.success) {
    const fieldErrors: Record<string, ValidationKey> = {};
    for (const issue of parsed.error.issues) {
      const path = issue.path.join(".") || "_form";
      fieldErrors[path] ??= issue.message as ValidationKey;
    }
    return { fieldErrors };
  }

  const db = await createClient();
  const { error } = await db.from("measurements").insert({
    boutique_id: m.boutique.id,
    customer_id: customerId,
    garment_type: garment,
    values: parsed.data,
  });
  if (error) {
    // 23503: the customer is not in this boutique (composite foreign key).
    if (error.code === "23503") return { error: "notFound" };
    if (error.code === "42501") return { error: "forbidden" };
    console.error("createMeasurement failed", { code: error.code, message: error.message });
    return { error: "generic" };
  }
  redirect(`/app/customers/${customerId}#${garment}`);
}
