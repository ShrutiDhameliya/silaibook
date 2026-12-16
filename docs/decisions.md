# SilaiBook decisions

These decisions refine `docs/blueprint.md`. Where they differ, this file wins. Later phases must follow them.

## Stack
Latest stable Next.js (App Router), TypeScript strict, Tailwind (CSS-based config), shadcn/ui, Motion, Supabase, Zod, React Hook Form, TanStack Query, next-intl (en, hi, gu), PWA, Vitest, Playwright. Package manager: npm.
Follow the conventions of the installed versions (for example `proxy.ts` instead of `middleware.ts`). Verify against the installed version's docs, not memory.

## Database
1. **Staff never read phone numbers or link tokens.**
   - `customer_contacts` (owner only) holds customer phones.
   - `appointment_contacts` (owner only) holds booking phones and the booking token.
   - `order_tokens` (owner only) holds order link tokens, because the customer page shows amounts.
   - Members can read `customers` (name, notes) and `appointments` (no phone, no token).
   - No `security_invoker` views over owner-only tables: they return no rows to staff.
2. **Owner-only money:** `order_amounts` and `payments`. The advance is a `payments` row with `kind = 'advance'`.
3. **Only the owner creates and edits orders.**
   - Staff change status only, through `public.update_order_status(order_id, status)`.
   - The function checks membership. A trigger on `orders` checks allowed transitions, so it applies to every caller.
   - `orders.status` and `orders.design_version` have no client write grant (column-level grants).
4. **Design versions.**
   - `orders.design_version` starts at 1.
   - It increases when `garment_type`, `design_notes` or `measurement_id` change, or when `cloth` or `design` media is added or removed. Voice notes do not count.
   - If the status is `confirmed` at that moment, it goes back to `created`. The customer must confirm again.
   - `confirmed` needs a confirmation with response `confirmed` for the current version.
   - `cutting` needs the same, checked by the trigger.
   - If the design changes after cutting starts, the status stays. The UI must warn that the current version is unconfirmed.
   - One response per order and version (`unique (order_id, design_version)`).
5. **Allowed transitions:** created>confirmed (only by customer response), confirmed>cutting, cutting>stitching, stitching>trial, trial>ready, trial>stitching, ready>delivered. `confirmed>created` happens only automatically on a design change.
6. **Same-boutique rule.** Every child row has `boutique_id` and a composite foreign key `(parent_id, boutique_id)` to the parent's `(id, boutique_id)`. Orders also check that the measurement belongs to the same customer.
7. **Customer and public actions** (`respond_to_design`, and later booking) are database functions callable only by `service_role`. Next.js server actions call them with the service key after validating the token and rate limit.
8. **Measurements are append-only.** A new measurement is a new row. Orders point to one row, so old orders keep their values.
9. **One boutique per user** in v1 (`unique (user_id)` on `members`). Members are written only by `create_boutique` and by the service role (staff invites, Phase 6).
10. **Deny by default.** Every table has RLS enabled. `anon` has no table grants. `authenticated` gets explicit grants only. Every new table migration must enable RLS, revoke default grants and add policies.
11. Order deletion is not exposed to clients. Customer deletion and data erasure are a Phase 6 function.
12. Tokens are 64 hex characters from two `gen_random_uuid()` values (no extension needed).

## Assumptions to revisit
- Staff cannot insert measurements (owner only). Easy to widen.
- `boutiques.upi_id` is readable by staff. It is shown publicly to customers anyway.
- Appointment statuses: `pending`, `accepted`, `rejected`, `cancelled`. An owner reschedule changes the time and sets `accepted`.

## Storage
Private buckets `order-media` and `booking-photos`. Path: `{boutique_id}/{order_id or appointment_id}/{uuid}.{ext}`. Members can read (for signed URLs). Only the owner uploads order media. Booking photos are uploaded by the server with the service key.

