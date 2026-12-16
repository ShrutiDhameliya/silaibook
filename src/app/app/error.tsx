"use client";

import { Button } from "@/components/ui/button";

export default function AppError({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <div role="alert" className="mx-auto max-w-md rounded-xl border bg-card p-6 text-center">
      <h2 className="text-xl text-wine">Something went wrong</h2>
      <p className="mt-2 text-muted-foreground">We could not load this page. Check your connection and try again.</p>
      <Button className="mt-4" onClick={reset}>Try again</Button>
    </div>
  );
}