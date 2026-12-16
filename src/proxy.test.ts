// Proxy composition: next-intl + Supabase session refresh.
// @supabase/ssr is replaced by a fake that can "refresh" the session, so these
// tests check what the proxy does with the refreshed cookies, not Supabase itself.
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const fake = vi.hoisted(() => ({
  calls: 0,
  userId: null as string | null,
  refresh: false,
}));

vi.mock("@supabase/ssr", () => ({
  createServerClient: (_url: string, _key: string, opts: { cookies: { setAll: (c: unknown[], h: Record<string, string>) => void } }) => {
    fake.calls++;
    return {
      auth: {
        async getClaims() {
          if (fake.refresh) {
            opts.cookies.setAll(
              [{ name: "sb-test-auth-token", value: "NEW", options: { path: "/", sameSite: "lax" } }],
              { "Cache-Control": "private, no-cache, no-store, must-revalidate, max-age=0", Expires: "0", Pragma: "no-cache" },
            );
          }
          return { data: fake.userId ? { claims: { sub: fake.userId } } : null, error: null };
        },
      },
    };
  },
}));

vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://example.supabase.co");
vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "test-publishable-key");

const { proxy } = await import("./proxy");

function req(path: string, headers: Record<string, string> = {}) {
  return new NextRequest(new URL(path, "http://localhost:3000"), { headers });
}
const setCookies = (r: Response) => r.headers.getSetCookie();
const rewrite = (r: Response) => r.headers.get("x-middleware-rewrite");
const forwardedCookie = (r: Response) => r.headers.get("x-middleware-request-cookie") ?? "";

beforeEach(() => {
  fake.calls = 0;
  fake.userId = null;
  fake.refresh = false;
});

describe("public pages never touch the session", () => {
  it.each(["/", "/b/rani-boutique", "/o/abc", "/privacy"])("%s: no Supabase call, no auth cookie", async (path) => {
    fake.refresh = true; // would set a cookie if it were called
    const r = await proxy(req(path, { cookie: "sb-test-auth-token=OLD" }));
    expect(fake.calls).toBe(0);
    expect(setCookies(r).some((c) => c.startsWith("sb-"))).toBe(false);
    expect(rewrite(r)).toContain("/en");
  });
});

describe("protected pages", () => {
  it("/app signed in: next-intl rewrite carries refreshed cookies, cache headers and forwards them to Server Components", async () => {
    fake.userId = "u1";
    fake.refresh = true;
    const r = await proxy(req("/app", { cookie: "sb-test-auth-token=OLD" }));
    expect(fake.calls).toBe(1);
    expect(rewrite(r)).toBe("http://localhost:3000/en/app");
    expect(setCookies(r).some((c) => c.startsWith("sb-test-auth-token=NEW"))).toBe(true);
    expect(r.headers.get("cache-control")).toContain("no-store");
    expect(r.headers.get("expires")).toBe("0");
    expect(r.headers.get("pragma")).toBe("no-cache");
    expect(forwardedCookie(r)).toContain("sb-test-auth-token=NEW");
    expect(forwardedCookie(r)).not.toContain("OLD");
  });

  it.each(["/app", "/app/customers?q=1", "/onboarding"])("%s signed out: 307 to /login with next, cookies carried", async (path) => {
    fake.refresh = true;
    const r = await proxy(req(path));
    expect(r.status).toBe(307);
    const loc = new URL(r.headers.get("location")!);
    expect(loc.pathname).toBe("/login");
    expect(loc.searchParams.get("next")).toBe(path);
    expect(setCookies(r).some((c) => c.startsWith("sb-test-auth-token=NEW"))).toBe(true);
    expect(r.headers.get("cache-control")).toContain("no-store");
  });

  it("/login signed in: 307 to /app with cookies and cache headers", async () => {
    fake.userId = "u1";
    fake.refresh = true;
    const r = await proxy(req("/login"));
    expect(r.status).toBe(307);
    expect(new URL(r.headers.get("location")!).pathname).toBe("/app");
    expect(setCookies(r).some((c) => c.startsWith("sb-test-auth-token=NEW"))).toBe(true);
    expect(r.headers.get("cache-control")).toContain("no-store");
  });

  it("/login signed out: rewritten into the locale, session read", async () => {
    const r = await proxy(req("/login"));
    expect(fake.calls).toBe(1);
    expect(rewrite(r)).toBe("http://localhost:3000/en/login");
  });
});

describe("/auth/* stays outside the locale rewrite", () => {
  it("/auth/callback: session refreshed, no locale rewrite", async () => {
    fake.refresh = true;
    const r = await proxy(req("/auth/callback?code=x"));
    expect(fake.calls).toBe(1);
    expect(rewrite(r)).toBeNull();
    expect(r.headers.get("x-middleware-next")).toBe("1");
    expect(setCookies(r).some((c) => c.startsWith("sb-test-auth-token=NEW"))).toBe(true);
    expect(forwardedCookie(r)).toContain("sb-test-auth-token=NEW");
  });
});

describe("customer links /o/*", () => {
  it.each(["/o/" + "a".repeat(64), "/o/" + "a".repeat(64) + "/media/0", "/gu/o/" + "a".repeat(64)])("%s: noindex, no-store, no-referrer; no session", async (path) => {
    fake.refresh = true;
    const r = await proxy(req(path, { cookie: "sb-test-auth-token=OLD" }));
    expect(fake.calls).toBe(0);
    expect(r.headers.get("x-robots-tag")).toBe("noindex, nofollow");
    expect(r.headers.get("referrer-policy")).toBe("no-referrer");
    expect(r.headers.get("cache-control")).toContain("no-store");
    expect(setCookies(r).some((c) => c.startsWith("sb-"))).toBe(false);
  });
});

describe("locale order: cookie, then browser, then English", () => {
  it("saved cookie wins over the browser language", async () => {
    const r = await proxy(req("/", { cookie: "NEXT_LOCALE=gu", "accept-language": "hi-IN,hi;q=0.9" }));
    expect(rewrite(r)).toBe("http://localhost:3000/gu");
  });
  it("browser language is used without a cookie", async () => {
    const r = await proxy(req("/", { "accept-language": "hi-IN,hi;q=0.9,en;q=0.5" }));
    expect(rewrite(r)).toBe("http://localhost:3000/hi");
  });
  it("English otherwise", async () => {
    const r = await proxy(req("/", { "accept-language": "fr-FR" }));
    expect(rewrite(r)).toBe("http://localhost:3000/en");
  });
  it("an unknown cookie value is ignored", async () => {
    const r = await proxy(req("/", { cookie: "NEXT_LOCALE=xx", "accept-language": "gu" }));
    expect(rewrite(r)).toBe("http://localhost:3000/gu");
  });
  it("/gu/app switches language: redirect to /app, saves the cookie, no session work", async () => {
    const r = await proxy(req("/gu/app", { cookie: "NEXT_LOCALE=en" }));
    expect(fake.calls).toBe(0);
    expect(r.status).toBe(307);
    expect(new URL(r.headers.get("location")!).pathname).toBe("/app");
    expect(setCookies(r).some((c) => c.startsWith("NEXT_LOCALE=gu"))).toBe(true);
  });
});
