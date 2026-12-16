import { z } from "zod";
import { GARMENTS } from "@/lib/measurements/garments";
import { parseRupees } from "@/lib/money";
import type { ValidationKey } from "@/lib/validation/boutique";
import { PAYMENT_METHODS } from "./status";
import { MAX_PHOTOS, PATH_RE, UUID_RE } from "./upload-rules";

const key = <K extends ValidationKey>(k: K) => k;
const uuid = z.string().regex(UUID_RE, key("invalidReference"));

// Money fields produce integer paise (src/lib/money.ts). Never floats.
const totalField = z.string().transform((s, ctx) => {
  const p = parseRupees(s);
  if (p === null) {
    ctx.addIssue({ code: "custom", message: key("totalRequired") });
    return z.NEVER;
  }
  if (Number.isNaN(p)) {
    ctx.addIssue({ code: "custom", message: key("moneyInvalid") });
    return z.NEVER;
  }
  return p;
});

const advanceField = z.string().transform((s, ctx) => {
  const p = parseRupees(s);
  if (p === null) return 0;
  if (Number.isNaN(p)) {
    ctx.addIssue({ code: "custom", message: key("moneyInvalid") });
    return z.NEVER;
  }
  return p;
});

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, key("dueDateRequired"));
const optionalDate = z
  .string()
  .transform((s) => s.trim())
  .pipe(z.union([z.literal(""), z.string().regex(/^\d{4}-\d{2}-\d{2}$/, key("dateInvalid"))]))
  .transform((s) => (s === "" ? null : s));
const designNotes = z
  .string()
  .transform((s) => s.normalize("NFC").trim())
  .pipe(z.string().max(4000, key("designNotesTooLong")));

export const mediaItemSchema = z.object({
  type: z.enum(["cloth", "design", "voice"]),
  path: z.string().regex(PATH_RE, key("invalidReference")),
});

// The full order as the wizard submits it. `today` is YYYY-MM-DD in India,
// computed by the server at request time. total and advance are paise.
export function createOrderSchema(today: string) {
  return z
    .object({
      id: uuid,
      customerId: uuid,
      garment: z.enum(GARMENTS, { error: key("garmentInvalid") }),
      measurementId: uuid.nullable(),
      notes: designNotes,
      dueDate: isoDate,
      // prefault (not default): the "" is parsed, so a missing trial date becomes null.
      trialDate: optionalDate.prefault(""),
      total: totalField,
      advance: advanceField,
      method: z.enum(PAYMENT_METHODS).nullable(),
      media: z.array(mediaItemSchema).max(MAX_PHOTOS + 1, key("tooManyPhotos")),
    })
    .superRefine((v, ctx) => {
      if (v.dueDate < today) ctx.addIssue({ code: "custom", path: ["dueDate"], message: key("dueDatePast") });
      if (v.trialDate && v.trialDate < today) ctx.addIssue({ code: "custom", path: ["trialDate"], message: key("trialDatePast") });
      if (v.trialDate && v.trialDate > v.dueDate) ctx.addIssue({ code: "custom", path: ["trialDate"], message: key("trialAfterDue") });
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

// Editing design fields, dates and total (paise). A past due or trial date is
// allowed only if unchanged (late orders stay editable); the database checks
// the due date the same way.
export function updateOrderSchema(today: string, current: { dueDate: string; trialDate: string | null }) {
  return z
    .object({
      garment: z.enum(GARMENTS, { error: key("garmentInvalid") }),
      measurementId: uuid.nullable(),
      notes: designNotes,
      dueDate: isoDate,
      trialDate: optionalDate,
      total: totalField,
    })
    .superRefine((v, ctx) => {
      if (v.dueDate !== current.dueDate && v.dueDate < today) ctx.addIssue({ code: "custom", path: ["dueDate"], message: key("dueDatePast") });
      if (v.trialDate && v.trialDate !== current.trialDate && v.trialDate < today) {
        ctx.addIssue({ code: "custom", path: ["trialDate"], message: key("trialDatePast") });
      }
      if (v.trialDate && v.trialDate > v.dueDate) ctx.addIssue({ code: "custom", path: ["trialDate"], message: key("trialAfterDue") });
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
