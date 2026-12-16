"use server";

import { headers } from "next/headers";
import { responseSchema } from "@/lib/orders/schema";
import { clientIp, hit } from "@/lib/rate-limit";
import type { ValidationKey } from "@/lib/validation/boutique";
import { TOKEN_RE } from "./data";

// Customer response on /o/[token]. This action has NO session: the customer
// has no login. It checks the token format, validates with Zod, rate limits
// per IP and per link, then calls respond_to_design_version (service role only,
// checks the version the customer saw). Returns message keys only.
export type RespondErrorKey = "designChanged" | "alreadyAnswered" | "invalidLink" | "limited" | "generic";
export type RespondState = { ok?: boolean; error?: RespondErrorKey; fieldErrors?: { note?: ValidationKey } };

export async function respondToDesign(token: string, _prev: RespondState, formData: FormData): Promise<RespondState> {
  if (!TOKEN_RE.test(token)) return { error: "invalidLink" };
  const parsed = responseSchema.safeParse({
    response: String(formData.get("response") ?? ""),
    note: String(formData.get("note") ?? ""),
    version: String(formData.get("version") ?? ""),
  });
  if (!parsed.success) {
    const note = parsed.error.issues.find((i) => i.path[0] === "note");
    return note ? { fieldErrors: { note: note.message as ValidationKey } } : { error: "generic" };
  }

  const ip = clientIp(await headers());
  if (!(await hit("respondIp", ip)) || !(await hit("respondLink", token))) return { error: "limited" };

  const { adminClient } = await import("@/lib/supabase/admin");
  const { error } = await adminClient().rpc("respond_to_design_version", {
    p_token: token,
    p_version: parsed.data.version,
    p_response: parsed.data.response,
    p_note: parsed.data.note || null,
  });
  if (error) {
    if (error.code === "SB409") return { error: "designChanged" };
    if (error.code === "23505") return { error: "alreadyAnswered" };
    if (error.code === "P0002") return { error: "invalidLink" };
    if (error.code === "23514") return { fieldErrors: { note: "responseNoteRequired" } };
    console.error("respondToDesign failed", { code: error.code });
    return { error: "generic" };
  }
  return { ok: true };
}
