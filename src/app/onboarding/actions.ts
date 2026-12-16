"use server";

import { io } from "next/cache";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getUser } from "@/lib/auth";
import { createBoutiqueSchema } from "@/lib/validation/boutique";

export type OnboardingState = {
  error?: string;
  fieldErrors?: { name?: string; slug?: string };
  values?: { name: string; slug: string };
};

export async function createBoutique(_prev: OnboardingState, formData: FormData): Promise<OnboardingState> {
  const values = { name: String(formData.get("name") ?? ""), slug: String(formData.get("slug") ?? "") };

  // Session and rpc read the current time; see src/lib/auth.ts.
  await io();

  // Server Actions are public endpoints: check the session here, not only in the page.
  const user = await getUser();
  if (!user) redirect("/login?next=/onboarding");

  const parsed = createBoutiqueSchema.safeParse(values);
  if (!parsed.success) {
    const f = parsed.error.flatten().fieldErrors;
    return { values, fieldErrors: { name: f.name?.[0], slug: f.slug?.[0] } };
  }

  const supabase = await createClient();
  const { error } = await supabase.rpc("create_boutique", { p_name: parsed.data.name, p_slug: parsed.data.slug });

  if (error) {
    if (error.code === "23505" && error.message.includes("members_user_id_key")) redirect("/app");
    if (error.code === "23505" && error.message.includes("boutiques_slug_key")) {
      return { values, fieldErrors: { slug: "This link is taken. Try another." } };
    }
    if (error.code === "23514") return { values, error: "Please check the shop name and link." };
    return { values, error: "Could not create your shop. Please try again." };
  }

  redirect("/app");
}