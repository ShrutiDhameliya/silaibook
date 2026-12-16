import { createServerClient, type CookieOptions } from "@supabase/ssr";
import type { NextRequest, NextResponse } from "next/server";
import { supabaseEnv } from "./env";

type CookieToSet = { name: string; value: string; options: CookieOptions };

export type Session = {
  userId: string | null;
  cookies: CookieToSet[];
  headers: Record<string, string>;
};

// Refreshes the Supabase session for this request.
// - Refreshed tokens are written to `request.cookies` so that any response built
//   AFTER this call (next-intl's rewrite, NextResponse.next({ request })) forwards
//   them to Server Components. Otherwise they would refresh again with a used
//   refresh token, which Supabase treats as reuse and can sign the user out.
// - The cookies and cache headers for the browser are collected and must be
//   applied with `applySession` to whatever response is finally returned.
export async function refreshSession(request: NextRequest): Promise<Session> {
  const { url, key } = supabaseEnv();
  const session: Session = { userId: null, cookies: [], headers: {} };

  const supabase = createServerClient(url, key, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet, headers) {
        for (const { name, value } of cookiesToSet) request.cookies.set(name, value);
        session.cookies.push(...cookiesToSet);
        Object.assign(session.headers, headers);
      },
    },
  });

  // Do not run code between createServerClient and getClaims.
  // getClaims verifies the JWT; never trust getSession() on the server.
  const { data } = await supabase.auth.getClaims();
  session.userId = (data?.claims?.sub as string | undefined) ?? null;
  return session;
}

// Copies refreshed auth cookies and the cache headers (Cache-Control, Expires,
// Pragma from @supabase/ssr) onto the response, including redirects.
export function applySession<T extends NextResponse>(response: T, session: Session): T {
  for (const { name, value, options } of session.cookies) response.cookies.set(name, value, options);
  for (const [k, v] of Object.entries(session.headers)) response.headers.set(k, v);
  return response;
}
