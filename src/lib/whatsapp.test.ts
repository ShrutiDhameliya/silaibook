import { describe, expect, it } from "vitest";
import gu from "../../messages/gu.json";
import { assertSiteUrlForProduction, normaliseSiteUrl } from "./site-url-check";
import { waLink } from "./whatsapp";

describe("waLink", () => {
  it("uses digits only and encodes the message", () => {
    expect(waLink("+91 98765-43210", "Hi & check: https://x.in/o/abc")).toBe(
      "https://wa.me/919876543210?text=Hi%20%26%20check%3A%20https%3A%2F%2Fx.in%2Fo%2Fabc",
    );
  });
  it("without a valid phone, opens WhatsApp to pick a contact", () => {
    expect(waLink(null, "x")).toBe("https://wa.me/?text=x");
    expect(waLink("123", "x")).toBe("https://wa.me/?text=x");
  });
  it("encodes Gujarati text", () => {
    const url = waLink("+919876543210", gu.WhatsApp.designLink);
    expect(url.startsWith("https://wa.me/919876543210?text=%E0%AA")).toBe(true);
    expect(decodeURIComponent(url.split("text=")[1])).toBe(gu.WhatsApp.designLink);
  });
});

describe("SITE_URL", () => {
  it("development and the build phase do not require it", () => {
    expect(() => assertSiteUrlForProduction({ NODE_ENV: "development" })).not.toThrow();
    expect(() => assertSiteUrlForProduction({ NODE_ENV: "production", NEXT_PHASE: "phase-production-build" })).not.toThrow();
  });
  it("production fails at startup when it is missing or not http(s)", () => {
    expect(() => assertSiteUrlForProduction({ NODE_ENV: "production" })).toThrow(/SITE_URL/);
    expect(() => assertSiteUrlForProduction({ NODE_ENV: "production", SITE_URL: "ftp://x" })).toThrow();
    expect(() => assertSiteUrlForProduction({ NODE_ENV: "production", SITE_URL: "https://silaibook.in" })).not.toThrow();
  });
  it("keeps only the origin", () => {
    expect(normaliseSiteUrl("https://silaibook.in/some/path?x=1")).toBe("https://silaibook.in");
  });
});
