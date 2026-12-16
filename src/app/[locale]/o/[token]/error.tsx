"use client";

import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";

export default function OrderLinkError({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const t = useTranslations("OrderLink");
  const c = useTranslations("Common");
  return (
    <main role="alert" className="mx-auto flex w-full max-w-xl flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
      <h1 className="text-2xl text-wine">{c("somethingWrong")}</h1>
      <p className="text-muted-foreground">{t("loadError")}</p>
      <Button onClick={reset}>{c("tryAgain")}</Button>
    </main>
  );
}
