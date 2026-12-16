// Upload rules shared by the browser (before upload) and the server (before
// attaching). The database checks the same limits again (app.check_order_media,
// migration 0009). Keep the three in sync.

export type MediaType = "cloth" | "design" | "voice";
export type MediaKind = "image" | "voice";

export const MB = 1024 * 1024;

export const RULES = {
  image: {
    maxBytes: 10 * MB,
    mimes: { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" } as Record<string, string>,
  },
  voice: {
    maxBytes: 5 * MB,
    mimes: {
      "audio/webm": "webm",
      "audio/ogg": "ogg",
      "audio/mp4": "m4a",
      "audio/x-m4a": "m4a",
      "audio/aac": "aac",
      "audio/mpeg": "mp3",
    } as Record<string, string>,
  },
} as const;

export const MAX_PHOTOS = 10;
export const MAX_VOICE_SECONDS = 120;

export const kindOf = (t: MediaType): MediaKind => (t === "voice" ? "voice" : "image");

// "audio/webm;codecs=opus" -> "audio/webm"
export const baseMime = (mime: string) => mime.split(";")[0].trim().toLowerCase();

export type UploadError = "fileType" | "fileTooLarge" | "fileEmpty";

export function checkFile(kind: MediaKind, file: { type: string; size: number }): UploadError | null {
  const rules = RULES[kind];
  if (!(baseMime(file.type) in rules.mimes)) return "fileType";
  if (file.size <= 0) return "fileEmpty";
  if (file.size > rules.maxBytes) return "fileTooLarge";
  return null;
}

export function extFor(kind: MediaKind, mime: string): string | null {
  return RULES[kind].mimes[baseMime(mime)] ?? null;
}

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
export const UUID_RE = new RegExp(`^${UUID}$`);
// Mirrors the storage policy order_media_insert (0009).
export const PATH_RE = new RegExp(`^(${UUID})/(${UUID})/${UUID}\\.(jpg|png|webp|mp3|m4a|aac|webm|ogg)$`);

// {boutique}/{order}/{random uuid}.{ext}
export function mediaPath(boutiqueId: string, orderId: string, ext: string, randomId: string = crypto.randomUUID()): string {
  const path = `${boutiqueId}/${orderId}/${randomId}.${ext}`;
  if (!PATH_RE.test(path)) throw new Error("Invalid media path");
  return path;
}

// True when the path is inside this boutique and order.
export function pathBelongsTo(path: string, boutiqueId: string, orderId: string): boolean {
  const m = PATH_RE.exec(path);
  return !!m && m[1] === boutiqueId && m[2] === orderId;
}
