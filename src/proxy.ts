import createIntlMiddleware from "next-intl/middleware";
import { NextResponse, type NextRequest } from "next/server";
import { routing } from "@/i18n/routing";
import { applySession, refreshSession } from "@/lib/supabase/proxy";

// Deploy note (decisions.md): the same URL renders different languages, and
// Next sends `s-maxage` without `Vary: Cookie`. A shared cache must key on the
// rewritten path (Vercel and `next start` do) or bypass HTML.
const intl = createIntlMiddleware(routing);

// Session refresh only on these paths. Public pages (/, /b, /o, /a, legal)
// never read or set auth cookies.
function needsSession(pathname: string) {
  return (
    pathname === "/app" ||
    pathname.startsWith("/app/") ||
    pathname === "/onboarding" ||
    pathname === "/login" ||
    pathname.startsWith("/auth/")
  );
}

function isProtected(pathname: string) {
  return pathname === "/app" || pathname.startsWith("/app/") || pathname === "/onboarding";
}

export async function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;

  // A URL with a locale prefix (e.g. /gu/app) only switches language:
  // next-intl saves the cookie and redirects to /app. No session work here;
  // the follow-up request to /app does it.
  if (!needsSession(pathname)) return intl(request);

  // The session is refreshed BEFORE next-intl builds its response, because
  // next-intl copies the request headers into its rewrite. The refreshed
  // cookies must already be on the request at that point (see refreshSession).
  const session = await refreshSession(request);

  if (isProtected(pathname) && !session.userId) {
    const to = request.nextUrl.clone();
    to.pathname = "/login";
    to.search = "";
    to.searchParams.set("next", pathname + search);
    return applySession(NextResponse.redirect(to), session);
  }

  if (pathname === "/login" && session.userId) {
    const to = request.nextUrl.clone();
    to.pathname = "/app";
    to.search = "";
    return applySession(NextResponse.redirect(to), session);
  }

  // /auth/* (route handlers) stays outside the locale rewrite.
  if (pathname.startsWith("/auth/")) return applySession(NextResponse.next({ request }), session);

  return applySession(intl(request), session);
}

export const config = {
  // Every page except Next internals, Vercel internals and files with a dot.
  // /auth/* matches here but is never passed to next-intl (see above).
  matcher: ["/((?!api|_next|_vercel|.*\\..*).*)"],
};
