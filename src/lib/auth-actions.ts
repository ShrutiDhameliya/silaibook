"use server";

import { io } from "next/cache";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";

export async function signOut() {
  // Actions never prerender, so io() resolves at once. Kept so every session
  // read follows the same rule (see src/lib/auth.ts).
  await io();
  const supabase = await createClient();
  await supabase.auth.signOut();
  redirect("/login");
}