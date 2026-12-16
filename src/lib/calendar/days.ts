import { addDays, dateOnly } from "@/lib/orders/status";

// Pure calendar logic (Asia/Kolkata calendar days as YYYY-MM-DD strings).

export type CalItem = { id: string; number: number; status: string; garment: string; customerName: string };
export type CalDay = { date: string; deliveries: CalItem[]; trials: CalItem[]; over: boolean; full: boolean };
export type CalRow = CalItem & { dueDate: string; trialDate: string | null };

// Monday of the week that contains `date`.
export function weekStart(date: string): string {
  const dow = dateOnly(date).getUTCDay(); // 0 = Sunday
  return addDays(date, dow === 0 ? -6 : 1 - dow);
}

// `count` days from `from`. A day is "full" at capacity and "over" above it.
export function buildDays(from: string, count: number, capacity: number, rows: CalRow[]): CalDay[] {
  const days: CalDay[] = Array.from({ length: count }, (_, i) => ({ date: addDays(from, i), deliveries: [], trials: [], over: false, full: false }));
  const byDate = new Map(days.map((d) => [d.date, d]));
  for (const r of rows) {
    const item: CalItem = { id: r.id, number: r.number, status: r.status, garment: r.garment, customerName: r.customerName };
    byDate.get(r.dueDate)?.deliveries.push(item);
    if (r.trialDate) byDate.get(r.trialDate)?.trials.push(item);
  }
  for (const d of days) {
    d.deliveries.sort((a, b) => a.number - b.number);
    d.trials.sort((a, b) => a.number - b.number);
    d.full = d.deliveries.length >= capacity;
    d.over = d.deliveries.length > capacity;
  }
  return days;
}

export const isIsoDate = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(dateOnly(v).getTime());
