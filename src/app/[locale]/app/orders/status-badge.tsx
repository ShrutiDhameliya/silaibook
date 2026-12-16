import { getTranslations } from "next-intl/server";
import type { Status } from "@/lib/orders/status";
import { cn } from "@/lib/utils";

const TONE: Record<Status, string> = {
  created: "bg-muted text-ink",
  confirmed: "bg-accent text-ink",
  cutting: "bg-secondary text-ink",
  stitching: "bg-secondary text-ink",
  trial: "bg-gold/20 text-ink",
  ready: "bg-primary text-primary-foreground",
  delivered: "border text-muted-foreground",
};

export async function StatusBadge({ status, className }: { status: Status; className?: string }) {
  const s = await getTranslations("Status");
  return <span className={cn("inline-flex min-h-6 items-center rounded-full px-2.5 text-xs font-medium", TONE[status], className)}>{s(status)}</span>;
}
