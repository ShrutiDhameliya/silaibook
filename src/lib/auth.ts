import "server-only";
import { cache } from "react";
import { io } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";

export type Role = "owner" | "staff";
export type Membership = {
  userId: string;
  email: string | null;
  role: Role;
  boutique: { id: string; name: string; slug: string };
};

const row = z.object({
  role: z.enum(["owner", "staff"]),
  boutique: z.object({ id: z.uuid(), name: z.string(), slug: z.string() }),
});

// Session reads compare token expiry with the current time (getClaims, and the
// token lookup inside every .from()/.rpc() call). With Partial Prefetching,
// cookies() can resolve during a runtime prerender, so a time read after it
// still errors (docs: io.md "Synchronous IO after request data").
// `await io()` first keeps the rest out of every prerender. Callers must sit
// inside <Suspense>. Never wrap these in "use cache".

// Verified user id from the JWT (getClaims verifies the signature).
export const getUser = cache(async () => {
  await io();
  const supabase = await createClient();
  const { data, error } = await supabase.auth.getClaims();
  if (error || !data?.claims?.sub) return null;
  return { id: data.claims.sub, email: (data.claims.email as string | undefined) ?? null };
});

// The signed-in user's membership (one boutique per user in v1), or null.
// RLS limits the members table to the user's own boutique.
export const getMembership = cache(async (): Promise<Membership | null> => {
  await io();
  const user = await getUser();
  if (!user) return null;
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("members")
    .select("role, boutique:boutiques!inner(id, name, slug)")
    .eq("user_id", user.id)
    .maybeSingle();
  if (error) {
    // PostgREST error fields carry no secrets. Logged on the server only.
    console.error("getMembership failed", { code: error.code, message: error.message, details: error.details, hint: error.hint });
    throw new Error("Could not load your boutique membership.");
  }
  if (!data) return null;
  const parsed = row.safeParse(data);
  if (!parsed.success) {
    console.error("getMembership: unexpected row shape", z.treeifyError(parsed.error));
    throw new Error("Could not load your boutique membership.");
  }
  return { userId: user.id, email: user.email, role: parsed.data.role, boutique: parsed.data.boutique };
});

// For /app pages: signed in and a member, otherwise redirect.
export async function requireMembership(): Promise<Membership> {
  const user = await getUser();
  if (!user) redirect("/login");
  const m = await getMembership();
  if (!m) redirect("/onboarding");
  return m;
}