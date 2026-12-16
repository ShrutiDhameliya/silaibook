import type { Metadata } from "next";
import { Suspense } from "react";
import { io } from "next/cache";
import { getTranslations } from "next-intl/server";
import { requireMembership } from "@/lib/auth";
import { can } from "@/lib/permissions";
import { createClient } from "@/lib/supabase/server";
import { OwnerOnly } from "../customers/owner-only";
import { FormSkeleton } from "../customers/skeletons";
import { SettingsForm } from "./settings-form";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("Settings");
  return { title: t("title") };
}

// Temporary settings (Phase 4): UPI ID, daily capacity, message language.
// The full settings page is Phase 6.
export default async function SettingsPage() {
  const t = await getTranslations("Settings");
  return (
    <div className="mx-auto max-w-lg space-y-4">
      <h1 className="text-2xl">{t("title")}</h1>
      <p className="text-sm text-muted-foreground">{t("intro")}</p>
      <Suspense fallback={<FormSkeleton />}>
        <Gate />
      </Suspense>
    </div>
  );
}

async function Gate() {
  await io(); // session read follows; keep it out of every prerender
  const m = await requireMembership();
  if (!can(m.role, "shop.editSettings")) return <OwnerOnly backHref="/app" />;
  const { data, error } = await (await createClient())
    .from("boutiques")
    .select("upi_id, daily_capacity, locale")
    .eq("id", m.boutique.id)
    .maybeSingle();
  if (error || !data) throw new Error("Could not load settings.");
  const loc = data.locale === "en" || data.locale === "hi" ? data.locale : "gu";
  return (
    <div className="rounded-xl border bg-card p-4 sm:p-5">
      <SettingsForm initial={{ upiId: (data.upi_id as string | null) ?? "", dailyCapacity: data.daily_capacity as number, locale: loc }} />
    </div>
  );
}
