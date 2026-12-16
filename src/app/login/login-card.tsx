"use client";

import { useState } from "react";
import { useSearchParams } from "next/navigation";
import { Button } from "@/components/ui/button";
import { createClient } from "@/lib/supabase/client";
import { safeNext } from "@/lib/safe-next";

const ERRORS: Record<string, string> = {
  callback: "Sign-in did not finish. Please try again.",
};

export function LoginCard() {
  const params = useSearchParams();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(() => {
    const e = params.get("error");
    return e ? (ERRORS[e] ?? ERRORS.callback) : null;
  });

  async function signInWithGoogle() {
    setPending(true);
    setError(null);
    const next = safeNext(params.get("next"));
    const redirectTo = `${window.location.origin}/auth/callback?next=${encodeURIComponent(next)}`;
    const { error } = await createClient().auth.signInWithOAuth({ provider: "google", options: { redirectTo } });
    if (error) {
      setError("Could not start Google sign-in. Please try again.");
      setPending(false);
    }
    // On success the browser navigates to Google.
  }

  return (
    <div className="mt-6 space-y-3">
      {error && (
        <p role="alert" className="rounded-lg bg-destructive/10 p-3 text-sm text-destructive">
          {error}
        </p>
      )}
      <Button size="lg" className="w-full" onClick={signInWithGoogle} disabled={pending} aria-busy={pending}>
        {pending ? "Opening Google…" : "Continue with Google"}
      </Button>
    </div>
  );
}