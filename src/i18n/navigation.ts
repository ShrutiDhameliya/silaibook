import { createNavigation } from "next-intl/navigation";
import { routing } from "./routing";

// Locale-aware Link / router. With localePrefix "never", switching locale
// writes NEXT_LOCALE and the proxy redirects back to the unprefixed URL.
export const { Link, redirect, usePathname, useRouter, getPathname } = createNavigation(routing);