## Auth (Phase 1)
- Google sign-in through Supabase Auth (PKCE). `/login` starts it in the browser; `/auth/callback` exchanges the code on the server and only redirects to same-site paths (`src/lib/safe-next.ts`).
- `src/proxy.ts` refreshes the session on `/app/*`, `/onboarding`, `/login` and `/auth/*`, and redirects signed-out users to `/login?next=...`. It copies refreshed cookies and the cache headers from `@supabase/ssr` onto every response, including redirects.
- Identity on the server comes only from `supabase.auth.getClaims()` (verified JWT), never `getSession()`.
- `getMembership()` (`src/lib/auth.ts`) reads the user's `members` row and boutique through RLS. `/app` requires a membership, otherwise it redirects to `/onboarding`. `/onboarding` calls `create_boutique` and redirects to `/app` if the user already has a shop.
- Hiding owner-only navigation from staff is UX only. RLS and owner-only tables are the protection.
- Env names: `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SERVICE_ROLE_KEY` (server only, not used yet). See `.env.example`.
- `cacheComponents` and `partialPrefetching` are on (written by `create-next-app` 16.5.1 into `next.config.ts`). Session reads sit inside `<Suspense>`, so `/app` and `/onboarding` prerender only a skeleton shell; user data streams per request. A `redirect()` inside the streamed part arrives with status 200 and is followed on the client. The proxy's sign-in redirect is a real 307.
- **Session reads start with `await io()`** (from `next/cache`). `getClaims()` and every Supabase `.from()`/`.rpc()` compare token expiry with the current time. With Partial Prefetching, `cookies()` can resolve during a runtime prerender, so that time read raised `blocking-prerender-current-time` on `/app`. `io()` keeps the rest out of every prerender (docs: `messages/blocking-prerender-current-time.md`, `functions/io.md`). Never use `"use cache"` on code that reads the session. `instant = false` does not fix this error (same doc).

## Phase 2 decisions (approved)
- **Customer delete:** owner only, and only for customers with no orders (the `orders` foreign key already blocks the rest). Deleting removes the phone and measurements. Erasure of customers with orders stays a Phase 6 function. This narrows decision 11.
- **Measurements:** owner only in Phase 2 (keeps the assumption above).
- **Garments (inches, 0.25 steps, 1 to 80, at least one field):** blouse, kurti, salwar or pant, lehenga or chaniya, gown, men's shirt, men's pant, other (up to 15 label/value pairs). Field lists as approved in the Phase 2 plan.

## Languages (Phase 2, step A)
- next-intl 4.17.3 with `localePrefix: "never"`. All pages live under `src/app/[locale]/`; the proxy rewrites `/app` to `/<locale>/app`, so blueprint URLs never show a locale. `/auth/callback` stays outside `[locale]`.
- Locale order: saved `NEXT_LOCALE` cookie (1 year), then `Accept-Language`, then English. A URL with a prefix (`/gu/app`) only switches language: next-intl saves the cookie and redirects to `/app`. The language switcher uses this.
- The locale is read with `next/root-params`, so each page prerenders once per locale (`generateStaticParams` in the root layout lists all three).
- `next/root-params` is not available in Server Actions or Route Handlers. Actions and Zod schemas return **message keys** (e.g. `slugTaken`, `Validation.*`), and components translate them. Never translate in an action.
- `timeZone` is fixed to `Asia/Kolkata`. Do not use `useNow` or relative time on the server: it reads the clock during prerender.
- **Proxy order:** the Supabase refresh runs before next-intl builds its response, on session paths only. next-intl copies the request headers into its rewrite, so refreshed cookies must already be on the request, or Server Components would refresh again with a used refresh token. The refreshed cookies and the `@supabase/ssr` cache headers are then applied to next-intl's response and to every redirect (`applySession`). Covered by `src/proxy.test.ts`.
- **Deploy rule:** the same URL renders different languages, and Next sends `Cache-Control: s-maxage=31536000` for static pages without `Vary: Cookie`. Next overrides a `Vary` set in the proxy or in `next.config.ts` (tried, removed). Vercel and `next start` cache by the rewritten path (`/gu/login`), which is correct. Any other CDN in front must key on `NEXT_LOCALE` or bypass HTML. Phase 7 deploy guide.
## Local testing
Docker and the Supabase CLI were not usable in the first build sandbox. SQL tests use PGlite through Vitest, with a stub of Supabase's `auth`, roles and `storage` schemas (`supabase/tests/setup.sql`). Run `npm test`.

### Verified by automated tests (ran and passed)
- All migrations apply in order on PGlite 0.6.3 (PostgreSQL 19.0 in WASM).
- RLS is enabled on every public table; `anon` reads nothing and cannot call `app` functions.
- Boutique isolation; users without membership see nothing.
- Staff read shop data but get no rows from `customer_contacts`, `appointment_contacts`, `order_tokens`, `order_amounts`, `payments`; staff cannot create or edit orders, customers, payments, members, boutique settings or appointments.
- Column grants: clients cannot write `orders.status`, `orders.design_version`, `boutiques.plan`, `boutiques.deletion_requested_at`.
- Status transitions, design confirmation, design version bumps and reverts, one response per version, status history.
- `create_boutique`: needs a signed-in user, valid slug, one boutique per user; duplicate errors name `boutiques_slug_key` and `members_user_id_key` (the onboarding action relies on these names).
- Same-boutique composite foreign keys, and measurement belongs to the order's customer.
- App logic without Supabase (`src/lib/auth-logic.test.ts`): open-redirect guard, slug validation matching the database check, staff navigation hides Reports and Settings.
- Against `next start` (manual HTTP probe, signed out): `/app`, `/app/*` and `/onboarding` return 307 to `/login?next=...`; `/auth/callback` without a valid code returns 307 to `/login?error=callback` with `Cache-Control: private, no-store`; a `next=//evil.example` is ignored.

