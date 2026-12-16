import type { Metadata } from "next";
import { Suspense } from "react";
import { getTranslations } from "next-intl/server";
import { LanguageSwitcher } from "@/components/language-switcher";
import { LoginCard } from "./login-card";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("Login");
  return { title: t("title") };
}

// Static per locale. The card reads ?next and ?error in the browser.
export default async function LoginPage() {
  const t = await getTranslations("Login");
  return (
    <main className="flex flex-1 flex-col items-center justify-center gap-4 p-4 sm:p-6">
      <LanguageSwitcher className="self-end" />
      <div className="w-full max-w-sm rounded-xl border bg-card p-5 shadow-sm sm:p-6">
        <h1 className="text-3xl text-wine">SilaiBook</h1>
        <p className="mt-2 text-muted-foreground">{t("intro")}</p>
        <Suspense fallback={<div className="mt-6 h-12 animate-pulse rounded-lg bg-muted" aria-hidden />}>
          <LoginCard />
        </Suspense>
      </div>
    </main>
  );
}
