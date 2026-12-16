import { z } from "zod";
import { MAX_PAISE, parseRupees } from "@/lib/money";
import { PAYMENT_METHODS } from "@/lib/orders/status";
import type { ValidationKey } from "@/lib/validation/boutique";

const key = <K extends ValidationKey>(k: K) => k;

// "Mark received". amount -> integer paise. receivedAt is a datetime-local
// value (India time, "YYYY-MM-DDTHH:mm") or empty for "now".
export function recordPaymentSchema(nowMs: number) {
  return z
    .object({
      amount: z.string().transform((s, ctx) => {
        const p = parseRupees(s);
        if (p === null || p === 0) {
          ctx.addIssue({ code: "custom", message: key("amountRequired") });
          return z.NEVER;
        }
        if (Number.isNaN(p) || p > MAX_PAISE) {
          ctx.addIssue({ code: "custom", message: key("moneyInvalid") });
          return z.NEVER;
        }
        return p;
      }),
      method: z.enum(PAYMENT_METHODS, { error: key("methodRequired") }),
      receivedAt: z
        .string()
        .transform((s) => s.trim())
        .pipe(z.union([z.literal(""), z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/, key("dateInvalid"))]))
        .transform((s) => (s === "" ? null : `${s}:00+05:30`)),
      allowOverpay: z.enum(["on", ""]).optional().transform((v) => v === "on"),
    })
    .superRefine((v, ctx) => {
      if (v.receivedAt && Date.parse(v.receivedAt) > nowMs + 5 * 60 * 1000) {
        ctx.addIssue({ code: "custom", path: ["receivedAt"], message: key("paymentInFuture") });
      }
    });
}
export type RecordPaymentInput = z.output<ReturnType<typeof recordPaymentSchema>>;
