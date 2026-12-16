import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";

export const APP_URL_SECONDS = 60 * 60; // inside the app (members)
export const LINK_URL_SECONDS = 60; // customer link: server-side fetch only

// Signs storage paths in one call. Paths the client may not read get no URL.
export async function signPaths(db: SupabaseClient, paths: string[], seconds: number): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const unique = [...new Set(paths)];
  if (unique.length === 0) return out;
  const { data, error } = await db.storage.from("order-media").createSignedUrls(unique, seconds);
  if (error) throw new Error("Could not sign media URLs.");
  for (const item of data ?? []) if (item.path && item.signedUrl && !item.error) out.set(item.path, item.signedUrl);
  return out;
}
