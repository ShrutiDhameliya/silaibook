import { describe, expect, it } from "vitest";
import { MB, PATH_RE, baseMime, checkFile, extFor, kindOf, mediaPath, pathBelongsTo } from "./upload-rules";

const B = "11111111-1111-4111-8111-111111111111";
const O = "22222222-2222-4222-8222-222222222222";
const R = "33333333-3333-4333-8333-333333333333";

describe("checkFile", () => {
  it.each([
    ["image", "image/jpeg", 10 * MB, null],
    ["image", "image/webp", 1, null],
    ["image", "image/jpeg", 10 * MB + 1, "fileTooLarge"],
    ["image", "image/gif", MB, "fileType"],
    ["image", "image/heic", MB, "fileType"], // compressed to JPEG first in the browser
    ["image", "image/jpeg", 0, "fileEmpty"],
    ["voice", "audio/webm;codecs=opus", 5 * MB, null],
    ["voice", "audio/mp4", MB, null],
    ["voice", "audio/x-m4a", MB, null],
    ["voice", "audio/webm", 5 * MB + 1, "fileTooLarge"],
    ["voice", "audio/amr", MB, "fileType"],
    ["voice", "image/jpeg", MB, "fileType"],
  ] as const)("%s %s %d bytes -> %s", (kind, type, size, expected) => {
    expect(checkFile(kind, { type, size })).toBe(expected);
  });
});

describe("types and extensions", () => {
  it("maps media types to kinds and mimes to extensions", () => {
    expect(kindOf("cloth")).toBe("image");
    expect(kindOf("design")).toBe("image");
    expect(kindOf("voice")).toBe("voice");
    expect(baseMime("Audio/WebM; codecs=opus")).toBe("audio/webm");
    expect(extFor("voice", "audio/mp4")).toBe("m4a");
    expect(extFor("voice", "audio/x-m4a")).toBe("m4a");
    expect(extFor("image", "image/jpeg")).toBe("jpg");
    expect(extFor("image", "audio/webm")).toBeNull();
  });
});

describe("paths", () => {
  it("builds {boutique}/{order}/{random}.{ext} matching the storage policy", () => {
    const p = mediaPath(B, O, "jpg", R);
    expect(p).toBe(`${B}/${O}/${R}.jpg`);
    expect(PATH_RE.test(p)).toBe(true);
    expect(PATH_RE.test(mediaPath(B, O, "webm"))).toBe(true); // random id by default
  });
  it("refuses anything else", () => {
    expect(() => mediaPath(B, O, "exe", R)).toThrow();
    expect(() => mediaPath("not-a-uuid", O, "jpg", R)).toThrow();
    expect(() => mediaPath(B, O, "jpg", "../../x")).toThrow();
    const lettered = "abcdefab-cdef-4abc-8def-abcdefabcdef";
    expect(PATH_RE.test(`${lettered}/${O}/${R}.jpg`)).toBe(true);
    for (const bad of [`${B}/${R}.jpg`, `${B}/${O}/x/${R}.jpg`, `${B}/${O}/${R}.JPG`, `${lettered.toUpperCase()}/${O}/${R}.jpg`]) {
      expect(PATH_RE.test(bad), bad).toBe(false);
    }
  });
  it("pathBelongsTo checks boutique and order", () => {
    const p = mediaPath(B, O, "jpg", R);
    expect(pathBelongsTo(p, B, O)).toBe(true);
    expect(pathBelongsTo(p, B, R)).toBe(false);
    expect(pathBelongsTo(p, R, O)).toBe(false);
  });
});
