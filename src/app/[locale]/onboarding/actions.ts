"use server";

import { io } from "next/cache";
import { redirect } from "next/navigation";
import type messages from "../../../../messages/en.json";
import { createClient } from "@/lib/supabase/server";
import { getUser } from "@/lib/auth";
import { createBoutiqueSchema, type ValidationKey } from "@/lib/validation/boutique";

// Keys, not text: Server Actions cannot read the locale (next/root-params).
type FormErrorKey = keyof (typeof messages)["Onboarding"]["errors"];

export type OnboardingState = {
  error?: FormErrorKey;
  fieldErrors?: { name?: ValidationKey; slug?: ValidationKey };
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
    return {
      values,
      fieldErrors: { name: f.name?.[0] as ValidationKey | undefined, slug: f.slug?.[0] as ValidationKey | undefined },
    };
  }

  const supabase = await createClient();
  const { error } = await supabase.rpc("create_boutique", { p_name: parsed.data.name, p_slug: parsed.data.slug });

  if (error) {
    if (error.code === "23505" && error.message.includes("members_user_id_key")) redirect("/app");
    if (error.code === "23505" && error.message.includes("boutiques_slug_key")) {
      return { values, fieldErrors: { slug: "slugTaken" } };
    }
    if (error.code === "23514") return { values, error: "invalid" };
    return { values, error: "generic" };
  }

  redirect("/app");
}
