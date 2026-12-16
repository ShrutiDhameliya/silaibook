import "server-only";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

// Service-role client. SERVER ONLY: the "server-only" import makes any client
// component that imports this fail the build. Use it only for the customer link
// (src/lib/order-link) and rate limiting, which have no user session.
// The key is read from SUPABASE_SERVICE_ROLE_KEY (never NEXT_PUBLIC_*), and
// nothing here is ever returned to a caller except query results.
let cached: SupabaseClient | null = null;

export function adminClient(): SupabaseClient {
  if (cached) return cached;
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY. See .env.example.");
  cached = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
  return cached;
}
