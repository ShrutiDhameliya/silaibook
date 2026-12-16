import { getTranslations } from "next-intl/server";
import { LanguageSwitcher } from "@/components/language-switcher";
import { Link } from "@/i18n/navigation";

// Phase 1 placeholder. The landing page comes in Phase 6.
export default async function Home() {
  const t = await getTranslations("Home");
  return (
    <main className="flex flex-1 flex-col items-center justify-center gap-4 p-6 text-center">
      <LanguageSwitcher />
      <h1 className="text-4xl text-wine">SilaiBook</h1>
      <p>{t("tagline")}</p>
      <Link href="/login" className="inline-flex min-h-11 items-center rounded-lg bg-primary px-5 font-medium text-primary-foreground">
        {t("signIn")}
      </Link>
    </main>
  );
}
