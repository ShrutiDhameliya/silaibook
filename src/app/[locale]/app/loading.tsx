import { getTranslations } from "next-intl/server";

export default async function Loading() {
  const c = await getTranslations("Common");
  return (
    <div className="grid gap-3 sm:grid-cols-2" aria-busy="true" aria-label={c("loading")}>
      {[0, 1, 2, 3].map((i) => (
        <div key={i} className="h-24 animate-pulse rounded-xl bg-muted" />
      ))}
    </div>
  );
}
