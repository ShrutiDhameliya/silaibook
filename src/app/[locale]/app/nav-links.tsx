"use client";

import { useTranslations } from "next-intl";
import { Link, usePathname } from "@/i18n/navigation";
import { cn } from "@/lib/utils";
import type { NavKey } from "./nav";

export function NavLinks({ items }: { items: { href: string; key: NavKey }[] }) {
  const t = useTranslations("App");
  const pathname = usePathname();
  return (
    <nav aria-label={t("navLabel")} className="flex gap-1 overflow-x-auto">
      {items.map((i) => {
        const active = i.href === "/app" ? pathname === "/app" : pathname.startsWith(i.href);
        return (
          <Link
            key={i.href}
            href={i.href}
            aria-current={active ? "page" : undefined}
            className={cn(
              "inline-flex min-h-11 shrink-0 items-center rounded-lg px-3 text-sm font-medium transition-colors duration-150",
              active ? "bg-primary text-primary-foreground" : "hover:bg-muted",
            )}
          >
            {t(`nav.${i.key}`)}
          </Link>
        );
      })}
    </nav>
  );
}
