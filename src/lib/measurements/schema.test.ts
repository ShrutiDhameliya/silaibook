import { describe, expect, it } from "vitest";
import en from "../../../messages/en.json";
import { FIELDS, GARMENTS, GARMENT_FIELDS, fieldsFor, isGarment } from "./garments";
import { measurementSchema, readMeasurementForm, readStoredValues, toFormValues } from "./schema";

const issues = (r: { success: boolean; error?: { issues: { path: PropertyKey[]; message: string }[] } }) =>
  r.success ? [] : r.error!.issues.map((i) => `${i.path.join(".")}:${i.message}`);

describe("garment list (approved in the Phase 2 plan)", () => {
  it("has the approved garments and fields", () => {
    expect(GARMENTS).toEqual(["blouse", "kurti", "salwar", "lehenga", "gown", "mens_shirt", "mens_pant", "other"]);
    expect(GARMENT_FIELDS.lehenga).toEqual(["length", "waist", "hip"]);
    expect(GARMENT_FIELDS.blouse).toHaveLength(10);
    expect(GARMENT_FIELDS.kurti).toContain("slit");
  });
  it("every garment and field has an English label", () => {
    for (const g of GARMENTS) expect(en.Garments[g]).toBeTruthy();
    for (const f of FIELDS) expect(en.Fields[f]).toBeTruthy();
  });
  it("isGarment rejects unknown values", () => {
    expect(isGarment("blouse")).toBe(true);
    expect(isGarment("saree")).toBe(false);
    expect(isGarment(undefined)).toBe(false);
  });
});

describe("standard garment schema", () => {
  const blouse = measurementSchema("blouse");
  it("keeps only filled fields as numbers; accepts a decimal comma", () => {
    expect(blouse.parse({ bust: "34.5", waist: "30,25", length: "" })).toEqual({ bust: 34.5, waist: 30.25 });
  });
  it("ignores fields that do not belong to the garment", () => {
    expect(blouse.parse({ bust: "34", thigh: "22" })).toEqual({ bust: 34 });
  });
  it("needs at least one value", () => {
    expect(issues(blouse.safeParse({}))).toEqual(["_form:measurementRequired"]);
  });
  it.each([
    ["0.5", "measurementRange"],
    ["80.25", "measurementRange"],
    ["34.3", "measurementStep"],
    ["abc", "measurementNumber"],
    ["-3", "measurementNumber"],
    ["123", "measurementNumber"],
  ])("bust %j -> %s", (value, key) => {
    expect(issues(blouse.safeParse({ bust: value }))).toEqual([`bust:${key}`]);
  });
  it.each(["1", "80", "34.25", "34.75"])("accepts %j", (value) => {
    expect(blouse.safeParse({ bust: value }).success).toBe(true);
  });
});

describe("other (custom) schema", () => {
  const other = measurementSchema("other");
  it("keeps complete rows", () => {
    expect(other.parse({ custom: [{ label: " Dupatta ", value: "40" }, { label: "", value: "" }] })).toEqual({
      custom: [{ label: "Dupatta", value: 40 }],
    });
  });
  it("flags half-filled rows and empty forms", () => {
    expect(issues(other.safeParse({ custom: [{ label: "", value: "40" }] }))).toContain("custom.0.label:customLabelRequired");
    expect(issues(other.safeParse({ custom: [{ label: "Belt", value: "" }] }))).toContain("custom.0.value:customValueRequired");
    expect(issues(other.safeParse({ custom: [] }))).toEqual(["_form:measurementRequired"]);
  });
  it("allows at most 15 rows", () => {
    const custom = Array.from({ length: 16 }, (_, i) => ({ label: `m${i}`, value: "10" }));
    expect(issues(other.safeParse({ custom }))).toContain("custom:customTooMany");
  });
});

describe("stored values, copy previous and form data", () => {
  it("reads stored values tolerantly", () => {
    expect(readStoredValues("blouse", { bust: 34, waist: "30", thigh: 20, junk: 1 })).toEqual({ bust: 34 });
    expect(readStoredValues("other", { custom: [{ label: "Belt", value: 30 }, { label: 1 }, null] })).toEqual({ custom: [{ label: "Belt", value: 30 }] });
    expect(readStoredValues("kurti", null)).toEqual({});
  });
  it("copy previous round-trips through the form schema", () => {
    for (const g of ["blouse", "salwar", "mens_shirt"] as const) {
      const stored = Object.fromEntries(fieldsFor(g).map((f, i) => [f, 10 + i * 0.25]));
      const form = toFormValues(g, readStoredValues(g, stored));
      expect(measurementSchema(g).parse(form)).toEqual(stored);
    }
    const custom = { custom: [{ label: "Belt", value: 30.5 }] };
    expect(measurementSchema("other").parse(toFormValues("other", custom))).toEqual(custom);
  });
  it("readMeasurementForm rebuilds the object the action validates", () => {
    const fd = new FormData();
    fd.set("bust", "34");
    fd.set("thigh", "22"); // not a blouse field: ignored
    expect(readMeasurementForm("blouse", fd)).toMatchObject({ bust: "34", length: "" });
    const fo = new FormData();
    fo.set("custom.0.label", "Belt");
    fo.set("custom.0.value", "30");
    fo.set("custom.3.label", "Cap");
    fo.set("custom.3.value", "22");
    expect(readMeasurementForm("other", fo)).toEqual({ custom: [{ label: "Belt", value: "30" }, { label: "Cap", value: "22" }] });
  });
});
