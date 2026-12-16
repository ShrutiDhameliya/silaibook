"use client";

import { useActionState, useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { useRouter } from "@/i18n/navigation";
import { Button } from "@/components/ui/button";
import { textareaClass } from "@/components/form-styles";
import { respondToDesign, type RespondState } from "@/lib/order-link/actions";
import { cn } from "@/lib/utils";

// Confirm, or request a change with a note. The version is the one shown on
// the page; the server refuses it if the shop changed the design meanwhile.
export function RespondForm({ token, version }: { token: string; version: number }) {
  const t = useTranslations("OrderLink");
  const v = useTranslations("Validation");
  const router = useRouter();
  const [state, action, pending] = useActionState<RespondState, FormData>(respondToDesign.bind(null, token), {});
  const [changing, setChanging] = useState(false);

  useEffect(() => {
    // Saved, or the design changed: load the current state from the server.
    if (state.ok || state.error === "designChanged" || state.error === "alreadyAnswered") router.refresh();
  }, [state, router]);

  return (
    <div className="space-y-3">
      {state.error && (
        <p role="alert" className="rounded-lg bg-destructive/10 p-3 text-sm text-destructive">{t(`errors.${state.error}`)}</p>
      )}
      {!changing ? (
        <div className="flex flex-col gap-2 sm:flex-row">
          <form action={action} className="flex-1">
            <input type="hidden" name="response" value="confirmed" />
            <input type="hidden" name="version" value={version} />
            <Button type="submit" size="lg" className="w-full" disabled={pending} aria-busy={pending}>
              {pending ? t("sending") : t("confirm")}
            </Button>
          </form>
          <Button type="button" variant="outline" size="lg" className="flex-1" disabled={pending} onClick={() => setChanging(true)}>
            {t("requestChange")}
          </Button>
        </div>
      ) : (
        <form action={action} className="space-y-2">
          <input type="hidden" name="response" value="change_requested" />
          <input type="hidden" name="version" value={version} />
          <label htmlFor="change-note" className="text-sm font-medium">{t("changeNote")}</label>
          <textarea
            id="change-note"
            name="note"
            rows={3}
            maxLength={1000}
            required
            autoFocus
            className={cn(textareaClass, "mt-1")}
            aria-invalid={!!state.fieldErrors?.note}
            aria-describedby={state.fieldErrors?.note ? "note-error" : undefined}
          />
          {state.fieldErrors?.note && <p id="note-error" className="text-sm text-destructive">{v(state.fieldErrors.note)}</p>}
          <div className="flex flex-col gap-2 sm:flex-row">
            <Button type="submit" size="lg" className="flex-1" disabled={pending} aria-busy={pending}>{pending ? t("sending") : t("send")}</Button>
            <Button type="button" variant="outline" size="lg" className="flex-1" disabled={pending} onClick={() => setChanging(false)}>{t("back")}</Button>
          </div>
        </form>
      )}
    </div>
  );
}
