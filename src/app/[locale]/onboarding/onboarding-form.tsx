"use client";

import { useActionState, useState } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { SLUG_ENGLISH_HINT, needsEnglishSlugHint, slugify } from "@/lib/validation/boutique";
import { createBoutique, type OnboardingState } from "./actions";

const input =
  "mt-1 block h-11 w-full min-w-0 rounded-lg border border-input bg-background px-3 text-base outline-none focus-visible:ring-3 focus-visible:ring-ring/50 aria-invalid:border-destructive";

export function OnboardingForm() {
  const t = useTranslations("Onboarding");
  const v = useTranslations("Validation");
  const [state, action, pending] = useActionState<OnboardingState, FormData>(createBoutique, {});
  const [name, setName] = useState(state.values?.name ?? "");
  const [slug, setSlug] = useState(state.values?.slug ?? "");
  const [slugEdited, setSlugEdited] = useState(false);
  // Name has no a-z letters (e.g. Gujarati, Hindi or digits) and the link is not valid yet.
  const needsEnglishSlug = needsEnglishSlugHint(name, slug);

  return (
    <form action={action} className="mt-6 space-y-4" noValidate>
      {state.error && (
        <p role="alert" className="rounded-lg bg-destructive/10 p-3 text-sm text-destructive">{t(`errors.${state.error}`)}</p>
      )}
      <div>
        <label htmlFor="name" className="text-sm font-medium">{t("name")}</label>
        <input
          id="name" name="name" required maxLength={120} autoComplete="organization" className={input}
          value={name}
          onChange={(e) => { setName(e.target.value); if (!slugEdited) setSlug(slugify(e.target.value)); }}
          aria-invalid={!!state.fieldErrors?.name}
          aria-describedby={state.fieldErrors?.name ? "name-error" : undefined}
        />
        {state.fieldErrors?.name && <p id="name-error" className="mt-1 text-sm text-destructive">{v(state.fieldErrors.name)}</p>}
      </div>
      <div>
        <label htmlFor="slug" className="text-sm font-medium">{t("slug")}</label>
        <div className="mt-1 flex items-center gap-1 text-sm text-muted-foreground">
          <span aria-hidden>/b/</span>
          <input
            id="slug" name="slug" required maxLength={40} autoCapitalize="none" spellCheck={false} lang="en" dir="ltr"
            className={input + " mt-0"}
            value={slug}
            onChange={(e) => { setSlug(e.target.value.toLowerCase()); setSlugEdited(true); }}
            aria-invalid={!!state.fieldErrors?.slug}
            aria-describedby={state.fieldErrors?.slug ? "slug-error" : "slug-hint"}
          />
        </div>
        {state.fieldErrors?.slug ? (
          <p id="slug-error" className="mt-1 text-sm text-destructive">{v(state.fieldErrors.slug)}</p>
        ) : (
          <p id="slug-hint" aria-live="polite" className="mt-1 text-sm text-muted-foreground">
            {needsEnglishSlug ? v(SLUG_ENGLISH_HINT) : t("slugHint")}
          </p>
        )}
      </div>
      <Button type="submit" size="lg" className="w-full" disabled={pending} aria-busy={pending}>
        {pending ? t("submitting") : t("submit")}
      </Button>
    </form>
  );
}
