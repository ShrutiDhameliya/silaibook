import { describe, expect, it } from "vitest";
import { safeNext } from "./safe-next";
import { SLUG_ENGLISH_HINT, createBoutiqueSchema, slugify } from "./validation/boutique";
import { navFor } from "../app/app/nav";

describe("safeNext (open redirect guard)", () => {
  it("keeps same-site paths", () => {
    expect(safeNext("/app/orders?x=1")).toBe("/app/orders?x=1");
  });
  it.each([null, "", "https://evil.example", "//evil.example", "/\\evil.example", "app"])("rejects %s", (v) => {
    expect(safeNext(v)).toBe("/app");
  });
});

describe("createBoutiqueSchema", () => {
  it("accepts a valid shop and lowercases the slug", () => {
    expect(createBoutiqueSchema.parse({ name: " Rani Boutique ", slug: "Rani-Boutique" })).toEqual({
      name: "Rani Boutique",
      slug: "rani-boutique",
    });
  });
  it.each(["ab", "-abc", "abc-", "a b c", "a".repeat(41), "rani_boutique"])("rejects slug %s", (slug) => {
    expect(createBoutiqueSchema.safeParse({ name: "Shop", slug }).success).toBe(false);
  });
  it("rejects an empty name", () => {
    expect(createBoutiqueSchema.safeParse({ name: "  ", slug: "shop" }).success).toBe(false);
  });
  it.each(["રાની બુટિક", "रानी बुटीक"])("slugify gives an empty link for a non-English name: %s", (name) => {
    expect(slugify(name)).toBe("");
  });
  it.each(["", "   "])("an empty link returns only the English-letters hint (%j)", (slug) => {
    const r = createBoutiqueSchema.safeParse({ name: "રાની બુટિક", slug });
    expect(r.success).toBe(false);
    const issues = r.success ? [] : r.error.issues.filter((i) => i.path[0] === "slug").map((i) => i.message);
    expect(issues).toEqual([SLUG_ENGLISH_HINT]);
  });
  it("a short English link still gets the length rule, not the hint", () => {
    const r = createBoutiqueSchema.safeParse({ name: "Shop", slug: "ab" });
    expect(r.success ? [] : r.error.issues.map((i) => i.message)).not.toContain(SLUG_ENGLISH_HINT);
  });
  it("slugify produces a valid slug", () => {
    const s = slugify("Rani's Boutique & Tailors, Surat!");
    expect(s).toBe("rani-s-boutique-tailors-surat");
    expect(createBoutiqueSchema.safeParse({ name: "x", slug: s }).success).toBe(true);
  });
});

describe("navFor (role-aware nav)", () => {
  it("hides owner-only items from staff", () => {
    const staff = navFor("staff").map((i) => i.label);
    expect(staff).not.toContain("Reports");
    expect(staff).not.toContain("Settings");
    expect(navFor("owner").map((i) => i.label)).toEqual(expect.arrayContaining(["Reports", "Settings"]));
  });
});