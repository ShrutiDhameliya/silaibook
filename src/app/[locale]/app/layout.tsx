import { Suspense } from "react";
import { io } from "next/cache";
import { getTranslations } from "next-intl/server";
import { LanguageSwitcher } from "@/components/language-switcher";
import { requireMembership } from "@/lib/auth";
import { signOut } from "@/lib/auth-actions";
import { navFor } from "./nav";
import { NavLinks } from "./nav-links";

// Cache Components: the session read must sit inside <Suspense>.
export default async function AppLayout({ children }: LayoutProps<"/[locale]/app">) {
  const c = await getTranslations("Common");
  return (
    <Suspense fallback={<ShellSkeleton label={c("loading")} />}>
      <Shell>{children}</Shell>
    </Suspense>
  );
}

async function Shell({ children }: { children: React.ReactNode }) {
  await io(); // session read follows; keep it out of every prerender
  const m = await requireMembership();
  const t = await getTranslations("App");
  return (
    <div className="flex flex-1 flex-col">
      <header className="border-b bg-card">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-2 px-3 py-2 sm:px-4">
          <div className="min-w-0">
            <p className="truncate font-heading text-lg text-wine">{m.boutique.name}</p>
            <p className="truncate text-xs text-muted-foreground">
              <span data-testid="role">{t(`role.${m.role}`)}</span>
              {m.email ? ` · ${m.email}` : null}
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            <LanguageSwitcher />
            <form action={signOut}>
              <button type="submit" className="min-h-11 rounded-lg px-3 text-sm font-medium hover:bg-muted">
                {t("signOut")}
              </button>
            </form>
          </div>
        </div>
        <div className="mx-auto max-w-5xl px-2 pb-2">
          <NavLinks items={navFor(m.role)} />
        </div>
      </header>
      <main className="mx-auto w-full max-w-5xl flex-1 p-3 sm:p-4">{children}</main>
    </div>
  );
}

function ShellSkeleton({ label }: { label: string }) {
  return (
    <div className="flex flex-1 flex-col" aria-busy="true" aria-label={label}>
      <div className="border-b bg-card px-4 py-3">
        <div className="mx-auto max-w-5xl space-y-2">
          <div className="h-5 w-40 animate-pulse rounded bg-muted" />
          <div className="h-11 w-full animate-pulse rounded-lg bg-muted" />
        </div>
      </div>
    </div>
  );
}
