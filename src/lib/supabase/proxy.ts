import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { supabaseEnv } from "./env";

const CACHE_HEADERS = ["cache-control", "expires", "pragma"] as const;

// Refreshes the Supabase session and returns the verified user id (or null).
// Always return `response` (or copy its cookies and headers with `carry`),
// otherwise the refreshed tokens are lost and the user is signed out.
export async function updateSession(request: NextRequest) {
  const { url, key } = supabaseEnv();
  let response = NextResponse.next({ request });

  const supabase = createServerClient(url, key, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet, headers) {
        for (const { name, value } of cookiesToSet) request.cookies.set(name, value);
        response = NextResponse.next({ request });
        for (const { name, value, options } of cookiesToSet) response.cookies.set(name, value, options);
        // Stop shared caches from storing a response that sets auth cookies.
        for (const [k, v] of Object.entries(headers)) response.headers.set(k, v);
      },
    },
  });

  // Do not run code between createServerClient and getClaims.
  // getClaims verifies the JWT; never trust getSession() on the server.
  const { data } = await supabase.auth.getClaims();
  const userId = (data?.claims?.sub as string | undefined) ?? null;

  return { response, userId };
}

// Copies refreshed auth cookies and cache headers onto another response (for redirects).
export function carry(from: NextResponse, to: NextResponse) {
  for (const c of from.cookies.getAll()) to.cookies.set(c);
  for (const h of CACHE_HEADERS) {
    const v = from.headers.get(h);
    if (v) to.headers.set(h, v);
  }
  return to;
}