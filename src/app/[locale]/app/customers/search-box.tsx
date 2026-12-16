"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { useRouter } from "@/i18n/navigation";
import { inputClass } from "@/components/form-styles";

// Updates ?q= 300ms after typing stops. The list re-renders on the server.
export function SearchBox({ initial, phoneSearch }: { initial: string; phoneSearch: boolean }) {
  const t = useTranslations("Customers");
  const router = useRouter();
  const [value, setValue] = useState(initial);
  const [pending, startTransition] = useTransition();
  const first = useRef(true);

  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    const id = setTimeout(() => {
      const q = value.trim();
      startTransition(() => router.replace({ pathname: "/app/customers", query: q ? { q } : {} }));
    }, 300);
    return () => clearTimeout(id);
  }, [value, router]);

  return (
    <div className="relative flex-1">
      <label htmlFor="customer-search" className="sr-only">{t("searchLabel")}</label>
      <input
        id="customer-search"
        type="search"
        inputMode="search"
        autoComplete="off"
        maxLength={100}
        className={inputClass}
        placeholder={phoneSearch ? t("searchPlaceholderOwner") : t("searchPlaceholder")}
        value={value}
        onChange={(e) => setValue(e.target.value)}
        aria-busy={pending}
      />
    </div>
  );
}
