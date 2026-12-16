"use server";

import { io } from "next/cache";
import { redirect } from "next/navigation";
import { getMembership } from "@/lib/auth";
import { can } from "@/lib/permissions";
import { createClient } from "@/lib/supabase/server";
import type { ValidationKey } from "@/lib/validation/boutique";
import { settingsSchema } from "./schema";

export type SettingsState = { ok?: boolean; error?: "forbidden" | "generic"; fieldErrors?: Record<string, ValidationKey> };

// Owner only. Writes boutiques.upi_id, daily_capacity and locale (column
// grants from 0006/0009; RLS boutiques_update is owner only).
export async function saveSettings(_prev: SettingsState, formData: FormData): Promise<SettingsState> {
  await io(); // session read follows (see src/lib/auth.ts)
  const m = await getMembership();
  if (!m) redirect("/login");
  if (!can(m.role, "shop.editSettings")) return { error: "forbidden" };
  const parsed = settingsSchema.safeParse({
    upiId: String(formData.get("upiId") ?? ""),
    dailyCapacity: String(formData.get("dailyCapacity") ?? ""),
    locale: String(formData.get("locale") ?? ""),
  });
  if (!parsed.success) {
    const fe: Record<string, ValidationKey> = {};
    for (const i of parsed.error.issues) fe[i.path.join(".") || "_form"] ??= i.message as ValidationKey;
    return { fieldErrors: fe };
  }
  const db = await createClient();
  const { data, error } = await db
    .from("boutiques")
    .update({ upi_id: parsed.data.upiId, daily_capacity: parsed.data.dailyCapacity, locale: parsed.data.locale })
    .eq("id", m.boutique.id)
    .select("id");
  if (error) {
    if (error.code === "23514") return { fieldErrors: { upiId: "upiIdInvalid" } };
    console.error("saveSettings failed", { code: error.code });
    return { error: "generic" };
  }
  if (!data?.length) return { error: "forbidden" };
  return { ok: true };
}
