import "server-only";
import { clientIp, hit as defaultHit, type Scope } from "@/lib/rate-limit";
import { paiseFromDb } from "@/lib/money";
import { isStatus, type Status } from "@/lib/orders/status";

// Customer link (/o/[token]). No session: the token is the only key. The page
// receives ONLY PublicOrder: no ids, file paths, customer, phone, amounts or
// voice notes. Photos are served by /o/[token]/media/[n], which signs the
// storage path on the server; the page never sees a signed URL or a path.

export const TOKEN_RE = /^[0-9a-f]{64}$/;

export type PublicOrder = {
  shopName: string;
  garment: string;
  notes: string | null;
  dueDate: string;
  status: Status;
  designVersion: number;
  history: { status: Status; at: string }[];
  photos: { type: "cloth" | "design"; src: string }[];
  response: { response: "confirmed" | "change_requested"; note: string | null; at: string } | null;
  // Phase 4, deliberate change: ONLY when the status is ready, the balance
  // (paise) and the shop's UPI link. Never the total, payments, phone or name.
  payment?: { balancePaise: number; upiLink: string | null };
};

type Raw = {
  shop_name?: unknown;
  garment_type?: unknown;
  design_notes?: unknown;
  due_date?: unknown;
  status?: unknown;
  design_version?: unknown;
  history?: unknown;
  media?: unknown;
  response?: unknown;
  payment?: unknown;
};

const str = (v: unknown) => (typeof v === "string" ? v : null);

// Picks the allowed fields from get_order_for_link_v2 and replaces media paths
// with this site's media URLs. Anything else in `raw` is dropped.
export function toPublicOrder(raw: unknown, token: string): PublicOrder | null {
  if (!raw || typeof raw !== "object" || !TOKEN_RE.test(token)) return null;
  const r = raw as Raw;
  const status = r.status;
  const version = r.design_version;
  if (!isStatus(status) || typeof version !== "number" || !str(r.shop_name) || !str(r.garment_type) || !str(r.due_date)) return null;

  const media = Array.isArray(r.media) ? (r.media as { type?: unknown }[]) : [];
  const photos = media
    .filter((m) => m && (m.type === "cloth" || m.type === "design"))
    .map((m, i) => ({ type: m.type as "cloth" | "design", src: `/o/${token}/media/${i}` }));

  const history = (Array.isArray(r.history) ? (r.history as { status?: unknown; at?: unknown }[]) : [])
    .filter((h) => isStatus(h?.status) && typeof h?.at === "string")
    .map((h) => ({ status: h.status as Status, at: h.at as string }));

  const resp = r.response as { response?: unknown; note?: unknown; at?: unknown } | null | undefined;
  const kind = resp?.response;
  const response: PublicOrder["response"] =
    resp && (kind === "confirmed" || kind === "change_requested") && typeof resp.at === "string"
      ? { response: kind, note: str(resp.note), at: resp.at }
      : null;

  let payment: PublicOrder["payment"];
  const pay = r.payment as { balance?: unknown; upi_link?: unknown } | undefined;
  if (status === "ready" && pay && typeof pay.balance === "string") {
    let balancePaise: number;
    try {
      balancePaise = paiseFromDb(pay.balance);
    } catch {
      return null;
    }
    const link = typeof pay.upi_link === "string" && /^upi:\/\/pay\?[A-Za-z0-9@%&=._~\-]+$/.test(pay.upi_link) ? pay.upi_link : null;
    payment = { balancePaise: Math.max(0, balancePaise), upiLink: link };
  }

  return {
    ...(payment ? { payment } : {}),
    shopName: r.shop_name as string,
    garment: r.garment_type as string,
    notes: str(r.design_notes),
    dueDate: r.due_date as string,
    status,
    designVersion: version,
    history,
    photos,
    response,
  };
}

type Rpc = (fn: "get_order_for_link_v2", args: { p_token: string }) => Promise<{ data: unknown; error: unknown }>;
export type LinkDeps = { rpc: Rpc; hit: (scope: Scope, id: string) => Promise<boolean> };

async function defaultRpc(fn: "get_order_for_link_v2", args: { p_token: string }) {
  const { adminClient } = await import("@/lib/supabase/admin");
  const { data, error } = await adminClient().rpc(fn, args);
  return { data, error };
}
const defaults: LinkDeps = { rpc: defaultRpc, hit: (s, id) => defaultHit(s, id) };

// null for a malformed, wrong, expired or rate-limited link: the page shows
// the same generic message for all of them.
export async function loadOrderForLink(token: string, headers: Headers, deps: LinkDeps = defaults): Promise<PublicOrder | null> {
  if (!TOKEN_RE.test(token)) return null;
  if (!(await deps.hit("linkView", clientIp(headers)))) return null;
  const { data, error } = await deps.rpc("get_order_for_link_v2", { p_token: token });
  if (error || !data) return null;
  return toPublicOrder(data, token);
}

// Storage path of photo number `index` (server use only: the media route).
export async function linkPhotoPath(token: string, index: number, headers: Headers, deps: LinkDeps = defaults): Promise<string | null> {
  if (!TOKEN_RE.test(token) || !Number.isInteger(index) || index < 0 || index > 20) return null;
  if (!(await deps.hit("linkMedia", clientIp(headers)))) return null;
  const { data, error } = await deps.rpc("get_order_for_link_v2", { p_token: token });
  if (error || !data) return null;
  const media = ((data as Raw).media ?? []) as { type?: unknown; path?: unknown }[];
  const photo = media.filter((m) => m && (m.type === "cloth" || m.type === "design"))[index];
  return typeof photo?.path === "string" ? photo.path : null;
}
