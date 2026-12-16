import { describe, expect, it } from "vitest";
import { MAX_EDGE, targetSize } from "./compress-image";

describe("targetSize", () => {
  it("scales the longer edge down to 1600 and keeps the ratio", () => {
    expect(targetSize(4000, 3000)).toEqual({ width: MAX_EDGE, height: 1200 });
    expect(targetSize(3000, 4000)).toEqual({ width: 1200, height: MAX_EDGE });
  });
  it("never upscales", () => {
    expect(targetSize(800, 600)).toEqual({ width: 800, height: 600 });
  });
  it("handles very thin images and rejects empty ones", () => {
    expect(targetSize(10000, 3)).toEqual({ width: MAX_EDGE, height: 1 });
    expect(() => targetSize(0, 100)).toThrow();
  });
});
