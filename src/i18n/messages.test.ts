import { describe, expect, it } from "vitest";
import en from "../../messages/en.json";
import hi from "../../messages/hi.json";
import gu from "../../messages/gu.json";
import { routing } from "./routing";

type Tree = { [k: string]: string | Tree };

function flatten(tree: Tree, prefix = ""): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(tree)) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (typeof v === "string") out[key] = v;
    else Object.assign(out, flatten(v, key));
  }
  return out;
}

const placeholders = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

const files = { en, hi, gu } as Record<string, Tree>;

describe("messages", () => {
  it("has one file per locale in routing", () => {
    expect(Object.keys(files).sort()).toEqual([...routing.locales].sort());
  });

  const base = flatten(files.en);
  for (const locale of ["hi", "gu"]) {
    const other = flatten(files[locale]);
    it(`${locale} has exactly the English keys`, () => {
      expect(Object.keys(other).sort()).toEqual(Object.keys(base).sort());
    });
    it(`${locale} has no empty strings and the same {placeholders}`, () => {
      for (const [k, v] of Object.entries(base)) {
        expect(other[k]?.trim(), k).toBeTruthy();
        expect(placeholders(other[k] ?? ""), k).toEqual(placeholders(v));
      }
    });
  }

  it("the onboarding hint keeps the example link in English letters", () => {
    for (const locale of ["en", "hi", "gu"]) {
      expect(flatten(files[locale])["Validation.slugEnglish"]).toContain("rani-boutique");
    }
  });
});
