import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Membership } from "@/lib/auth";
import { GARMENTS, isGarment, type Garment } from "./garments";
import { readStoredValues, type MeasurementValues } from "./schema";

export type MeasurementView = { id: string; garment: Garment; values: MeasurementValues; createdAt: string };
export type GarmentHistory = { garment: Garment; latest: MeasurementView; history: MeasurementView[] };

// All measurements of one customer, grouped by garment (newest first).
// Rows with a garment type the app does not know are skipped.
export async function listMeasurements(db: SupabaseClient, m: Membership, customerId: string): Promise<GarmentHistory[]> {
  const { data, error } = await db
    .from("measurements")
    .select("id, garment_type, values, created_at")
    .eq("boutique_id", m.boutique.id)
    .eq("customer_id", customerId)
    .order("created_at", { ascending: false })
    .limit(500);
  if (error) throw new Error("Could not load measurements.");

  const groups = new Map<Garment, MeasurementView[]>();
  for (const r of data ?? []) {
    const g = r.garment_type as string;
    if (!isGarment(g)) continue;
    const view: MeasurementView = { id: r.id as string, garment: g, values: readStoredValues(g, r.values), createdAt: r.created_at as string };
    groups.set(g, [...(groups.get(g) ?? []), view]);
  }
  return GARMENTS.filter((g) => groups.has(g)).map((g) => {
    const list = groups.get(g)!;
    return { garment: g, latest: list[0], history: list };
  });
}

export async function latestMeasurement(
  db: SupabaseClient,
  m: Membership,
  customerId: string,
  garment: Garment,
): Promise<MeasurementView | null> {
  const { data, error } = await db
    .from("measurements")
    .select("id, garment_type, values, created_at")
    .eq("boutique_id", m.boutique.id)
    .eq("customer_id", customerId)
    .eq("garment_type", garment)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw new Error("Could not load the previous measurement.");
  if (!data) return null;
  return { id: data.id as string, garment, values: readStoredValues(garment, data.values), createdAt: data.created_at as string };
}

// Field keys whose value differs from the previous (older) measurement.
export function changedFields(current: MeasurementValues, previous: MeasurementValues | undefined): Set<string> {
  const out = new Set<string>();
  if (!previous) return out;
  if ("custom" in current) {
    const prev = new Map(("custom" in previous ? previous.custom : []).map((i) => [i.label, i.value]));
    for (const i of current.custom) if (prev.get(i.label) !== i.value) out.add(i.label);
    return out;
  }
  const p = previous as Record<string, number | undefined>;
  for (const [k, v] of Object.entries(current)) if (p[k] !== v) out.add(k);
  return out;
}
