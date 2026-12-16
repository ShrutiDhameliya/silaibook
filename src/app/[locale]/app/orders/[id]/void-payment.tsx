"use client";

import { useState, useTransition } from "react";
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
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { voidPayment, type PaymentErrorKey } from "@/lib/payments/actions";

// Owner only. Voiding is one-way: the payment stays in the list, greyed out,
// and no longer counts towards paid or balance.
export function VoidPayment({ paymentId, summary }: { paymentId: string; summary: string }) {
  const t = useTranslations("Payments");
  const c = useTranslations("Common");
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<PaymentErrorKey | null>(null);

  return (
    <AlertDialog open={open} onOpenChange={setOpen}>
      <AlertDialogTrigger asChild>
        <Button type="button" variant="ghost" size="lg" className="text-destructive">{t("void")}</Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogTitle>{t("voidTitle")}</AlertDialogTitle>
        <AlertDialogDescription>{t("voidBody", { payment: summary })}</AlertDialogDescription>
        {error && <p role="alert" className="rounded-lg bg-destructive/10 p-3 text-sm text-destructive">{t(`errors.${error}`)}</p>}
        <AlertDialogFooter>
          <AlertDialogCancel className="min-h-11">{c("cancel")}</AlertDialogCancel>
          <Button
            type="button"
            variant="destructive"
            size="lg"
            disabled={pending}
            aria-busy={pending}
            onClick={() =>
              startTransition(async () => {
                const r = await voidPayment(paymentId);
                if (!r.ok) return setError(r.error ?? "generic");
                setOpen(false);
                router.refresh();
              })
            }
          >
            {t("voidConfirm")}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
