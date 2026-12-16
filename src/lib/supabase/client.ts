import { createBrowserClient } from "@supabase/ssr";
import { supabaseEnv } from "./env";

// Browser client. createBrowserClient keeps one instance per page.
export function createClient() {
  const { url, key } = supabaseEnv();
  return createBrowserClient(url, key);
}