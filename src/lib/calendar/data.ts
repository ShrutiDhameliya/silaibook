import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Membership } from "@/lib/auth";
import { addDays } from "@/lib/orders/status";
import { buildDays, type CalDay, type CalItem, type CalRow } from "./days";

// Workload calendar (owner and staff). Reads orders and the shop's daily
// capacity only: no amounts, phones or tokens for anyone (see data.test.ts).
export const CALENDAR_DAYS = 35;

type Row = { id: string; number: number; status: string; garment_type: string; due_date: string; trial_date: string | null; customer: { name: string } | { name: string }[] | null };
const SELECT = "id, number, status, garment_type, due_date, trial_date, customer:customers!inner(name)";
const toRow = (r: Row): CalRow => ({
  id: r.id,
  number: r.number,
  status: r.status,
  garment: r.garment_type,
  customerName: (Array.isArray(r.customer) ? r.customer[0]?.name : r.customer?.name) ?? "",
  dueDate: r.due_date,
  trialDate: r.trial_date,
});

export async function loadCalendar(
  db: SupabaseClient,
  m: Membership,
  opts: { from: string; today: string },
): Promise<{ days: CalDay[]; overdue: (CalItem & { dueDate: string })[]; capacity: number }> {
  const bid = m.boutique.id;
  const to = addDays(opts.from, CALENDAR_DAYS - 1);
  const [inRange, overdue, shop] = await Promise.all([
    db
      .from("orders")
      .select(SELECT)
      .eq("boutique_id", bid)
      .neq("status", "delivered")
      .or(`and(due_date.gte.${opts.from},due_date.lte.${to}),and(trial_date.gte.${opts.from},trial_date.lte.${to})`)
      .limit(1000),
    db.from("orders").select(SELECT).eq("boutique_id", bid).neq("status", "delivered").lt("due_date", opts.today).order("due_date", { ascending: true }).limit(100),
    db.from("boutiques").select("daily_capacity").eq("id", bid).maybeSingle(),
  ]);
  if (inRange.error || overdue.error || shop.error) throw new Error("Could not load the calendar.");
  const capacity = (shop.data?.daily_capacity as number | undefined) ?? 5;
  return {
    days: buildDays(opts.from, CALENDAR_DAYS, capacity, ((inRange.data ?? []) as Row[]).map(toRow)),
    overdue: ((overdue.data ?? []) as Row[]).map(toRow).map(({ trialDate: _t, ...rest }) => {
      void _t;
      return rest;
    }),
    capacity,
  };
}