### Needs a real Supabase project (not verified)
- Google OAuth end to end: provider setup, redirect URL allow list, PKCE code verifier cookie, `exchangeCodeForSession`.
- Session cookies: names, chunking, refresh in `proxy.ts`, cache headers on refreshed responses, sign-out clearing cookies.
- `getClaims()` against the project's signing keys; a tampered session cookie must be rejected.
- PostgREST: column privileges through the API, RPC exposure of `create_boutique` and `update_order_status`, the `members` to `boutiques` embed used by `getMembership()`, and that service-role-only functions are not callable with the publishable key.
- The real `auth.users` and `auth.uid()`; the test stub only imitates them.
- Storage API, the real `storage` schema and policies, signed URLs.
- Realtime, extensions that Supabase preinstalls, and the Postgres major version: PGlite runs 19.0, a Supabase project usually runs an older major. Apply the migrations there once.
- Partial Prerendering with a signed-in user: the streamed `/app` content must never be served to another user from a shared cache.
## Translations: needs native review
Every Hindi and Gujarati string below was written by the AI assistant and **needs native review** before launch, especially tailoring terms. Regenerate this list when messages change.

| Key | English | Hindi (needs native review) | Gujarati (needs native review) |
| --- | --- | --- | --- |
| `Common.language` | Language | भाषा | ભાષા |
| `Common.loading` | Loading | लोड हो रहा है | લોડ થઈ રહ્યું છે |
| `Common.tryAgain` | Try again | फिर से कोशिश करें | ફરી પ્રયાસ કરો |
| `Common.somethingWrong` | Something went wrong | कुछ गड़बड़ हो गई | કંઈક ખોટું થયું |
| `Home.tagline` | Orders, measurements and bookings for tailors and boutiques. | दर्ज़ियों और बुटीक के लिए ऑर्डर, नाप और बुकिंग। | દરજી અને બુટિક માટે ઓર્ડર, માપ અને બુકિંગ. |
| `Home.signIn` | Sign in | साइन इन करें | સાઇન ઇન કરો |
| `Login.title` | Sign in | साइन इन करें | સાઇન ઇન કરો |
| `Login.intro` | Sign in to manage orders, measurements and bookings. | ऑर्डर, नाप और बुकिंग संभालने के लिए साइन इन करें। | ઓર્ડર, માપ અને બુકિંગ સંભાળવા માટે સાઇન ઇન કરો. |
| `Login.google` | Continue with Google | Google से जारी रखें | Google થી આગળ વધો |
| `Login.opening` | Opening Google… | Google खुल रहा है… | Google ખુલી રહ્યું છે… |
| `Login.errors.callback` | Sign-in did not finish. Please try again. | साइन इन पूरा नहीं हुआ। कृपया फिर से कोशिश करें। | સાઇન ઇન પૂરું ન થયું. કૃપા કરીને ફરી પ્રયાસ કરો. |
| `Login.errors.start` | Could not start Google sign-in. Please try again. | Google साइन इन शुरू नहीं हो सका। कृपया फिर से कोशिश करें। | Google સાઇન ઇન શરૂ ન થઈ શક્યું. કૃપા કરીને ફરી પ્રયાસ કરો. |
| `Onboarding.title` | Set up your shop | अपनी दुकान सेट करें | તમારી દુકાન સેટ કરો |
| `Onboarding.intro` | You can change these later in settings. | आप इन्हें बाद में सेटिंग्स में बदल सकते हैं। | તમે આ પછીથી સેટિંગ્સમાં બદલી શકો છો. |
| `Onboarding.name` | Shop name | दुकान का नाम | દુકાનનું નામ |
| `Onboarding.slug` | Booking link | बुकिंग लिंक | બુકિંગ લિંક |
| `Onboarding.slugHint` | Customers use this link to book appointments. | ग्राहक इस लिंक से अपॉइंटमेंट बुक करते हैं। | ગ્રાહકો આ લિંકથી એપોઇન્ટમેન્ટ બુક કરે છે. |
| `Onboarding.submit` | Create shop | दुकान बनाएँ | દુકાન બનાવો |
| `Onboarding.submitting` | Creating… | बन रही है… | બની રહી છે… |
| `Onboarding.signedInAs` | Signed in as {email}. | {email} से साइन इन किया है। | {email} થી સાઇન ઇન કર્યું છે. |
| `Onboarding.signedInFallback` | Signed in with Google. | Google से साइन इन किया है। | Google થી સાઇન ઇન કર્યું છે. |
| `Onboarding.signOut` | Sign out | साइन आउट | સાઇન આઉટ |
| `Onboarding.loadError` | We could not load your account. Please try again. | आपका खाता लोड नहीं हो सका। कृपया फिर से कोशिश करें। | તમારું ખાતું લોડ ન થઈ શક્યું. કૃપા કરીને ફરી પ્રયાસ કરો. |
| `Onboarding.errors.invalid` | Please check the shop name and link. | कृपया दुकान का नाम और लिंक जाँचें। | કૃપા કરીને દુકાનનું નામ અને લિંક તપાસો. |
| `Onboarding.errors.generic` | Could not create your shop. Please try again. | आपकी दुकान नहीं बन सकी। कृपया फिर से कोशिश करें। | તમારી દુકાન બની ન શકી. કૃપા કરીને ફરી પ્રયાસ કરો. |
| `Validation.nameRequired` | Enter your shop name. | अपनी दुकान का नाम लिखें। | તમારી દુકાનનું નામ લખો. |
| `Validation.nameTooLong` | Use 120 characters or fewer. | ज़्यादा से ज़्यादा 120 अक्षर लिखें। | વધુમાં વધુ 120 અક્ષર લખો. |
| `Validation.slugEnglish` | Type your link in English letters, for example rani-boutique. | अपना लिंक अंग्रेज़ी अक्षरों में लिखें, जैसे rani-boutique. | તમારી લિંક અંગ્રેજી અક્ષરોમાં લખો, જેમ કે rani-boutique. |
| `Validation.slugFormat` | Use 3 to 40 lowercase letters, numbers or hyphens. Start and end with a letter or number. | 3 से 40 छोटे अंग्रेज़ी अक्षर, अंक या हाइफ़न (-) लिखें। शुरुआत और अंत अक्षर या अंक से करें। | 3 થી 40 નાના અંગ્રેજી અક્ષર, અંક અથવા હાઇફન (-) લખો. શરૂઆત અને અંત અક્ષર અથવા અંકથી કરો. |
| `Validation.slugTaken` | This link is taken. Try another. | यह लिंक पहले से लिया हुआ है। कोई दूसरा आज़माएँ। | આ લિંક પહેલેથી લેવાયેલી છે. બીજી અજમાવો. |
| `App.navLabel` | Main | मुख्य | મુખ્ય |
| `App.nav.today` | Today | आज | આજે |
| `App.nav.orders` | Orders | ऑर्डर | ઓર્ડર |
| `App.nav.customers` | Customers | ग्राहक | ગ્રાહકો |
| `App.nav.calendar` | Calendar | कैलेंडर | કેલેન્ડર |
| `App.nav.appointments` | Appointments | अपॉइंटमेंट | એપોઇન્ટમેન્ટ |
| `App.nav.reports` | Reports | रिपोर्ट | રિપોર્ટ |
| `App.nav.settings` | Settings | सेटिंग्स | સેટિંગ્સ |
| `App.role.owner` | Owner | मालिक | માલિક |
| `App.role.staff` | Staff | स्टाफ़ | સ્ટાફ |
| `App.signOut` | Sign out | साइन आउट | સાઇન આઉટ |
| `App.loadError` | We could not load this page. Check your connection and try again. | यह पेज लोड नहीं हो सका। अपना इंटरनेट जाँचें और फिर से कोशिश करें। | આ પેજ લોડ ન થઈ શક્યું. તમારું ઇન્ટરનેટ તપાસો અને ફરી પ્રયાસ કરો. |
| `Today.title` | Today | आज | આજે |
| `Today.deliveries` | Today's deliveries | आज की डिलीवरी | આજની ડિલિવરી |
| `Today.deliveriesEmpty` | No deliveries due today. | आज कोई डिलीवरी नहीं है। | આજે કોઈ ડિલિવરી નથી. |
| `Today.trials` | Trials | ट्रायल | ટ્રાયલ |
| `Today.trialsEmpty` | No trials today. | आज कोई ट्रायल नहीं है। | આજે કોઈ ટ્રાયલ નથી. |
| `Today.bookings` | Bookings | बुकिंग | બુકિંગ |
| `Today.bookingsEmpty` | No bookings today. | आज कोई बुकिंग नहीं है। | આજે કોઈ બુકિંગ નથી. |
| `Today.money` | Pending money | बाकी पैसे | બાકી પૈસા |
| `Today.moneyEmpty` | No pending payments. | कोई भुगतान बाकी नहीं है। | કોઈ ચુકવણી બાકી નથી. |
| `LOCALE_LABELS` (src/i18n/routing.ts) | English | ?????? | ??????? |
