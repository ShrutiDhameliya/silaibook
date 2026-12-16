"use client";

import { useActionState, useTransition, type FormEvent } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { inputClass, linkButtonClass, textareaClass } from "@/components/form-styles";
import { Link } from "@/i18n/navigation";
import { createCustomer, updateCustomer, type CustomerFormState } from "@/lib/customers/actions";
import { customerSchema, type CustomerFormValues, type CustomerInput } from "@/lib/customers/schema";
import type { ValidationKey } from "@/lib/validation/boutique";
import { cn } from "@/lib/utils";

type Props =
  | { mode: "create"; defaults?: undefined; id?: undefined }
  | { mode: "edit"; id: string; defaults: CustomerFormValues };

// Owner only: the page renders this only when can(role, "customer.create"/"edit").
// Client validation (React Hook Form + the same Zod schema) runs first; the
// server action validates again and returns message keys.
export function CustomerForm(props: Props) {
  const t = useTranslations("Customers");
  const c = useTranslations("Common");
  const v = useTranslations("Validation");
  const action = props.mode === "create" ? createCustomer : updateCustomer.bind(null, props.id);
  const [state, formAction] = useActionState<CustomerFormState, FormData>(action, {});
  const [pending, startTransition] = useTransition();
  const form = useForm<CustomerFormValues, unknown, CustomerInput>({
    resolver: zodResolver(customerSchema),
    defaultValues: props.defaults ?? { name: "", notes: "", phone: "" },
    mode: "onTouched",
  });

  const err = (f: "name" | "notes" | "phone"): ValidationKey | undefined =>
    (form.formState.errors[f]?.message as ValidationKey | undefined) ?? state.fieldErrors?.[f];

  // Validate with React Hook Form, then post the native form fields to the action.
  const onSubmit = (e: FormEvent<HTMLFormElement>) => {
    const el = e.currentTarget;
    void form.handleSubmit(() => {
      startTransition(() => formAction(new FormData(el)));
    })(e);
  };

  const cancelHref = props.mode === "edit" ? `/app/customers/${props.id}` : "/app/customers";

  return (
    <form onSubmit={onSubmit} className="space-y-4" noValidate>
      {state.error && (
        <p role="alert" className="rounded-lg bg-destructive/10 p-3 text-sm text-destructive">{t(`errors.${state.error}`)}</p>
      )}

      <div>
        <label htmlFor="name" className="text-sm font-medium">{t("name")}</label>
        <input
          id="name" autoComplete="off" maxLength={120} className={cn(inputClass, "mt-1")}
          aria-invalid={!!err("name")} aria-describedby={err("name") ? "name-error" : undefined}
          {...form.register("name")}
        />
        {err("name") && <p id="name-error" className="mt-1 text-sm text-destructive">{v(err("name")!)}</p>}
      </div>

      <div>
        <label htmlFor="phone" className="text-sm font-medium">{t("phone")}</label>
        <input
          id="phone" type="tel" inputMode="tel" autoComplete="off" maxLength={20} lang="en" dir="ltr"
          className={cn(inputClass, "mt-1")}
          aria-invalid={!!err("phone")} aria-describedby={err("phone") ? "phone-error" : "phone-hint"}
          {...form.register("phone")}
        />
        {err("phone") ? (
          <p id="phone-error" className="mt-1 text-sm text-destructive">{v(err("phone")!)}</p>
        ) : (
          <p id="phone-hint" className="mt-1 text-sm text-muted-foreground">{t("phoneHint")}</p>
        )}
      </div>

      <div>
        <label htmlFor="notes" className="text-sm font-medium">{t("notes")}</label>
        <textarea
          id="notes" maxLength={2000} rows={3} className={cn(textareaClass, "mt-1")}
          aria-invalid={!!err("notes")} aria-describedby={err("notes") ? "notes-error" : "notes-hint"}
          {...form.register("notes")}
        />
        {err("notes") ? (
          <p id="notes-error" className="mt-1 text-sm text-destructive">{v(err("notes")!)}</p>
        ) : (
          <p id="notes-hint" className="mt-1 text-sm text-muted-foreground">{t("notesHint")}</p>
        )}
      </div>

      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <Link href={cancelHref} className={cn(linkButtonClass, "border bg-background hover:bg-muted")}>{c("cancel")}</Link>
        <Button type="submit" size="lg" disabled={pending} aria-busy={pending}>
          {pending ? c("saving") : props.mode === "create" ? t("create") : c("save")}
        </Button>
      </div>
    </form>
  );
}
