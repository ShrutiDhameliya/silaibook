import { getTranslations } from "next-intl/server";
import type { GarmentHistory, MeasurementView } from "@/lib/measurements/data";
import { changedFields } from "@/lib/measurements/data";
import { fieldsFor, type Garment, type StandardGarment } from "@/lib/measurements/garments";
import { cn } from "@/lib/utils";

// One measurement's values. Values that differ from the previous (older)
// record are highlighted in wine and announced as "changed".
export async function Values({ garment, m, previous }: { garment: Garment; m: MeasurementView; previous?: MeasurementView }) {
  const mt = await getTranslations("Measurements");
  const f = await getTranslations("Fields");
  const changed = changedFields(m.values, previous?.values);
  const items =
    "custom" in m.values
      ? m.values.custom.map((i) => ({ key: i.label, label: i.label, value: i.value }))
      : fieldsFor(garment as StandardGarment)
        .filter((k) => (m.values as Record<string, number | undefined>)[k] !== undefined)
        .map((k) => ({ key: k, label: f(k), value: (m.values as Record<string, number>)[k] }));
  return (
    <dl className="grid grid-cols-2 gap-x-4 gap-y-1 sm:grid-cols-3">
      {items.map((i) => (
        <div key={i.key} className="flex items-baseline justify-between gap-2 border-b border-dashed py-1">
          <dt className="text-sm text-muted-foreground">{i.label}</dt>
          <dd className={cn("font-medium tabular-nums", changed.has(i.key) && "text-wine")} dir="ltr">
            {i.value} {mt("unit")}
            {changed.has(i.key) && <span className="sr-only"> ({mt("changed")})</span>}
          </dd>
        </div>
      ))}
    </dl>
  );
}

// Latest measurement of one garment plus older records.
// `dates` are preformatted (Asia/Kolkata) in the same order as group.history.
export async function MeasurementHistory({ group, dates }: { group: GarmentHistory; dates: string[] }) {
  const mt = await getTranslations("Measurements");
  const g = await getTranslations("Garments");
  const [latest, ...older] = group.history;
  return (
    <section id={group.garment} className="scroll-mt-4 space-y-3 rounded-xl border bg-card p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-lg">{g(group.garment)}</h3>
        <p className="text-sm text-muted-foreground">
          {mt("latest")} · {mt("taken", { date: dates[0] })}
        </p>
      </div>
      <Values garment={group.garment} m={latest} previous={older[0]} />
      {older.length > 0 && (
        <details>
          <summary className="flex min-h-11 cursor-pointer items-center text-sm font-medium">{mt("history", { count: group.history.length })}</summary>
          <ol className="mt-2 space-y-3">
            {older.map((m, i) => (
              <li key={m.id} className="rounded-lg bg-muted/50 p-3">
                <p className="mb-1 text-sm text-muted-foreground">{mt("taken", { date: dates[i + 1] })}</p>
                <Values garment={group.garment} m={m} previous={older[i + 1]} />
              </li>
            ))}
          </ol>
        </details>
      )}
    </section>
  );
}
