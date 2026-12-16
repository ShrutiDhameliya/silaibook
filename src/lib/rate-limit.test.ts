import { describe, expect, it } from "vitest";
import { LIMITS, clientIp, hit, ipHeaderName, rateKey } from "./rate-limit";

const h = (init: Record<string, string>) => new Headers(init);

describe("client IP comes only from the header the host sets", () => {
  it("ignores a client-sent X-Forwarded-For", () => {
    expect(clientIp(h({ "x-forwarded-for": "1.2.3.4", "x-real-ip": "9.9.9.9" }), {})).toBe("9.9.9.9");
    expect(clientIp(h({ "x-forwarded-for": "1.2.3.4" }), {})).toBe("unknown");
    expect(clientIp(h({ "x-forwarded-for": "1.2.3.4" }), { VERCEL: "1" })).toBe("unknown");
  });
  it("on Vercel uses x-vercel-forwarded-for (first value), not x-real-ip", () => {
    const env = { VERCEL: "1" };
    expect(ipHeaderName(env)).toBe("x-vercel-forwarded-for");
    expect(clientIp(h({ "x-vercel-forwarded-for": "203.0.113.7, 10.0.0.1", "x-real-ip": "5.5.5.5" }), env)).toBe("203.0.113.7");
  });
  it("elsewhere uses x-real-ip; RATE_LIMIT_IP_HEADER overrides", () => {
    expect(ipHeaderName({})).toBe("x-real-ip");
    expect(clientIp(h({ "cf-connecting-ip": "2001:db8::1" }), { RATE_LIMIT_IP_HEADER: "CF-Connecting-IP" })).toBe("2001:db8::1");
  });
  it("refuses X-Forwarded-For as the configured header", () => {
    expect(() => ipHeaderName({ RATE_LIMIT_IP_HEADER: "x-forwarded-for" })).toThrow();
  });
  it("treats junk values as unknown", () => {
    expect(clientIp(h({ "x-real-ip": "<script>" }), {})).toBe("unknown");
    expect(clientIp(h({}), {})).toBe("unknown");
  });
});

describe("keys", () => {
  it("are hashed per scope: no raw IP or token stored", () => {
    const token = "a".repeat(64);
    const k = rateKey("respondLink", token);
    expect(k).toMatch(/^respondLink:[0-9a-f]{48}$/);
    expect(k).not.toContain(token);
    expect(rateKey("linkView", "1.2.3.4")).not.toContain("1.2.3.4");
    expect(rateKey("linkView", "1.2.3.4")).not.toBe(rateKey("respondIp", "1.2.3.4"));
  });
});

describe("hit", () => {
  it("sends the scope's limit and window and returns the database answer", async () => {
    const calls: unknown[] = [];
    const rpc = async (_fn: string, args: unknown) => {
      calls.push(args);
      return { data: true, error: null };
    };
    expect(await hit("respondLink", "a".repeat(64), rpc)).toBe(true);
    expect(calls).toEqual([{ p_key: rateKey("respondLink", "a".repeat(64)), p_limit: LIMITS.respondLink.limit, p_window_seconds: LIMITS.respondLink.windowSeconds }]);
    expect(await hit("linkView", "ip", async () => ({ data: false, error: null }))).toBe(false);
  });
  it("fails closed when the database errors or throws", async () => {
    expect(await hit("linkView", "ip", async () => ({ data: true, error: { message: "down" } }))).toBe(false);
    expect(await hit("linkView", "ip", async () => { throw new Error("network"); })).toBe(false);
  });
  it("keeps a per-link limit for responses", () => {
    expect(LIMITS.respondLink).toEqual({ limit: 5, windowSeconds: 3600 });
  });
});
