import { NextResponse, type NextRequest } from "next/server";
import { carry, updateSession } from "@/lib/supabase/proxy";

// Refreshes the Supabase session and does the optimistic sign-in check.
// Membership and role are checked again on the server (getMembership) and by RLS.
export async function proxy(request: NextRequest) {
  const { response, userId } = await updateSession(request);
  const { pathname, search } = request.nextUrl;

  const needsUser = pathname === "/app" || pathname.startsWith("/app/") || pathname === "/onboarding";
  if (needsUser && !userId) {
    const to = request.nextUrl.clone();
    to.pathname = "/login";
    to.search = "";
    to.searchParams.set("next", pathname + search);
    return carry(response, NextResponse.redirect(to));
  }

  if (pathname === "/login" && userId) {
    const to = request.nextUrl.clone();
    to.pathname = "/app";
    to.search = "";
    return carry(response, NextResponse.redirect(to));
  }

  return response;
}

export const config = {
  // Only routes that use the session. Public pages (/, /o, /b, /a) skip the proxy.
  matcher: ["/app/:path*", "/onboarding", "/login", "/auth/:path*"],
};