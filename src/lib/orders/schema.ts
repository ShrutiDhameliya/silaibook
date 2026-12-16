import { z } from "zod";
import { GARMENTS } from "@/lib/measurements/garments";
import type { ValidationKey } from "@/lib/validation/boutique";
import { PAYMENT_METHODS } from "./status";
import { MAX_PHOTOS, PATH_RE, UUID_RE } from "./upload-rules";

const key = <K extends ValidationKey>(k: K) => k;
const uuid = z.string().regex(UUID_RE, key("invalidReference"));

// Money as typed: "1500", "1,500", "₹ 1500.50". Up to 9,999,999.99.
export function parseMoney(input: string): number | null {
  const t = input.replace(/[₹,\s]/g, "");
  if (t === "") return null;
  if (!/^\d{1,7}(\.\d{1,2})?$/.test(t)) return NaN;
  return Number(t);
}

const totalField = z.string().transform((s, ctx) => {
  const n = parseMoney(s);
  if (n === null) {
    ctx.addIssue({ code: "custom", message: key("totalRequired") });
    return z.NEVER;
  }
  if (Number.isNaN(n)) {
    ctx.addIssue({ code: "custom", message: key("moneyInvalid") });
    return z.NEVER;
  }
  return n;
});

const advanceField = z.string().transform((s, ctx) => {
  const n = parseMoney(s);
  if (n === null) return 0;
  if (Number.isNaN(n)) {
    ctx.addIssue({ code: "custom", message: key("moneyInvalid") });
    return z.NEVER;
  }
  return n;
});

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, key("dueDateRequired"));
const designNotes = z
  .string()
  .transform((s) => s.normalize("NFC").trim())
  .pipe(z.string().max(4000, key("designNotesTooLong")));

export const mediaItemSchema = z.object({
  type: z.enum(["cloth", "design", "voice"]),
  path: z.string().regex(PATH_RE, key("invalidReference")),
});

// The full order as the wizard submits it. `today` is YYYY-MM-DD in India,
// computed by the server at request time.
export function createOrderSchema(today: string) {
  return z
    .object({
      id: uuid,
      customerId: uuid,
      garment: z.enum(GARMENTS, { error: key("garmentInvalid") }),
      measurementId: uuid.nullable(),
      notes: designNotes,
      dueDate: isoDate,
      total: totalField,
      advance: advanceField,
      method: z.enum(PAYMENT_METHODS).nullable(),
      media: z.array(mediaItemSchema).max(MAX_PHOTOS + 1, key("tooManyPhotos")),
    })
    .superRefine((v, ctx) => {
      if (v.dueDate < today) ctx.addIssue({ code: "custom", path: ["dueDate"], message: key("dueDatePast") });
      if (v.advance > v.total) ctx.addIssue({ code: "custom", path: ["advance"], message: key("advanceTooHigh") });
      if (v.advance > 0 && !v.method) ctx.addIssue({ code: "custom", path: ["method"], message: key("methodRequired") });
      const photos = v.media.filter((m) => m.type !== "voice").length;
      const voices = v.media.length - photos;
      if (photos === 0) ctx.addIssue({ code: "custom", path: ["media"], message: key("photoRequired") });
      if (photos > MAX_PHOTOS) ctx.addIssue({ code: "custom", path: ["media"], message: key("tooManyPhotos") });
      if (voices > 1) ctx.addIssue({ code: "custom", path: ["media"], message: key("oneVoiceOnly") });
      const paths = new Set(v.media.map((m) => m.path));
      if (paths.size !== v.media.length) ctx.addIssue({ code: "custom", path: ["media"], message: key("invalidReference") });
    });
}
export type CreateOrderInput = z.output<ReturnType<typeof createOrderSchema>>;

// Editing design fields, due date and total. A past due date is allowed only if
// it is unchanged (late orders stay editable); the database checks the same.
export function updateOrderSchema(today: string, currentDueDate: string) {
  return z
    .object({
      garment: z.enum(GARMENTS, { error: key("garmentInvalid") }),
      measurementId: uuid.nullable(),
      notes: designNotes,
      dueDate: isoDate,
      total: totalField,
    })
    .superRefine((v, ctx) => {
      if (v.dueDate !== currentDueDate && v.dueDate < today) {
        ctx.addIssue({ code: "custom", path: ["dueDate"], message: key("dueDatePast") });
      }
    });
}

// Customer response on /o/[token].
export const responseSchema = z
  .object({
    response: z.enum(["confirmed", "change_requested"]),
    note: z
      .string()
      .transform((s) => s.normalize("NFC").trim())
      .pipe(z.string().max(1000, key("responseNoteTooLong"))),
    version: z.coerce.number().int().min(1),
  })
  .superRefine((v, ctx) => {
    if (v.response === "change_requested" && v.note === "") {
      ctx.addIssue({ code: "custom", path: ["note"], message: key("responseNoteRequired") });
    }
  });

// Order list filters from the URL.
export const ORDER_DUE_FILTERS = ["overdue", "today", "week"] as const;
export type DueFilter = (typeof ORDER_DUE_FILTERS)[number];
