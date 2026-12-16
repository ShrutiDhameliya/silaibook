import { describe, expect, it } from "vitest";
import { MANUAL_TARGETS, NEXT, statusActions } from "./transitions";

// The pairwise comparison with the database rule is in
// supabase/tests/status_payments.test.ts. These check the buttons.
describe("statusActions", () => {
  it("no button from created: confirmed comes only from the customer", () => {
    expect(statusActions("created", false)).toEqual([]);
    expect(statusActions("created", true)).toEqual([]);
    expect(MANUAL_TARGETS).not.toContain("confirmed");
  });
  it("cutting is disabled with a reason until the current version is confirmed", () => {
    expect(statusActions("confirmed", false)).toEqual([{ to: "cutting", enabled: false, reason: "designNotConfirmed" }]);
    expect(statusActions("confirmed", true)).toEqual([{ to: "cutting", enabled: true, back: false }]);
    // design changed after cutting started: later steps stay possible (decision 4)
    expect(statusActions("cutting", false)).toEqual([{ to: "stitching", enabled: true, back: false }]);
  });
  it("trial offers ready and back to stitching", () => {
    expect(statusActions("trial", true)).toEqual([
      { to: "ready", enabled: true, back: false },
      { to: "stitching", enabled: true, back: true },
    ]);
  });
  it("delivered is final", () => {
    expect(statusActions("delivered", true)).toEqual([]);
    expect(NEXT.delivered).toEqual([]);
  });
});
