import { Suspense } from "react";
import { io } from "next/cache";
import { requireMembership } from "@/lib/auth";
import { signOut } from "@/lib/auth-actions";
import { navFor } from "./nav";
import { NavLinks } from "./nav-links";

// Cache Components: the session read must sit inside <Suspense>.
export default function AppLayout({ children }: LayoutProps<"/app">) {
  return (
    <Suspense fallback={<ShellSkeleton />}>
      <Shell>{children}</Shell>
    </Suspense>
  );
}

async function Shell({ children }: { children: React.ReactNode }) {
  await io(); // session read follows; keep it out of every prerender
  const m = await requireMembership();
  return (
    <div className="flex flex-1 flex-col">
      <header className="border-b bg-card">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-3 px-4 py-3">
          <div className="min-w-0">
            <p className="truncate font-heading text-lg text-wine">{m.boutique.name}</p>
            <p className="text-xs text-muted-foreground">
              <span data-testid="role">{m.role === "owner" ? "Owner" : "Staff"}</span>
              {m.email ? ` · ${m.email}` : null}
            </p>
          </div>
          <form action={signOut}>
            <button type="submit" className="rounded-lg px-3 text-sm font-medium hover:bg-muted">Sign out</button>
          </form>
        </div>
        <div className="mx-auto max-w-5xl px-2 pb-2">
          <NavLinks items={navFor(m.role)} />
        </div>
      </header>
      <main className="mx-auto w-full max-w-5xl flex-1 p-4">{children}</main>
    </div>
  );
}

function ShellSkeleton() {
  return (
    <div className="flex flex-1 flex-col" aria-busy="true" aria-label="Loading">
      <div className="border-b bg-card px-4 py-3">
        <div className="mx-auto max-w-5xl space-y-2">
          <div className="h-5 w-40 animate-pulse rounded bg-muted" />
          <div className="h-11 w-full animate-pulse rounded-lg bg-muted" />
        </div>
      </div>
    </div>
  );
}