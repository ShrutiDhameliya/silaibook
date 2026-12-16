"use client";

import { useActionState } from "react";
import { useTranslations } from "next-intl";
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
import { deleteCustomer, type CustomerFormState } from "@/lib/customers/actions";

// Owner only (rendered only when can(role, "customer.delete")). The database
// refuses customers with orders; the action then returns "hasOrders".
export function DeleteCustomer({ id, name }: { id: string; name: string }) {
  const t = useTranslations("Customers");
  const c = useTranslations("Common");
  const [state, action, pending] = useActionState<CustomerFormState, FormData>(deleteCustomer.bind(null, id), {});

  return (
    <div>
      <AlertDialog>
        <AlertDialogTrigger asChild>
          <Button variant="destructive" size="lg">{c("delete")}</Button>
        </AlertDialogTrigger>
        <AlertDialogContent>
          <AlertDialogTitle>{t("deleteTitle", { name })}</AlertDialogTitle>
          <AlertDialogDescription>{t("deleteBody")}</AlertDialogDescription>
          {state.error && (
            <p role="alert" className="rounded-lg bg-destructive/10 p-3 text-sm text-destructive">{t(`errors.${state.error}`)}</p>
          )}
          <form action={action}>
            <AlertDialogFooter>
              <AlertDialogCancel className="min-h-11">{c("cancel")}</AlertDialogCancel>
              <Button type="submit" variant="destructive" size="lg" disabled={pending} aria-busy={pending}>
                {pending ? c("deleting") : t("deleteConfirm")}
              </Button>
            </AlertDialogFooter>
          </form>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
