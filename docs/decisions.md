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
## Customers and measurements (Phase 2, step B)
- Migration `0008_customers_phase2.sql`: `create_customer` and `update_customer` (SECURITY INVOKER, owner only, boutique from the caller's membership, customer and phone in one statement), `grant delete` on `customers` with an owner-only policy for customers with no orders. Delete cascades to `customer_contacts` and `measurements`.
- Phones are stored normalised: 10-digit Indian mobiles become `+91` plus the number (`src/lib/customers/schema.ts`). A duplicate phone in one boutique is error `23505` on `customer_contacts_boutique_id_phone_key`; the app shows `Validation.phoneTaken`.
- Staff never receive phones: `src/lib/customers/data.ts` queries `customer_contacts` only when `can(role, "customer.viewPhone")`, and the view object has no `phone` key for staff. RLS returns no rows to staff as a second guard. Covered by `src/lib/customers/data.test.ts`.
- Search: `?q=` by name for everyone (NFC, LIKE wildcards escaped, `*` removed because PostgREST treats it as `%`), plus phone digits for the owner. At most 50 results.
- Delete returns 0 rows (RLS) for customers with orders; the action then reports `hasOrders`.
- `measurements.values` shape: `{ "<field>": number }` for standard garments, `{ "custom": [{ "label", "value" }] }` for "other". Field keys in `src/lib/measurements/garments.ts`. Kurti and gown use the blouse keys `front_neck` / `back_neck` ("neck depth").
- Server actions: `await io()`, `getMembership()`, `can()`, Zod, then the database. They return message keys only.
- Vitest aliases `server-only` to a stub (`src/test/server-only-stub.ts`) so server modules can be unit-tested.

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

- Phase 2 (`supabase/tests/customers.test.ts`): `create_customer`/`update_customer` run as invoker, only `authenticated` may execute them; owner creates and edits in their own boutique; staff, users without a shop and other owners are refused; duplicate or invalid phone rolls back the whole call; adding, changing and removing a phone; owner deletes a customer with no orders and the phone and measurements go too; customers with orders are not deleted (RLS, and the foreign key when RLS is bypassed); staff and other owners delete nothing; measurements stay append-only and owner-only.
- Phase 2 app logic: customer and measurement schemas, phone normalisation, search escaping, role rules, staff data layer never queries phones, onboarding hint rule, proxy composition, message files in sync.

### Needs a real Supabase project (not verified)
- Google OAuth end to end: provider setup, redirect URL allow list, PKCE code verifier cookie, `exchangeCodeForSession`.
- Session cookies: names, chunking, refresh in `proxy.ts`, cache headers on refreshed responses, sign-out clearing cookies.
- `getClaims()` against the project's signing keys; a tampered session cookie must be rejected.
- PostgREST: column privileges through the API, RPC exposure of `create_boutique` and `update_order_status`, the `members` to `boutiques` embed used by `getMembership()`, and that service-role-only functions are not callable with the publishable key.
- The real `auth.users` and `auth.uid()`; the test stub only imitates them.
- Storage API, the real `storage` schema and policies, signed URLs.
- Realtime, extensions that Supabase preinstalls, and the Postgres major version: PGlite runs 19.0, a Supabase project usually runs an older major. Apply the migrations there once.
- Partial Prerendering with a signed-in user: the streamed `/app` content must never be served to another user from a shared cache.
- Phase 2: `create_customer`, `update_customer` and the customer delete through PostgREST (RPC exposure, error codes and constraint names in `error.message`); RLS with a real JWT; Unicode `ilike` search with the project's collation; a staff session's network responses contain no phone numbers (manual check).

## Translations: needs native review
Every Hindi and Gujarati string below was written by the AI assistant and **needs native review** before launch, especially garment and measurement terms (`Garments.*`, `Fields.*`). Regenerate this list when messages change.

| Key | English | Hindi (needs native review) | Gujarati (needs native review) |
| --- | --- | --- | --- |
| `Common.language` | Language | भाषा | ભાષા |
| `Common.loading` | Loading | लोड हो रहा है | લોડ થઈ રહ્યું છે |
| `Common.tryAgain` | Try again | फिर से कोशिश करें | ફરી પ્રયાસ કરો |
| `Common.somethingWrong` | Something went wrong | कुछ गड़बड़ हो गई | કંઈક ખોટું થયું |
| `Common.save` | Save | सेव करें | સેવ કરો |
| `Common.saving` | Saving… | सेव हो रहा है… | સેવ થઈ રહ્યું છે… |
| `Common.cancel` | Cancel | रद्द करें | રદ કરો |
| `Common.back` | Back | वापस | પાછા |
| `Common.delete` | Delete | हटाएँ | કાઢી નાખો |
| `Common.deleting` | Deleting… | हटाया जा रहा है… | કાઢી રહ્યા છીએ… |
| `Common.edit` | Edit | बदलें | બદલો |
| `Common.ownerOnly` | Only the shop owner can do this. | यह सिर्फ़ दुकान के मालिक कर सकते हैं। | આ ફક્ત દુકાનના માલિક કરી શકે છે. |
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
| `Validation.customerNameRequired` | Enter the customer's name. | ग्राहक का नाम लिखें। | ગ્રાહકનું નામ લખો. |
| `Validation.customerNameTooLong` | Use 120 characters or fewer. | ज़्यादा से ज़्यादा 120 अक्षर लिखें। | વધુમાં વધુ 120 અક્ષર લખો. |
| `Validation.notesTooLong` | Use 2000 characters or fewer. | ज़्यादा से ज़्यादा 2000 अक्षर लिखें। | વધુમાં વધુ 2000 અક્ષર લખો. |
| `Validation.phoneInvalid` | Enter a phone number with 10 digits, for example 98765 43210. | 10 अंकों का फ़ोन नंबर लिखें, जैसे 98765 43210. | 10 અંકનો ફોન નંબર લખો, જેમ કે 98765 43210. |
| `Validation.phoneTaken` | Another customer already has this phone number. | यह फ़ोन नंबर पहले से किसी दूसरे ग्राहक का है। | આ ફોન નંબર પહેલેથી બીજા ગ્રાહકનો છે. |
| `Validation.measurementNumber` | Enter a number, for example 34.5. | संख्या लिखें, जैसे 34.5 | આંકડો લખો, જેમ કે 34.5 |
| `Validation.measurementRange` | Enter between 1 and 80 inches. | 1 से 80 इंच के बीच लिखें। | 1 થી 80 ઇંચ વચ્ચે લખો. |
| `Validation.measurementStep` | Use steps of 0.25 (for example 34, 34.25, 34.5, 34.75). | 0.25 के हिसाब से लिखें (जैसे 34, 34.25, 34.5, 34.75)। | 0.25 ના ગાળે લખો (જેમ કે 34, 34.25, 34.5, 34.75). |
| `Validation.measurementRequired` | Enter at least one measurement. | कम से कम एक नाप लिखें। | ઓછામાં ઓછું એક માપ લખો. |
| `Validation.customValueRequired` | Enter a value. | नाप लिखें। | માપ લખો. |
| `Validation.garmentInvalid` | Choose a garment type. | कपड़े का प्रकार चुनें। | કપડાનો પ્રકાર પસંદ કરો. |
| `Validation.customLabelRequired` | Enter a name for this measurement. | इस नाप का नाम लिखें। | આ માપનું નામ લખો. |
| `Validation.customLabelTooLong` | Use 40 characters or fewer. | ज़्यादा से ज़्यादा 40 अक्षर लिखें। | વધુમાં વધુ 40 અક્ષર લખો. |
| `Validation.customTooMany` | Use up to 15 measurements. | ज़्यादा से ज़्यादा 15 नाप लिखें। | વધુમાં વધુ 15 માપ લખો. |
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
| `Customers.title` | Customers | ग्राहक | ગ્રાહકો |
| `Customers.searchLabel` | Search customers | ग्राहक खोजें | ગ્રાહક શોધો |
| `Customers.searchPlaceholderOwner` | Name or phone | नाम या फ़ोन | નામ અથવા ફોન |
| `Customers.searchPlaceholder` | Name | नाम | નામ |
| `Customers.new` | New customer | नया ग्राहक | નવો ગ્રાહક |
| `Customers.empty` | No customers yet. | अभी कोई ग्राहक नहीं है। | હજી કોઈ ગ્રાહક નથી. |
| `Customers.emptyOwner` | Add your first customer to save measurements. | नाप सेव करने के लिए अपना पहला ग्राहक जोड़ें। | માપ સેવ કરવા માટે તમારો પહેલો ગ્રાહક ઉમેરો. |
| `Customers.emptyStaff` | The owner has not added customers yet. | मालिक ने अभी कोई ग्राहक नहीं जोड़ा है। | માલિકે હજી કોઈ ગ્રાહક ઉમેર્યો નથી. |
| `Customers.noResults` | No customers match “{q}”. | “{q}” से कोई ग्राहक नहीं मिला। | “{q}” માટે કોઈ ગ્રાહક મળ્યો નથી. |
| `Customers.limitNote` | Showing the first {count}. Search to narrow down. | पहले {count} दिखाए गए हैं। कम करने के लिए खोजें। | પહેલા {count} બતાવ્યા છે. ઓછા કરવા માટે શોધો. |
| `Customers.updated` | Updated {date} | {date} को बदला गया | {date} એ બદલાયું |
| `Customers.name` | Name | नाम | નામ |
| `Customers.phone` | Phone | फ़ोन | ફોન |
| `Customers.phoneHint` | 10-digit mobile number. Only the owner sees it. | 10 अंकों का मोबाइल नंबर। सिर्फ़ मालिक देख सकते हैं। | 10 અંકનો મોબાઇલ નંબર. ફક્ત માલિક જોઈ શકે છે. |
| `Customers.notes` | Notes | नोट्स | નોંધ |
| `Customers.notesHint` | Staff can see notes. | स्टाफ़ भी नोट्स देख सकता है। | સ્ટાફ પણ નોંધ જોઈ શકે છે. |
| `Customers.noPhone` | No phone saved | कोई फ़ोन सेव नहीं है | કોઈ ફોન સેવ નથી |
| `Customers.noNotes` | No notes | कोई नोट नहीं | કોઈ નોંધ નથી |
| `Customers.createTitle` | New customer | नया ग्राहक | નવો ગ્રાહક |
| `Customers.editTitle` | Edit customer | ग्राहक बदलें | ગ્રાહક બદલો |
| `Customers.create` | Save customer | ग्राहक सेव करें | ગ્રાહક સેવ કરો |
| `Customers.call` | Call | कॉल करें | ફોન કરો |
| `Customers.deleteTitle` | Delete {name}? | {name} को हटाएँ? | {name} ને કાઢી નાખવા છે? |
| `Customers.deleteBody` | This removes the customer, their phone number and all measurements. It cannot be undone. | इससे ग्राहक, उनका फ़ोन नंबर और सारे नाप हट जाएँगे। इसे वापस नहीं लाया जा सकता। | આનાથી ગ્રાહક, તેમનો ફોન નંબર અને બધા માપ નીકળી જશે. આ પાછું લાવી શકાશે નહીં. |
| `Customers.deleteConfirm` | Delete customer | ग्राहक हटाएँ | ગ્રાહક કાઢી નાખો |
| `Customers.notFoundTitle` | Customer not found | ग्राहक नहीं मिला | ગ્રાહક મળ્યો નથી |
| `Customers.notFoundBody` | This customer does not exist or was deleted. | यह ग्राहक मौजूद नहीं है या हटा दिया गया है। | આ ગ્રાહક નથી અથવા કાઢી નાખવામાં આવ્યો છે. |
| `Customers.backToList` | Back to customers | ग्राहकों पर वापस | ગ્રાહકો પર પાછા |
| `Customers.loadError` | We could not load customers. Check your connection and try again. | ग्राहक लोड नहीं हो सके। अपना इंटरनेट जाँचें और फिर से कोशिश करें। | ગ્રાહકો લોડ ન થઈ શક્યા. તમારું ઇન્ટરનેટ તપાસો અને ફરી પ્રયાસ કરો. |
| `Customers.errors.forbidden` | Only the shop owner can do this. | यह सिर्फ़ दुकान के मालिक कर सकते हैं। | આ ફક્ત દુકાનના માલિક કરી શકે છે. |
| `Customers.errors.notFound` | This customer no longer exists. | यह ग्राहक अब मौजूद नहीं है। | આ ગ્રાહક હવે નથી. |
| `Customers.errors.hasOrders` | This customer has orders, so they cannot be deleted. | इस ग्राहक के ऑर्डर हैं, इसलिए इन्हें हटाया नहीं जा सकता। | આ ગ્રાહકના ઓર્ડર છે, તેથી તેમને કાઢી શકાય નહીં. |
| `Customers.errors.invalid` | Please check the details. | कृपया जानकारी जाँचें। | કૃપા કરીને વિગતો તપાસો. |
| `Customers.errors.generic` | Could not save. Please try again. | सेव नहीं हो सका। कृपया फिर से कोशिश करें। | સેવ ન થઈ શક્યું. કૃપા કરીને ફરી પ્રયાસ કરો. |
| `Measurements.title` | Measurements | नाप | માપ |
| `Measurements.add` | Add measurement | नाप जोड़ें | માપ ઉમેરો |
| `Measurements.chooseGarment` | Choose a garment | कपड़ा चुनें | કપડું પસંદ કરો |
| `Measurements.empty` | No measurements yet. | अभी कोई नाप नहीं है। | હજી કોઈ માપ નથી. |
| `Measurements.emptyOwner` | Add the first measurement for this customer. | इस ग्राहक का पहला नाप जोड़ें। | આ ગ્રાહકનું પહેલું માપ ઉમેરો. |
| `Measurements.latest` | Latest | सबसे नया नाप | છેલ્લું માપ |
| `Measurements.taken` | Taken {date} | {date} को लिया गया | {date} એ લીધું |
| `Measurements.history` | History ({count}) | पुराने नाप ({count}) | જૂના માપ ({count}) |
| `Measurements.changed` | changed | बदला | બદલાયું |
| `Measurements.newTitle` | New {garment} measurement | {garment} का नया नाप | {garment} નું નવું માપ |
| `Measurements.copyPrevious` | Copy previous | पिछला नाप कॉपी करें | પાછલું માપ કૉપિ કરો |
| `Measurements.copyPreviousHint` | Fills the form from {date}. Saving adds a new record; old ones stay. | {date} का नाप भर देता है। सेव करने पर नया रिकॉर्ड बनेगा; पुराने रहेंगे। | {date} નું માપ ભરી દે છે. સેવ કરવાથી નવો રેકોર્ડ બનશે; જૂના રહેશે. |
| `Measurements.noPrevious` | No previous {garment} measurement to copy. | कॉपी करने के लिए {garment} का कोई पिछला नाप नहीं है। | કૉપિ કરવા માટે {garment} નું કોઈ પાછલું માપ નથી. |
| `Measurements.save` | Save measurement | नाप सेव करें | માપ સેવ કરો |
| `Measurements.saving` | Saving… | सेव हो रहा है… | સેવ થઈ રહ્યું છે… |
| `Measurements.appendOnlyNote` | Measurements are never edited. Each save adds a new record, so old orders keep their sizes. | नाप कभी बदले नहीं जाते। हर बार सेव करने पर नया रिकॉर्ड बनता है, ताकि पुराने ऑर्डर के नाप वैसे ही रहें। | માપ ક્યારેય બદલાતા નથી. દરેક વખતે સેવ કરવાથી નવો રેકોર્ડ બને છે, જેથી જૂના ઓર્ડરના માપ એમ જ રહે. |
| `Measurements.customLabel` | Name | नाम | નામ |
| `Measurements.customValue` | Inches | इंच | ઇંચ |
| `Measurements.addRow` | Add row | पंक्ति जोड़ें | લાઇન ઉમેરો |
| `Measurements.removeRow` | Remove row {n} | पंक्ति {n} हटाएँ | લાઇન {n} કાઢો |
| `Measurements.inches` | inches | इंच | ઇંચ |
| `Measurements.errors.forbidden` | Only the shop owner can do this. | यह सिर्फ़ दुकान के मालिक कर सकते हैं। | આ ફક્ત દુકાનના માલિક કરી શકે છે. |
| `Measurements.errors.notFound` | This customer no longer exists. | यह ग्राहक अब मौजूद नहीं है। | આ ગ્રાહક હવે નથી. |
| `Measurements.errors.generic` | Could not save. Please try again. | सेव नहीं हो सका। कृपया फिर से कोशिश करें। | સેવ ન થઈ શક્યું. કૃપા કરીને ફરી પ્રયાસ કરો. |
| `Measurements.unit` | in | इंच | ઇંચ |
| `Garments.blouse` | Blouse | ब्लाउज़ | બ્લાઉઝ |
| `Garments.kurti` | Kurti | कुर्ती | કુર્તી |
| `Garments.salwar` | Salwar / pant | सलवार / पैंट | સલવાર / પેન્ટ |
| `Garments.lehenga` | Lehenga / chaniya | लहंगा / चनिया | લહેંગા / ચણિયો |
| `Garments.gown` | Gown | गाउन | ગાઉન |
| `Garments.mens_shirt` | Men's shirt | पुरुषों की शर्ट | પુરુષોનો શર્ટ |
| `Garments.mens_pant` | Men's pant | पुरुषों की पैंट | પુરુષોનું પેન્ટ |
| `Garments.other` | Other | अन्य | અન્ય |
| `Fields.length` | Length | लंबाई | લંબાઈ |
| `Fields.bust` | Bust | बस्ट (छाती) | છાતી (બસ્ટ) |
| `Fields.upper_bust` | Upper bust | ऊपरी बस्ट | ઉપરની છાતી |
| `Fields.chest` | Chest | छाती | છાતી |
| `Fields.waist` | Waist | कमर | કમર |
| `Fields.hip` | Hip | हिप (कूल्हा) | હિપ (થાપા) |
| `Fields.shoulder` | Shoulder | कंधा | ખભો |
| `Fields.sleeve_length` | Sleeve length | आस्तीन की लंबाई | બાંયની લંબાઈ |
| `Fields.sleeve_round` | Sleeve round | आस्तीन की गोलाई | બાંયનો ઘેરાવો |
| `Fields.armhole` | Armhole | आर्महोल (मोढ़ा) | આર્મહોલ (મોઢું) |
| `Fields.front_neck` | Front neck depth | आगे गले की गहराई | આગળના ગળાની ઊંડાઈ |
| `Fields.back_neck` | Back neck depth | पीछे गले की गहराई | પાછળના ગળાની ઊંડાઈ |
| `Fields.slit` | Slit | चाक (स्लिट) | ચીરો (સ્લિટ) |
| `Fields.thigh` | Thigh | जांघ | જાંઘ |
| `Fields.knee` | Knee | घुटना | ઘૂંટણ |
| `Fields.calf` | Calf | पिंडली | પિંડી |
| `Fields.bottom` | Bottom (mohri) | मोहरी | મોરી |
| `Fields.collar` | Collar | कॉलर | કોલર |
| `Fields.cuff` | Cuff | कफ़ | કફ |
| `LOCALE_LABELS` (src/i18n/routing.ts) | English | ?????? | ??????? |
