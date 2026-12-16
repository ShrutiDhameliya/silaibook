"use client";

import { useState } from "react";
import { useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { createClient } from "@/lib/supabase/client";
import { safeNext } from "@/lib/safe-next";

type ErrorKey = "callback" | "start";

export function LoginCard() {
  const t = useTranslations("Login");
  const params = useSearchParams();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<ErrorKey | null>(() => (params.get("error") ? "callback" : null));

  async function signInWithGoogle() {
    setPending(true);
    setError(null);
    const next = safeNext(params.get("next"));
    const redirectTo = `${window.location.origin}/auth/callback?next=${encodeURIComponent(next)}`;
    const { error } = await createClient().auth.signInWithOAuth({ provider: "google", options: { redirectTo } });
    if (error) {
      setError("start");
      setPending(false);
    }
    // On success the browser navigates to Google.
  }

  return (
    <div className="mt-6 space-y-3">
      {error && (
        <p role="alert" className="rounded-lg bg-destructive/10 p-3 text-sm text-destructive">
          {t(`errors.${error}`)}
        </p>
      )}
      <Button size="lg" className="w-full" onClick={signInWithGoogle} disabled={pending} aria-busy={pending}>
        {pending ? t("opening") : t("google")}
      </Button>
    </div>
  );
}
