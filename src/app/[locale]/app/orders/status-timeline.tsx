import { getFormatter, getTranslations } from "next-intl/server";
import type { Actor } from "@/lib/orders/data";
import { STATUSES, type Status } from "@/lib/orders/status";
import { cn } from "@/lib/utils";

// Seven steps (done / current / upcoming) with the time each was last
// reached, then the full history with who made each change.
export async function StatusTimeline({ status, timeline }: { status: Status; timeline: { status: Status; at: string; actor: Actor }[] }) {
  const t = await getTranslations("Timeline");
  const s = await getTranslations("Status");
  const format = await getFormatter();
  const when = (iso: string) => format.dateTime(new Date(iso), { dateStyle: "medium", timeStyle: "short" });
  const current = STATUSES.indexOf(status);
  const lastAt = new Map<Status, string>();
  for (const h of timeline) lastAt.set(h.status, h.at);

  return (
    <div className="space-y-4">
      <ol className="grid grid-cols-1 gap-1 sm:grid-cols-7" aria-label={t("steps")}>
        {STATUSES.map((st, i) => {
          const done = i < current;
          const now = i === current;
          return (
            <li
              key={st}
              aria-current={now ? "step" : undefined}
              className={cn(
                "flex items-center gap-2 rounded-lg border px-2 py-2 text-sm sm:flex-col sm:items-start",
                now && "border-primary bg-primary text-primary-foreground",
                done && "bg-accent",
                !done && !now && "text-muted-foreground",
              )}
            >
              <span className="font-medium">
                {done ? "✓ " : ""}
                {s(st)}
              </span>
              <span className="text-xs opacity-80">{lastAt.has(st) && (done || now) ? when(lastAt.get(st)!) : t("notReached")}</span>
            </li>
          );
        })}
      </ol>
      <div>
        <h3 className="mb-1 text-sm font-medium text-muted-foreground">{t("history")}</h3>
        <ol className="space-y-1">
          {timeline.map((h, i) => (
            <li key={i} className="flex flex-wrap justify-between gap-x-2 text-sm">
              <span>
                {s(h.status)} <span className="text-muted-foreground">· {t(`actor.${h.actor}`)}</span>
              </span>
              <span className="text-muted-foreground">{when(h.at)}</span>
            </li>
          ))}
        </ol>
      </div>
    </div>
  );
}
