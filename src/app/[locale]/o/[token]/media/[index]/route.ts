import type { NextRequest } from "next/server";
import { LINK_URL_SECONDS } from "@/lib/media/signed-urls";
import { linkPhotoPath } from "@/lib/order-link/data";
import { adminClient } from "@/lib/supabase/admin";

// Photo n of the order behind this customer link. The server checks the token
// and the rate limit, signs the storage path for 60 seconds and streams the
// image, so the customer never sees a storage path, boutique id or order id.
const PRIVATE = {
  "cache-control": "private, no-store, max-age=0",
  "x-robots-tag": "noindex, nofollow",
  "referrer-policy": "no-referrer",
  "x-content-type-options": "nosniff",
};

const notFound = () => new Response("Not found", { status: 404, headers: { ...PRIVATE, "content-type": "text/plain" } });

export async function GET(request: NextRequest, ctx: RouteContext<"/[locale]/o/[token]/media/[index]">) {
  const { token, index } = await ctx.params;
  const path = await linkPhotoPath(token, Number(index), request.headers);
  if (!path) return notFound();

  const { data, error } = await adminClient().storage.from("order-media").createSignedUrl(path, LINK_URL_SECONDS);
  if (error || !data?.signedUrl) return notFound();
  const upstream = await fetch(data.signedUrl, { cache: "no-store" });
  const type = upstream.headers.get("content-type") ?? "";
  if (!upstream.ok || !upstream.body || !/^image\/(jpeg|png|webp)$/.test(type.split(";")[0])) return notFound();

  return new Response(upstream.body, {
    status: 200,
    headers: { ...PRIVATE, "content-type": type, "content-disposition": "inline" },
  });
}
