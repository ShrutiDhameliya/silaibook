"use client";

import { useId, useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { useRouter } from "@/i18n/navigation";
import { Button } from "@/components/ui/button";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { changeStatus, type StatusErrorKey } from "@/lib/orders/actions";
import type { Status } from "@/lib/orders/status";
import type { StatusAction } from "@/lib/orders/transitions";
import { cn } from "@/lib/utils";

// Owner and staff. Buttons come from statusActions() (mirror of the database
// rule); the database decides. `balanceText` is passed ONLY for the owner, so
// staff never receive an amount; with it, "delivered" asks for confirmation.
export function StatusActions({
  orderId,
  status,
  actions,
  designVersion,
  balanceText,
  compact,
}: {
  orderId: string;
  status: Status;
  actions: StatusAction[];
  designVersion: number;
  balanceText?: string | null;
  compact?: boolean;
}) {
  const t = useTranslations("StatusActions");
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<StatusErrorKey | null>(null);
  const [confirmDeliver, setConfirmDeliver] = useState(false);
  const reasonId = useId();

  const go = (to: StatusAction["to"]) =>
    startTransition(async () => {
      const r = await changeStatus(orderId, to);
      setError(r.ok ? null : r.error);
      router.refresh();
    });

  if (status === "created") return <p className="text-sm text-muted-foreground">{t("waitingForCustomer")}</p>;
  if (actions.length === 0) return <p className="text-sm text-muted-foreground">{t("deliveredFinal")}</p>;

  return (
    <div className="space-y-2">
      <div className={cn("flex flex-wrap gap-2", compact && "gap-1")}>
        {actions.map((a) => (
          <Button
            key={a.to}
            type="button"
            size={compact ? "default" : "lg"}
            variant={a.back ? "outline" : "default"}
            disabled={!a.enabled || pending}
            aria-busy={pending}
            aria-describedby={a.reason ? reasonId : undefined}
            onClick={() => (a.to === "delivered" && balanceText ? setConfirmDeliver(true) : go(a.to))}
          >
            {a.back ? t("backToStitching") : t(`moveTo.${a.to}`)}
          </Button>
        ))}
      </div>
      {actions.some((a) => a.reason === "designNotConfirmed") && (
        <p id={reasonId} className="text-sm text-muted-foreground">{t("designNotConfirmed", { version: designVersion })}</p>
      )}
      {error && <p role="alert" className="text-sm text-destructive">{t(`errors.${error}`)}</p>}

      {balanceText && (
        <AlertDialog open={confirmDeliver} onOpenChange={setConfirmDeliver}>
          <AlertDialogContent>
            <AlertDialogTitle>{t("deliverWithBalanceTitle")}</AlertDialogTitle>
            <AlertDialogDescription>{t("deliverWithBalanceBody", { amount: balanceText })}</AlertDialogDescription>
            <AlertDialogFooter>
              <AlertDialogCancel className="min-h-11">{t("cancel")}</AlertDialogCancel>
              <Button
                type="button"
                size="lg"
                disabled={pending}
                onClick={() => {
                  setConfirmDeliver(false);
                  go("delivered");
                }}
              >
                {t("deliverAnyway")}
              </Button>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      )}
    </div>
  );
}
