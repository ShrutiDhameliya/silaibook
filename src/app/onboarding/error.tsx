"use client";

import { Button } from "@/components/ui/button";

export default function OnboardingError({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <main role="alert" className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
      <h1 className="text-2xl text-wine">Something went wrong</h1>
      <p className="text-muted-foreground">We could not load your account. Please try again.</p>
      <Button onClick={reset}>Try again</Button>
    </main>
  );
}