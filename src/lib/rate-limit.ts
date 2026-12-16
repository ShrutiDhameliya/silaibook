import "server-only";
import { createHash } from "node:crypto";

// Rate limiting for public endpoints (customer link), shared by every server
// instance: the counter lives in Postgres (app.rate_limits, function
// rate_limit_hit, migration 0009), so N instances share one limit. Fixed
// window: up to 2x the limit can pass around a window boundary. Each check is
// one database call. If the database call fails we refuse (fail closed).

export const LIMITS = {
  linkView: { limit: 60, windowSeconds: 600 }, // per IP
  linkMedia: { limit: 300, windowSeconds: 600 }, // per IP (photos on the page)
  respondIp: { limit: 10, windowSeconds: 600 }, // per IP
  respondLink: { limit: 5, windowSeconds: 3600 }, // per link
} as const;
export type Scope = keyof typeof LIMITS;

// The client IP comes ONLY from the header the host sets and overwrites:
// Vercel: x-vercel-forwarded-for; elsewhere x-real-ip (the reverse proxy must
// set it). RATE_LIMIT_IP_HEADER overrides. X-Forwarded-For is never read: the
// client can send any value in it.
export function ipHeaderName(env: Record<string, string | undefined> = process.env): string {
  const configured = env.RATE_LIMIT_IP_HEADER?.trim().toLowerCase();
  if (configured) {
    if (configured === "x-forwarded-for") throw new Error("RATE_LIMIT_IP_HEADER must not be x-forwarded-for (client-controlled).");
    return configured;
  }
  return env.VERCEL ? "x-vercel-forwarded-for" : "x-real-ip";
}

export function clientIp(headers: Headers, env: Record<string, string | undefined> = process.env): string {
  const raw = headers.get(ipHeaderName(env))?.split(",")[0]?.trim() ?? "";
  // IPv4 or IPv6 characters only; anything else is treated as unknown.
  return /^[0-9a-fA-F:.]{2,45}$/.test(raw) ? raw : "unknown";
}

// Keys are hashed so no IP address or link token is stored in the database.
export function rateKey(scope: Scope, id: string): string {
  return `${scope}:${createHash("sha256").update(`${scope}|${id}`).digest("hex").slice(0, 48)}`;
}

type Rpc = (fn: "rate_limit_hit", args: { p_key: string; p_limit: number; p_window_seconds: number }) => Promise<{ data: unknown; error: unknown }>;

async function defaultRpc(...args: Parameters<Rpc>) {
  const { adminClient } = await import("./supabase/admin");
  const { data, error } = await adminClient().rpc(...args);
  return { data, error };
}

// Counts one hit. Returns true while within the limit.
export async function hit(scope: Scope, id: string, rpc: Rpc = defaultRpc): Promise<boolean> {
  const { limit, windowSeconds } = LIMITS[scope];
  try {
    const { data, error } = await rpc("rate_limit_hit", { p_key: rateKey(scope, id), p_limit: limit, p_window_seconds: windowSeconds });
    return !error && data === true;
  } catch {
    return false;
  }
}
