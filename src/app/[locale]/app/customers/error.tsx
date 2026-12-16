"use client";

import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";

export default function CustomersError({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const t = useTranslations("Customers");
  const c = useTranslations("Common");
  return (
    <div role="alert" className="mx-auto max-w-md rounded-xl border bg-card p-6 text-center">
      <h2 className="text-xl text-wine">{c("somethingWrong")}</h2>
      <p className="mt-2 text-muted-foreground">{t("loadError")}</p>
      <Button className="mt-4" onClick={reset}>{c("tryAgain")}</Button>
    </div>
  );
}
