import type { Metadata } from "next";
import { Suspense } from "react";
import { redirect } from "next/navigation";
import { io } from "next/cache";
import { getTranslations } from "next-intl/server";
import { LanguageSwitcher } from "@/components/language-switcher";
import { getMembership, getUser } from "@/lib/auth";
import { signOut } from "@/lib/auth-actions";
import { OnboardingForm } from "./onboarding-form";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("Onboarding");
  return { title: t("title") };
}

// The heading and skeleton depend only on the locale (root param), so they
// prerender per locale. The session read streams in behind <Suspense>.
export default async function OnboardingPage() {
  const t = await getTranslations("Onboarding");
  const c = await getTranslations("Common");
  return (
    <main className="flex flex-1 flex-col items-center justify-center gap-4 p-4 sm:p-6">
      <LanguageSwitcher className="self-end" />
      <div className="w-full max-w-md rounded-xl border bg-card p-5 shadow-sm sm:p-6">
        <h1 className="text-3xl text-wine">{t("title")}</h1>
        <p className="mt-2 text-muted-foreground">{t("intro")}</p>
        <Suspense fallback={<FormSkeleton label={c("loading")} />}>
          <Gate />
        </Suspense>
      </div>
    </main>
  );
}

async function Gate() {
  await io(); // session read follows; keep it out of every prerender
  const user = await getUser();
  if (!user) redirect("/login?next=/onboarding");
  if (await getMembership()) redirect("/app");
  const t = await getTranslations("Onboarding");
  return (
    <>
      <OnboardingForm />
      <form action={signOut} className="mt-4 text-center text-sm text-muted-foreground">
        {user.email ? t("signedInAs", { email: user.email }) : t("signedInFallback")}{" "}
        <button type="submit" className="min-h-11 underline underline-offset-4">{t("signOut")}</button>
      </form>
    </>
  );
}

function FormSkeleton({ label }: { label: string }) {
  return (
    <div className="mt-6 space-y-4" aria-busy="true" aria-label={label}>
      <div className="h-11 animate-pulse rounded-lg bg-muted" />
      <div className="h-11 animate-pulse rounded-lg bg-muted" />
      <div className="h-12 animate-pulse rounded-lg bg-muted" />
    </div>
  );
}
