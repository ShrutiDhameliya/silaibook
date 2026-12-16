// The customer page receives only PublicOrder. Phase 4 (deliberate change):
// when the order is READY it may also show the balance and the UPI link,
// nothing else about money. These tests feed the mapper and
// the loader a full get_order_for_link result (plus extra fields a future
// migration might add) and check nothing private gets through.
import { describe, expect, it } from "vitest";
import { linkPhotoPath, loadOrderForLink, toPublicOrder, type LinkDeps } from "./data";

const TOKEN = "c".repeat(64);
const BOUTIQUE = "00000000-0000-4000-8000-0000000000aa";
const ORDER = "00000000-0000-4000-8000-0000000000d1";
const PHOTO = `${BOUTIQUE}/${ORDER}/00000000-0000-4000-8000-0000000000e1.jpg`;
const CLOTH = `${BOUTIQUE}/${ORDER}/00000000-0000-4000-8000-0000000000e3.jpg`;
const VOICE = `${BOUTIQUE}/${ORDER}/00000000-0000-4000-8000-0000000000e2.webm`;

const raw = {
  shop_name: "Shop A",
  shop_locale: "gu",
  garment_type: "blouse",
  design_notes: "deep back",
  due_date: "2026-12-23",
  status: "created",
  design_version: 2,
  history: [{ status: "created", at: "2026-12-16T10:00:00Z" }],
  media: [
    { type: "design", path: PHOTO },
    { type: "voice", path: VOICE },
    { type: "cloth", path: CLOTH },
  ],
  response: null,
  // Things that must never reach the page, even if the function returned them:
  order_id: ORDER,
  boutique_id: BOUTIQUE,
  customer_name: "Rani Patel",
  phone: "+919876543210",
  total: 4321,
  file_path: PHOTO,
};

const FORBIDDEN = [ORDER, BOUTIQUE, "Rani Patel", "+919876543210", "9876543210", "4321", "file_path", '"path"', VOICE, PHOTO, CLOTH, "webm", "supabase", "signedUrl", "token="];

describe("toPublicOrder", () => {
  it("keeps only the allowed fields", () => {
    const p = toPublicOrder(raw, TOKEN)!;
    expect(Object.keys(p).sort()).toEqual(["designVersion", "dueDate", "garment", "history", "notes", "photos", "response", "shopName", "status"]);
    expect(p).toMatchObject({ shopName: "Shop A", garment: "blouse", status: "created", designVersion: 2, notes: "deep back" });
  });
  it("replaces storage paths with this site's media URLs; no voice note", () => {
    const p = toPublicOrder(raw, TOKEN)!;
    expect(p.photos).toEqual([
      { type: "design", src: `/o/${TOKEN}/media/0` },
      { type: "cloth", src: `/o/${TOKEN}/media/1` },
    ]);
  });
  it("the serialised page data contains no ids, paths, customer, phone, amounts or voice", () => {
    const text = JSON.stringify(toPublicOrder(raw, TOKEN));
    for (const s of FORBIDDEN) expect(text, s).not.toContain(s);
    expect(text.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g)).toBeNull();
  });
  it("rejects malformed results", () => {
    expect(toPublicOrder(null, TOKEN)).toBeNull();
    expect(toPublicOrder({ ...raw, status: "hacked" }, TOKEN)).toBeNull();
    expect(toPublicOrder(raw, "short")).toBeNull();
  });
});

describe("payment block (Phase 4): only when ready, only balance and UPI link", () => {
  const LINK = "upi://pay?pa=shopa@okaxis&pn=Shop%20A&am=1000.00&tn=Order%20%2323&cu=INR";
  it("not ready: no payment key, even if the function sent one", () => {
    const p = toPublicOrder({ ...raw, status: "trial", payment: { balance: "1000.00", upi_link: LINK } }, TOKEN)!;
    expect("payment" in p).toBe(false);
  });
  it("ready: balance in paise and the link, nothing else", () => {
    const p = toPublicOrder({ ...raw, status: "ready", payment: { balance: "1000.00", upi_link: LINK, total: "1500.00", payments: [{ amount: 500 }] } }, TOKEN)!;
    expect(p.payment).toEqual({ balancePaise: 100000, upiLink: LINK });
    const text = JSON.stringify(p);
    for (const s of ["1500", '"total"', '"payments"', "Rani Patel", "9876543210", ORDER, BOUTIQUE]) expect(text, s).not.toContain(s);
  });
  it("ready without a UPI ID, or a malformed link: balance only", () => {
    expect(toPublicOrder({ ...raw, status: "ready", payment: { balance: "700.00", upi_link: null } }, TOKEN)!.payment).toEqual({ balancePaise: 70000, upiLink: null });
    expect(toPublicOrder({ ...raw, status: "ready", payment: { balance: "700.00", upi_link: "javascript:alert(1)" } }, TOKEN)!.payment).toEqual({
      balancePaise: 70000,
      upiLink: null,
    });
    expect(toPublicOrder({ ...raw, status: "ready", payment: { balance: "700.00", upi_link: "upi://pay?pa=x@y\n<script>" } }, TOKEN)!.payment!.upiLink).toBeNull();
  });
});

function deps(over: Partial<LinkDeps> = {}) {
  const calls: string[] = [];
  const d: LinkDeps = {
    hit: async (scope) => {
      calls.push(`hit:${scope}`);
      return true;
    },
    rpc: async (fn) => {
      calls.push(`rpc:${fn}`);
      return { data: raw, error: null };
    },
    ...over,
  };
  return { d, calls };
}

describe("loadOrderForLink", () => {
  it("a malformed token never reaches the rate limiter or the database", async () => {
    const { d, calls } = deps();
    for (const t of ["", "abc", "C".repeat(64), "c".repeat(63), "../" + "c".repeat(61)]) expect(await loadOrderForLink(t, new Headers(), d)).toBeNull();
    expect(calls).toEqual([]);
  });
  it("rate limited: same null as a wrong link, and no database call", async () => {
    const { d, calls } = deps({ hit: async () => false });
    expect(await loadOrderForLink(TOKEN, new Headers(), d)).toBeNull();
    expect(calls).toEqual([]);
  });
  it("wrong or expired token (function returns null): null", async () => {
    const { d } = deps({ rpc: async () => ({ data: null, error: null }) });
    expect(await loadOrderForLink(TOKEN, new Headers(), d)).toBeNull();
  });
  it("valid: rate limit first, then the database, then the mapper", async () => {
    const { d, calls } = deps();
    const p = await loadOrderForLink(TOKEN, new Headers({ "x-forwarded-for": "6.6.6.6" }), d);
    expect(calls).toEqual(["hit:linkView", "rpc:get_order_for_link_v2"]);
    expect(JSON.stringify(p)).not.toContain(PHOTO);
  });
});

describe("linkPhotoPath (server only, for the media route)", () => {
  it("returns photo paths by index and never the voice note", async () => {
    const { d } = deps();
    expect(await linkPhotoPath(TOKEN, 0, new Headers(), d)).toBe(PHOTO);
    expect(await linkPhotoPath(TOKEN, 1, new Headers(), d)).toBe(CLOTH);
    expect(await linkPhotoPath(TOKEN, 2, new Headers(), d)).toBeNull();
    expect(await linkPhotoPath(TOKEN, -1, new Headers(), d)).toBeNull();
    expect(await linkPhotoPath(TOKEN, 1.5, new Headers(), d)).toBeNull();
  });
});
