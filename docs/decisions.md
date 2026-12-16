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

## Orders, uploads, customer link (Phase 3)
- Approved: `boutiques.locale` (en/hi/gu, default gu) is the language of customer messages; customer links stop working 30 days after delivery; the customer page shows the shop name only (no customer name); owner edits garment, measurement, notes, due date, total and media; `SITE_URL` is required in production (`src/instrumentation.ts` refuses to start), localhost in development only.
- Migration `0009_orders_phase3.sql`. It REPLACES two objects from earlier migrations (files untouched): the storage policy `order_media_insert` (now checks the whole path `{boutique}/{order}/{uuid}.{ext}`) and `app.order_media_bump()` (skips the version bump only inside `create_order`, so new orders start at version 1).
- `create_order`, `update_order`, `add_order_media`, `remove_order_media`: SECURITY INVOKER, owner only, one transaction each. The browser picks the order id (`grant insert (id)`) so files can be uploaded before the order exists. At least one photo; at most 10 photos and 1 voice note; the last photo cannot be removed.
- Uploads go from the browser straight to the private bucket with the owner's session. Photos are re-encoded to JPEG (max 1600px) in the browser, which also strips EXIF/GPS. Limits: photos 10 MB, voice 5 MB (bucket limit 10 MB; per-type limits checked by `app.check_order_media` from the size and type Storage records). Files uploaded for an order that was never created stay in Storage: Phase 7 cleanup job.
- Inside the app, media are shown with signed URLs (1 hour). `next/image` is not used for private media (its optimiser would cache them).
- Staff never receive amounts, phones or link tokens: `src/lib/orders/data.ts` puts them under `owner`, which does not exist for staff, and never queries `order_amounts`, `payments`, `order_tokens`, `customer_contacts` or `boutiques` for staff (`src/lib/orders/data.test.ts`).
- Customer link `/o/[token]`: token format check, then rate limit, then `get_order_for_link` (service role only) through `src/lib/order-link`. The page receives only `PublicOrder` (no ids, paths, customer, phone, amounts, voice). Photos load from `/o/[token]/media/[n]`: the server signs the path for 60 seconds and streams the image, because a Supabase signed URL contains the storage path (boutique and order ids). Wrong, expired and rate-limited links show the same generic page. Headers on `/o/*`: `X-Robots-Tag: noindex, nofollow`, `Referrer-Policy: no-referrer`, `Cache-Control: private, no-store`.
- Design response: `respond_to_design_version(token, version, response, note)` (service role only) locks the order and refuses a version that is not current (`SB409`), then calls `respond_to_design`. The customer action has no session; it checks the token, Zod, and rate limits per IP and per link. Returns message keys.
- Service role key: only `src/lib/supabase/admin.ts` (imports `server-only`), used by `src/lib/order-link`, `src/lib/rate-limit.ts` and the media route. The build output is scanned for `sb_secret_` (count only).
- Rate limiting (`src/lib/rate-limit.ts`): Postgres fixed window (`app.rate_limits`, `rate_limit_hit`, service role only), shared by all server instances; keys are SHA-256 hashes (no IPs or tokens stored); fails closed. Limits: link view 60/10 min per IP, link photos 300/10 min per IP, responses 10/10 min per IP and 5/hour per link. The client IP comes only from the header the host sets: `x-vercel-forwarded-for` on Vercel, `x-real-ip` elsewhere (the reverse proxy must set it), or `RATE_LIMIT_IP_HEADER`. `X-Forwarded-For` is never read. Without that header (local dev) all clients share one "unknown" bucket.
- WhatsApp: `wa.me/<digits>?text=...`, message built on the server in `boutiques.locale`; without a phone the owner picks the contact.
- Server Actions for customers (`src/lib/order-link/actions.ts`) are the only actions without a session; every other action re-checks session and role with `can()`.

## Status, payments, UPI, calendar (Phase 4)
- Approved: timeline shows Owner / Staff / Customer / Design changed (names come with Phase 6 invites); per-shop order numbers (#1, #2, ...); optional `orders.trial_date`; the ready message gives balance, UPI ID as text and the order link (WhatsApp does not make `upi://` tappable); `/app/settings` holds UPI ID, daily capacity and message language for now; `qrcode` 1.5.4 (MIT) renders the QR as SVG on the server; overpay needs an explicit tick and the database checks it; "Delivered" with a balance due warns the owner only, and the owner's order page marks "Delivered, balance due".
- Migration `0010_status_payments.sql`. It REPLACES: the `upi_id` check of 0002 (`{2,256}` is over Postgres' regex repeat limit of 255, so saving any UPI ID failed; now `{2,255}`), the delete grant and policy on `payments` of 0006 (revoked/dropped), and `public.update_order` of 0009 (voided payments no longer count).
- **Order numbers**: `orders.number`, unique per shop (`orders_boutique_number_key`), assigned by `app.orders_assign_number()` (SECURITY DEFINER, `search_path=''`), which increments `boutiques.order_seq` under the boutique row lock. Clients cannot write `number` or `order_seq`. Existing orders were backfilled by creation time.
- **Status**: only `update_order_status()`; the trigger is the rule. The app's button table (`src/lib/orders/transitions.ts`) is compared pair by pair with `app.valid_transition` in a SQL test. "confirmed" is never a button. Cutting is disabled until the current version is confirmed, and the UI says why.
- **Timeline**: `order_timeline(order)` (invoker). Actor = owner / staff (from `members`), customer (`changed_by` null), or `design_changed` for every `created` that follows `confirmed`, whoever made it.
- **Money**: integer paise in the app (`src/lib/money.ts`). Reads select `amount::text` (PostgREST returns numeric as a float otherwise); writes send text. Display formats the integer rupee part with Intl and appends the paise.
- **Payments are voided, never deleted**: `payments.voided_at`, `voided_by`; `void_payment()` (SECURITY DEFINER, owner only, once). Clients have no update or delete grant on `payments`. Voided payments are shown greyed out and count nowhere: paid, balance, `record_payment`, `update_order`, `get_order_for_link_v2`, the board.
- **record_payment()** (invoker, owner only) locks the order's amounts row, refuses amounts that are not positive or have more than 2 decimals, a future time, and an overpay unless `p_allow_overpay` (`SB422`).
- **UPI link**: `upi://pay?pa=<id>&pn=<name>&am=<balance>&tn=Order%20%23<n>&cu=INR`, built the same way in SQL (`app.upi_link`) and TypeScript (`src/lib/upi.ts`), compared in a SQL test. `pa` is not encoded (validated charset; some apps reject `%40`). `pn` = the shop name if it is plain ASCII (`[A-Za-z0-9 .&'-]{1,60}`), otherwise the booking slug, because several UPI apps mangle non-ASCII payee names; then percent-encoded as UTF-8 (unreserved characters only). The UPI ID is also shown as text with a copy button, because some apps refuse prefilled amounts for personal IDs.
- **Real UPI apps must be tested by hand** (Google Pay, PhonePe, Paytm, BHIM; Android and iPhone; QR scan and the deep link). No automated test can prove that an app accepts the link. The app never sees whether money arrived; the owner marks it received.
- **Customer page**: deliberate change from Phase 3. `get_order_for_link_v2` (service role only) returns v1 plus `payment = { balance, upi_link }` ONLY when the status is ready. No total, payments list, phone or customer name. The page shows the status steps, and when ready the balance and a Pay button (or "Pay at the shop" / "Fully paid"). The order number is not sent to the page, except inside the UPI note.
- **Calendar** `/app/calendar` (owner and staff): 35 days from the Monday of the chosen week, deliveries due (not delivered) against `daily_capacity` (full at capacity, over above it), trials from `orders.trial_date` shown separately, overdue orders on top. Dates are Asia/Kolkata calendar days. The wizard and the edit page warn when a due date goes over capacity; the owner may continue.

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

- Phase 3 (`supabase/tests/orders.test.ts`, 47 tests): only service_role can execute `get_order_for_link`, `respond_to_design_version`, `rate_limit_hit` (has_function_privilege); order functions run as the caller; `app.rate_limits` has RLS and no grants; bucket limits; `boutiques.locale`; the storage path policy (owner only, own boutique, exact path shape); `create_order` (atomic, version 1, token, history, amounts, advance; refuses staff, missing/oversize/wrong-type/foreign files, no photo, two voices, advance above total, past due date, another boutique's customer, another customer's measurement, reused id, 11 photos); `update_order`, `add_order_media`, `remove_order_media` (version bumps, confirmed back to created, last photo kept); `get_order_for_link` (allowed fields only, null for wrong tokens, 30-day expiry); `respond_to_design_version` (stale version, one response per version, new version after a design change); `rate_limit_hit` windows.
- Phase 3 app logic: order and response schemas, upload rules and paths, image resize maths, role rules, staff order payload (no amounts, phones, tokens; signed URLs only), customer page data (no ids, paths, customer, phone, amounts, voice), rate-limit IP header and keys, wa.me links, SITE_URL startup check, `/o/*` headers in the proxy.

- Phase 4 (`supabase/tests/status_payments.test.ts`, 45 tests; 0010 applied on top of existing orders): grants and definer/invoker settings (has_function_privilege: `get_order_for_link_v2` service_role only); the fixed `upi_id` check; order numbers (backfill, sequence per shop, two rows in one insert, unique, not client-writable); trial date without a version bump; every status pair equals the app table; `update_order_status` rules for owner and staff; `order_timeline` labels including `design_changed` after confirmed; `record_payment` (part payments, overpay with and without allow, invalid amounts, future time, staff and other shop refused); `void_payment` (owner only, once, no delete or update); voided payments excluded everywhere; `get_order_for_link_v2` (nothing added before ready; only balance and link when ready; Gujarati name -> slug in `pn`; no link without UPI ID or with nothing due; gone after delivery; expired null); SQL and TypeScript URL encoding agree.
- Phase 4 app logic: paise parsing, database text, formatting, balance and voided sums; transition buttons and disabled reasons; payment and settings schemas; UPI link builder; role rules; staff payloads for detail, list, board and calendar (no money tables, no `owner` key, no amounts, phones, tokens or UPI ID); customer page mapper (payment only when ready, link validated); calendar weeks, capacity and trials in India dates.
- Known limit: PGlite has one connection, so two truly concurrent transactions (order numbers, overpay race) cannot be run here; the row locks are standard Postgres behaviour.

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
- Phase 3: the Storage API (bucket size and type limits, that `metadata.size` and `metadata.mimetype` are recorded as `app.check_order_media` expects, the path policy through the API, owner delete); signed URLs and their expiry; that `get_order_for_link`, `respond_to_design_version` and `rate_limit_hit` cannot be called with the publishable key through PostgREST; the custom error code `SB409` through PostgREST; MediaRecorder and photo decoding (HEIC) on real phones; that the `/o/*` headers survive on the host; the client IP header on the real host.
- Phase 4: `record_payment`, `void_payment`, `order_timeline` and `get_order_for_link_v2` through PostgREST (RPC exposure, error codes `SB422`); that `total::text` / `amount::text` selects return strings; concurrent order numbering and concurrent payments on real Postgres; UPI deep link and QR in real apps (see above); WhatsApp message on a phone.

## Translations: needs native review
Every Hindi and Gujarati string below was written by the AI assistant and **needs native review** before launch, especially garment, measurement, status and money terms (`Garments.*`, `Fields.*`, `Status.*`, `StatusActions.*`, `Payments.*`, `Upi.*`) and the customer-facing texts (`OrderLink.*`, `WhatsApp.*`). Regenerate this list when messages change.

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
| `Validation.invalidReference` | Something went wrong. Reload the page and try again. | कुछ गड़बड़ हो गई। पेज फिर से लोड करें और दोबारा कोशिश करें। | કંઈક ખોટું થયું. પેજ ફરી લોડ કરો અને ફરી પ્રયાસ કરો. |
| `Validation.customerRequired` | Choose or add a customer. | ग्राहक चुनें या नया जोड़ें। | ગ્રાહક પસંદ કરો અથવા નવો ઉમેરો. |
| `Validation.totalRequired` | Enter the total. | कुल रकम लिखें। | કુલ રકમ લખો. |
| `Validation.moneyInvalid` | Enter an amount in rupees, for example 1500. | रुपये में रकम लिखें, जैसे 1500. | રૂપિયામાં રકમ લખો, જેમ કે 1500. |
| `Validation.dueDateRequired` | Choose a due date. | डिलीवरी की तारीख चुनें। | ડિલિવરીની તારીખ પસંદ કરો. |
| `Validation.dueDatePast` | The due date cannot be in the past. | डिलीवरी की तारीख बीते दिन की नहीं हो सकती। | ડિલિવરીની તારીખ ભૂતકાળની ન હોઈ શકે. |
| `Validation.advanceTooHigh` | The advance cannot be more than the total. | एडवांस कुल रकम से ज़्यादा नहीं हो सकता। | એડવાન્સ કુલ રકમથી વધુ ન હોઈ શકે. |
| `Validation.methodRequired` | Choose how the advance was paid. | एडवांस कैसे दिया गया, चुनें। | એડવાન્સ કેવી રીતે આપ્યું તે પસંદ કરો. |
| `Validation.photoRequired` | Add at least one photo. | कम से कम एक फ़ोटो जोड़ें। | ઓછામાં ઓછો એક ફોટો ઉમેરો. |
| `Validation.tooManyPhotos` | Use up to 10 photos. | ज़्यादा से ज़्यादा 10 फ़ोटो। | વધુમાં વધુ 10 ફોટા. |
| `Validation.oneVoiceOnly` | Only one voice note per order. | हर ऑर्डर में सिर्फ़ एक वॉइस नोट। | દરેક ઓર્ડરમાં ફક્ત એક વોઇસ નોટ. |
| `Validation.designNotesTooLong` | Use 4000 characters or fewer. | ज़्यादा से ज़्यादा 4000 अक्षर लिखें। | વધુમાં વધુ 4000 અક્ષર લખો. |
| `Validation.fileType` | This file type is not allowed. | यह फ़ाइल प्रकार मान्य नहीं है। | આ પ્રકારની ફાઇલ માન્ય નથી. |
| `Validation.fileTooLarge` | This file is too large (photos 10 MB, voice 5 MB). | यह फ़ाइल बहुत बड़ी है (फ़ोटो 10 MB, आवाज़ 5 MB)। | આ ફાઇલ બહુ મોટી છે (ફોટા 10 MB, અવાજ 5 MB). |
| `Validation.fileEmpty` | This file is empty. | यह फ़ाइल खाली है। | આ ફાઇલ ખાલી છે. |
| `Validation.uploadFailed` | Upload failed. Check your connection and try again. | अपलोड नहीं हुआ। इंटरनेट जाँचें और फिर से कोशिश करें। | અપલોડ ન થયું. ઇન્ટરનેટ તપાસો અને ફરી પ્રયાસ કરો. |
| `Validation.imageUnreadable` | This photo could not be read. Try a JPG or PNG. | यह फ़ोटो पढ़ी नहीं जा सकी। JPG या PNG आज़माएँ। | આ ફોટો વાંચી ન શકાયો. JPG અથવા PNG અજમાવો. |
| `Validation.responseNoteRequired` | Tell the shop what to change. | दुकान को बताएँ कि क्या बदलना है। | દુકાનને જણાવો કે શું બદલવું છે. |
| `Validation.responseNoteTooLong` | Use 1000 characters or fewer. | ज़्यादा से ज़्यादा 1000 अक्षर लिखें। | વધુમાં વધુ 1000 અક્ષર લખો. |
| `Validation.dateInvalid` | Enter a valid date. | सही तारीख लिखें। | સાચી તારીખ લખો. |
| `Validation.trialDatePast` | The trial date cannot be in the past. | ट्रायल की तारीख बीते दिन की नहीं हो सकती। | ટ્રાયલની તારીખ ભૂતકાળની ન હોઈ શકે. |
| `Validation.trialAfterDue` | The trial date must be on or before the due date. | ट्रायल की तारीख डिलीवरी की तारीख या उससे पहले होनी चाहिए। | ટ્રાયલની તારીખ ડિલિવરીની તારીખ અથવા તે પહેલાંની હોવી જોઈએ. |
| `Validation.amountRequired` | Enter the amount received. | मिली हुई रकम लिखें। | મળેલી રકમ લખો. |
| `Validation.paymentInFuture` | The time cannot be in the future. | समय आगे का नहीं हो सकता। | સમય ભવિષ્યનો ન હોઈ શકે. |
| `Validation.upiIdInvalid` | Enter a UPI ID like shopname@okaxis. | UPI ID ऐसे लिखें: shopname@okaxis. | UPI ID આ રીતે લખો: shopname@okaxis. |
| `Validation.capacityInvalid` | Enter a number from 1 to 200. | 1 से 200 के बीच संख्या लिखें। | 1 થી 200 વચ્ચે સંખ્યા લખો. |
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
| `Status.created` | Created | बना | બન્યો |
| `Status.confirmed` | Confirmed | पक्का | પાકો |
| `Status.cutting` | Cutting | कटिंग | કટિંગ |
| `Status.stitching` | Stitching | सिलाई | સિલાઈ |
| `Status.trial` | Trial | ट्रायल | ટ્રાયલ |
| `Status.ready` | Ready | तैयार | તૈયાર |
| `Status.delivered` | Delivered | दे दिया | આપી દીધો |
| `WhatsApp.designLink` | Hello from {shop}. Please check your {garment} design and confirm it here: {link} | नमस्ते, {shop} की ओर से। कृपया अपने {garment} का डिज़ाइन देखें और यहाँ पक्का करें: {link} | નમસ્તે, {shop} તરફથી. કૃપા કરીને તમારા {garment} ની ડિઝાઇન જુઓ અને અહીં પાકી કરો: {link} |
| `WhatsApp.readyWithUpi` | Hello from {shop}. Your {garment} (order #{number}) is ready. Balance: {balance}. Pay by UPI to {upiId}, or open this link and tap Pay: {link} | नमस्ते, {shop} की ओर से। आपका {garment} (ऑर्डर #{number}) तैयार है। बाकी: {balance}। UPI से {upiId} पर भेजें, या यह लिंक खोलकर Pay दबाएँ: {link} | નમસ્તે, {shop} તરફથી. તમારું {garment} (ઓર્ડર #{number}) તૈયાર છે. બાકી: {balance}. UPI થી {upiId} પર મોકલો, અથવા આ લિંક ખોલીને Pay દબાવો: {link} |
| `WhatsApp.readyPayAtShop` | Hello from {shop}. Your {garment} (order #{number}) is ready. Balance: {balance}, to pay at the shop. Details: {link} | नमस्ते, {shop} की ओर से। आपका {garment} (ऑर्डर #{number}) तैयार है। बाकी: {balance}, दुकान पर दें। जानकारी: {link} | નમસ્તે, {shop} તરફથી. તમારું {garment} (ઓર્ડર #{number}) તૈયાર છે. બાકી: {balance}, દુકાને આપવાના. વિગત: {link} |
| `WhatsApp.readyPaid` | Hello from {shop}. Your {garment} (order #{number}) is ready and fully paid. Details: {link} | नमस्ते, {shop} की ओर से। आपका {garment} (ऑर्डर #{number}) तैयार है और पूरा भुगतान हो चुका है। जानकारी: {link} | નમસ્તે, {shop} તરફથી. તમારું {garment} (ઓર્ડર #{number}) તૈયાર છે અને પૂરી ચુકવણી થઈ ગઈ છે. વિગત: {link} |
| `Orders.title` | Orders | ऑर्डर | ઓર્ડર |
| `Orders.new` | New order | नया ऑर्डर | નવો ઓર્ડર |
| `Orders.searchLabel` | Search orders | ऑर्डर खोजें | ઓર્ડર શોધો |
| `Orders.searchPlaceholder` | Customer name | ग्राहक का नाम | ગ્રાહકનું નામ |
| `Orders.filterStatus` | Status | स्थिति | સ્થિતિ |
| `Orders.filterDue` | Due date | डिलीवरी की तारीख | ડિલિવરીની તારીખ |
| `Orders.filterGarment` | Garment | कपड़ा | કપડું |
| `Orders.allStatuses` | All statuses | सभी स्थितियाँ | બધી સ્થિતિ |
| `Orders.anyDue` | Any due date | कोई भी तारीख | કોઈ પણ તારીખ |
| `Orders.dueFilter.overdue` | Overdue | देर हो चुकी | મોડું થયું |
| `Orders.dueFilter.today` | Due today | आज देना है | આજે આપવાનો |
| `Orders.dueFilter.week` | Next 7 days | अगले 7 दिन | આવતા 7 દિવસ |
| `Orders.allGarments` | All garments | सभी कपड़े | બધા કપડાં |
| `Orders.clearFilters` | Clear filters | फ़िल्टर हटाएँ | ફિલ્ટર કાઢો |
| `Orders.empty` | No orders yet. | अभी कोई ऑर्डर नहीं है। | હજી કોઈ ઓર્ડર નથી. |
| `Orders.emptyOwner` | Create your first order. It takes about a minute. | अपना पहला ऑर्डर बनाएँ। लगभग एक मिनट लगता है। | તમારો પહેલો ઓર્ડર બનાવો. લગભગ એક મિનિટ લાગે છે. |
| `Orders.emptyStaff` | The owner has not created orders yet. | मालिक ने अभी कोई ऑर्डर नहीं बनाया है। | માલિકે હજી કોઈ ઓર્ડર બનાવ્યો નથી. |
| `Orders.noResults` | No orders match these filters. | इन फ़िल्टर से कोई ऑर्डर नहीं मिला। | આ ફિલ્ટરથી કોઈ ઓર્ડર મળ્યો નથી. |
| `Orders.limitNote` | Showing the first {count}. | पहले {count} दिखाए गए हैं। | પહેલા {count} બતાવ્યા છે. |
| `Orders.overdue` | Overdue | देर हो चुकी | મોડું થયું |
| `Orders.dueOn` | Due {date} | {date} को देना है | {date} એ આપવાનો |
| `Orders.loadError` | We could not load orders. Check your connection and try again. | ऑर्डर लोड नहीं हो सके। अपना इंटरनेट जाँचें और फिर से कोशिश करें। | ઓર્ડર લોડ ન થઈ શક્યા. તમારું ઇન્ટરનેટ તપાસો અને ફરી પ્રયાસ કરો. |
| `Orders.backToList` | Back to orders | ऑर्डर पर वापस | ઓર્ડર પર પાછા |
| `Orders.notFoundTitle` | Order not found | ऑर्डर नहीं मिला | ઓર્ડર મળ્યો નથી |
| `Orders.notFoundBody` | This order does not exist or you cannot see it. | यह ऑर्डर मौजूद नहीं है या आप इसे नहीं देख सकते। | આ ઓર્ડર નથી અથવા તમે તેને જોઈ શકતા નથી. |
| `Orders.stepOf` | Step {step} of {total} | चरण {step} / {total} | પગલું {step} / {total} |
| `Orders.steps.customer` | Customer | ग्राहक | ગ્રાહક |
| `Orders.steps.garment` | Garment and measurement | कपड़ा और नाप | કપડું અને માપ |
| `Orders.steps.design` | Design | डिज़ाइन | ડિઝાઇન |
| `Orders.steps.money` | Date and money | तारीख और पैसे | તારીખ અને પૈસા |
| `Orders.next` | Next | आगे | આગળ |
| `Orders.back` | Back | पीछे | પાછળ |
| `Orders.create` | Create order | ऑर्डर बनाएँ | ઓર્ડર બનાવો |
| `Orders.creating` | Creating… | बन रहा है… | બની રહ્યો છે… |
| `Orders.fixEarlierSteps` | Please fix these steps: | कृपया ये चरण ठीक करें: | કૃપા કરીને આ પગલાં સુધારો: |
| `Orders.selectedCustomer` | Customer | ग्राहक | ગ્રાહક |
| `Orders.change` | Change | बदलें | બદલો |
| `Orders.newCustomer` | New customer | नया ग्राहक | નવો ગ્રાહક |
| `Orders.addCustomer` | Add customer | ग्राहक जोड़ें | ગ્રાહક ઉમેરો |
| `Orders.searchCustomer` | Find a customer | ग्राहक खोजें | ગ્રાહક શોધો |
| `Orders.searchCustomerHint` | Name or phone number | नाम या फ़ोन नंबर | નામ અથવા ફોન નંબર |
| `Orders.noCustomerMatches` | No customer found. | कोई ग्राहक नहीं मिला। | કોઈ ગ્રાહક મળ્યો નથી. |
| `Orders.useLatest` | Use the latest measurement ({date}) | सबसे नया नाप इस्तेमाल करें ({date}) | છેલ્લું માપ વાપરો ({date}) |
| `Orders.noLatest` | No {garment} measurement yet. | {garment} का अभी कोई नाप नहीं है। | {garment} નું હજી કોઈ માપ નથી. |
| `Orders.takeNew` | Take a new measurement now | अभी नया नाप लें | હમણાં નવું માપ લો |
| `Orders.noMeasurement` | No measurement | बिना नाप | માપ વગર |
| `Orders.photoHint` | Add at least one photo. Photos are made smaller before upload. | कम से कम एक फ़ोटो जोड़ें। अपलोड से पहले फ़ोटो छोटी की जाती है। | ઓછામાં ઓછો એક ફોટો ઉમેરો. અપલોડ પહેલાં ફોટા નાના કરવામાં આવે છે. |
| `Orders.clothPhotos` | Cloth photos | कपड़े की फ़ोटो | કપડાના ફોટા |
| `Orders.designPhotos` | Design photos | डिज़ाइन की फ़ोटो | ડિઝાઇનના ફોટા |
| `Orders.takePhoto` | Take photo | फ़ोटो खींचें | ફોટો પાડો |
| `Orders.choosePhoto` | Choose photo | फ़ोटो चुनें | ફોટો પસંદ કરો |
| `Orders.uploading` | Uploading… | अपलोड हो रहा है… | અપલોડ થઈ રહ્યું છે… |
| `Orders.photoAlt` | Photo {n} | फ़ोटो {n} | ફોટો {n} |
| `Orders.removePhoto` | Remove photo {n} | फ़ोटो {n} हटाएँ | ફોટો {n} કાઢો |
| `Orders.voiceNote` | Voice note | वॉइस नोट | વોઇસ નોટ |
| `Orders.record` | Record | रिकॉर्ड करें | રેકોર્ડ કરો |
| `Orders.stop` | Stop | रोकें | બંધ કરો |
| `Orders.recording` | Recording {seconds}s of {max}s | रिकॉर्डिंग {seconds} / {max} सेकंड | રેકોર્ડિંગ {seconds} / {max} સેકન્ડ |
| `Orders.uploadVoice` | Upload audio file | ऑडियो फ़ाइल अपलोड करें | ઓડિયો ફાઇલ અપલોડ કરો |
| `Orders.voiceNotSupported` | Recording is not available in this browser. Upload an audio file instead. | इस ब्राउज़र में रिकॉर्डिंग नहीं हो सकती। ऑडियो फ़ाइल अपलोड करें। | આ બ્રાઉઝરમાં રેકોર્ડિંગ થઈ શકતું નથી. ઓડિયો ફાઇલ અપલોડ કરો. |
| `Orders.micDenied` | Microphone access was blocked. Allow it in the browser, or upload a file. | माइक्रोफ़ोन की अनुमति बंद है। ब्राउज़र में अनुमति दें, या फ़ाइल अपलोड करें। | માઇક્રોફોનની પરવાનગી બંધ છે. બ્રાઉઝરમાં પરવાનગી આપો, અથવા ફાઇલ અપલોડ કરો. |
| `Orders.reRecord` | Remove and record again | हटाकर फिर से रिकॉर्ड करें | કાઢીને ફરી રેકોર્ડ કરો |
| `Orders.designNotes` | Design notes | डिज़ाइन के नोट्स | ડિઝાઇનની નોંધ |
| `Orders.dueDate` | Due date | डिलीवरी की तारीख | ડિલિવરીની તારીખ |
| `Orders.inDays` | +{days} days | +{days} दिन | +{days} દિવસ |
| `Orders.total` | Total (₹) | कुल (₹) | કુલ (₹) |
| `Orders.advance` | Advance paid (₹) | एडवांस मिला (₹) | એડવાન્સ મળ્યું (₹) |
| `Orders.method` | Paid by | कैसे दिया | કેવી રીતે આપ્યું |
| `Orders.methods.cash` | Cash | नकद | રોકડ |
| `Orders.methods.upi` | UPI | UPI | UPI |
| `Orders.methods.card` | Card | कार्ड | કાર્ડ |
| `Orders.methods.other` | Other | अन्य | અન્ય |
| `Orders.createdBanner` | Order created. Send the link so the customer can confirm the design. | ऑर्डर बन गया। लिंक भेजें ताकि ग्राहक डिज़ाइन पक्का कर सके। | ઓર્ડર બની ગયો. લિંક મોકલો જેથી ગ્રાહક ડિઝાઇન પાકી કરી શકે. |
| `Orders.edit` | Edit order | ऑर्डर बदलें | ઓર્ડર બદલો |
| `Orders.designVersion` | Design version {version} | डिज़ाइन संस्करण {version} | ડિઝાઇન આવૃત્તિ {version} |
| `Orders.confirmedAt` | The customer confirmed version {version} on {date}. | ग्राहक ने {date} को संस्करण {version} पक्का किया। | ગ્રાહકે {date} એ આવૃત્તિ {version} પાકી કરી. |
| `Orders.changeRequestedAt` | The customer asked for a change on {date}: | ग्राहक ने {date} को बदलाव माँगा: | ગ્રાહકે {date} એ ફેરફાર માગ્યો: |
| `Orders.waiting` | Waiting for the customer to confirm version {version}. | ग्राहक के संस्करण {version} पक्का करने का इंतज़ार है। | ગ્રાહક આવૃત્તિ {version} પાકી કરે તેની રાહ છે. |
| `Orders.previousChange` | Earlier change request (version {version}): | पहले का बदलाव (संस्करण {version}): | પહેલાંનો ફેરફાર (આવૃત્તિ {version}): |
| `Orders.workStartedWarning` | Work has started, but design version {version} is not confirmed. Send the link so the customer confirms again. | काम शुरू हो गया है, लेकिन डिज़ाइन संस्करण {version} पक्का नहीं है। लिंक भेजें ताकि ग्राहक फिर से पक्का करे। | કામ શરૂ થઈ ગયું છે, પણ ડિઝાઇન આવૃત્તિ {version} પાકી નથી. લિંક મોકલો જેથી ગ્રાહક ફરી પાકી કરે. |
| `Orders.customerLink` | Customer link | ग्राहक का लिंक | ગ્રાહકની લિંક |
| `Orders.money` | Money | पैसे | પૈસા |
| `Orders.totalLabel` | Total | कुल | કુલ |
| `Orders.paid` | Paid | मिला | મળ્યા |
| `Orders.balance` | Balance | बाकी | બાકી |
| `Orders.photos` | Photos | फ़ोटो | ફોટા |
| `Orders.noPhotos` | No photos. | कोई फ़ोटो नहीं। | કોઈ ફોટો નથી. |
| `Orders.photoAltTyped` | {type} photo {n} | {type} फ़ोटो {n} | {type} ફોટો {n} |
| `Orders.cloth` | Cloth | कपड़ा | કપડું |
| `Orders.design` | Design | डिज़ाइन | ડિઝાઇન |
| `Orders.audioUnsupported` | Your browser cannot play this audio. | आपका ब्राउज़र यह ऑडियो नहीं चला सकता। | તમારું બ્રાઉઝર આ ઓડિયો વગાડી શકતું નથી. |
| `Orders.noNotes` | No notes | कोई नोट नहीं | કોઈ નોંધ નથી |
| `Orders.measurement` | Measurement | नाप | માપ |
| `Orders.noMeasurementLinked` | No measurement linked. | कोई नाप जुड़ा नहीं है। | કોઈ માપ જોડાયેલું નથી. |
| `Orders.timeline` | Timeline | समय-रेखा | સમયરેખા |
| `Orders.copy` | Copy | कॉपी करें | કૉપિ કરો |
| `Orders.copied` | Copied | कॉपी हो गया | કૉપિ થયું |
| `Orders.whatsapp` | Send link on WhatsApp | WhatsApp पर लिंक भेजें | WhatsApp પર લિંક મોકલો |
| `Orders.openLink` | Open link | लिंक खोलें | લિંક ખોલો |
| `Orders.messageLanguage` | Message language | संदेश की भाषा | સંદેશની ભાષા |
| `Orders.noPhoneHint` | No phone saved. WhatsApp will ask you to pick the contact. | कोई फ़ोन सेव नहीं है। WhatsApp आपसे संपर्क चुनने को कहेगा। | કોઈ ફોન સેવ નથી. WhatsApp તમને સંપર્ક પસંદ કરવાનું કહેશે. |
| `Orders.editHint` | Changing the garment, measurement, notes or photos asks the customer to confirm the design again. | कपड़ा, नाप, नोट्स या फ़ोटो बदलने पर ग्राहक को डिज़ाइन फिर से पक्का करना होगा। | કપડું, માપ, નોંધ અથવા ફોટા બદલવાથી ગ્રાહકે ડિઝાઇન ફરી પાકી કરવી પડશે. |
| `Orders.photosAndVoice` | Photos and voice note | फ़ोटो और वॉइस नोट | ફોટા અને વોઇસ નોટ |
| `Orders.remove` | Remove | हटाएँ | કાઢો |
| `Orders.garmentLabel` | Garment | कपड़ा | કપડું |
| `Orders.errors.forbidden` | Only the shop owner can do this. | यह सिर्फ़ दुकान के मालिक कर सकते हैं। | આ ફક્ત દુકાનના માલિક કરી શકે છે. |
| `Orders.errors.notFound` | This order or customer no longer exists. | यह ऑर्डर या ग्राहक अब मौजूद नहीं है। | આ ઓર્ડર અથવા ગ્રાહક હવે નથી. |
| `Orders.errors.mediaInvalid` | A file could not be attached. Remove it and upload it again. | एक फ़ाइल जोड़ी नहीं जा सकी। उसे हटाकर फिर से अपलोड करें। | એક ફાઇલ જોડી ન શકાઈ. તેને કાઢીને ફરી અપલોડ કરો. |
| `Orders.errors.mediaMissing` | A file did not finish uploading. Upload it again. | एक फ़ाइल पूरी अपलोड नहीं हुई। फिर से अपलोड करें। | એક ફાઇલ પૂરી અપલોડ ન થઈ. ફરી અપલોડ કરો. |
| `Orders.errors.invalid` | Please check the details. | कृपया जानकारी जाँचें। | કૃપા કરીને વિગતો તપાસો. |
| `Orders.errors.duplicate` | This order was already saved. Open the orders list. | यह ऑर्डर पहले ही सेव हो चुका है। ऑर्डर की सूची खोलें। | આ ઓર્ડર પહેલેથી સેવ થઈ ગયો છે. ઓર્ડરની યાદી ખોલો. |
| `Orders.errors.generic` | Could not save. Please try again. | सेव नहीं हो सका। कृपया फिर से कोशिश करें। | સેવ ન થઈ શક્યું. કૃપા કરીને ફરી પ્રયાસ કરો. |
| `Orders.statusTitle` | Status | स्थिति | સ્થિતિ |
| `Orders.readyTitle` | Tell the customer it is ready | ग्राहक को बताएँ कि तैयार है | ગ્રાહકને જણાવો કે તૈયાર છે |
| `Orders.sendReady` | Send ready message on WhatsApp | WhatsApp पर तैयार होने का संदेश भेजें | WhatsApp પર તૈયાર થયાનો સંદેશ મોકલો |
| `Orders.trialOn` | Trial {date} | ट्रायल {date} | ટ્રાયલ {date} |
| `Orders.trialDate` | Trial date (optional) | ट्रायल की तारीख (वैकल्पिक) | ટ્રાયલની તારીખ (વૈકલ્પિક) |
| `Orders.trialDateHint` | Shown on the calendar. Leave empty if there is no trial. | कैलेंडर में दिखेगी। ट्रायल न हो तो खाली छोड़ें। | કેલેન્ડરમાં દેખાશે. ટ્રાયલ ન હોય તો ખાલી રાખો. |
| `OrderLink.fromShop` | From {shop} | {shop} की ओर से | {shop} તરફથી |
| `OrderLink.invalidTitle` | This link is not available | यह लिंक उपलब्ध नहीं है | આ લિંક ઉપલબ્ધ નથી |
| `OrderLink.invalidBody` | The link may be wrong or no longer active. Please contact the shop. | लिंक गलत हो सकता है या अब चालू नहीं है। कृपया दुकान से संपर्क करें। | લિંક ખોટી હોઈ શકે છે અથવા હવે ચાલુ નથી. કૃપા કરીને દુકાનનો સંપર્ક કરો. |
| `OrderLink.loadError` | We could not load this page. Please try again. | यह पेज लोड नहीं हो सका। कृपया फिर से कोशिश करें। | આ પેજ લોડ ન થઈ શક્યું. કૃપા કરીને ફરી પ્રયાસ કરો. |
| `OrderLink.dueDate` | Expected by {date} | {date} तक तैयार | {date} સુધીમાં તૈયાર |
| `OrderLink.design` | Design | डिज़ाइन | ડિઝાઇન |
| `OrderLink.version` | version {version} | संस्करण {version} | આવૃત્તિ {version} |
| `OrderLink.photoAlt` | Design photo {n} | डिज़ाइन फ़ोटो {n} | ડિઝાઇન ફોટો {n} |
| `OrderLink.notes` | Notes from the shop | दुकान के नोट्स | દુકાનની નોંધ |
| `OrderLink.confirmPrompt` | Does this design look right? | क्या यह डिज़ाइन ठीक है? | શું આ ડિઝાઇન બરાબર છે? |
| `OrderLink.confirm` | Confirm design | डिज़ाइन पक्का करें | ડિઝાઇન પાકી કરો |
| `OrderLink.requestChange` | Request a change | बदलाव माँगें | ફેરફાર માગો |
| `OrderLink.changeNote` | What should change? | क्या बदलना है? | શું બદલવું છે? |
| `OrderLink.send` | Send | भेजें | મોકલો |
| `OrderLink.sending` | Sending… | भेजा जा रहा है… | મોકલી રહ્યા છીએ… |
| `OrderLink.back` | Back | वापस | પાછા |
| `OrderLink.confirmedAt` | You confirmed this design on {date}. | आपने {date} को यह डिज़ाइन पक्का किया। | તમે {date} એ આ ડિઝાઇન પાકી કરી. |
| `OrderLink.changeRequestedAt` | You asked for a change on {date}. The shop will update the design. | आपने {date} को बदलाव माँगा। दुकान डिज़ाइन बदलेगी। | તમે {date} એ ફેરફાર માગ્યો. દુકાન ડિઝાઇન બદલશે. |
| `OrderLink.newVersion` | The shop updated the design. Please check it and confirm again. | दुकान ने डिज़ाइन बदला है। कृपया देखें और फिर से पक्का करें। | દુકાને ડિઝાઇન બદલી છે. કૃપા કરીને જુઓ અને ફરી પાકી કરો. |
| `OrderLink.timeline` | Progress | प्रगति | પ્રગતિ |
| `OrderLink.errors.designChanged` | The design changed while you were looking. The page has been updated; please check again. | आप देख रहे थे तभी डिज़ाइन बदल गया। पेज अपडेट हो गया है; कृपया फिर से देखें। | તમે જોતા હતા ત્યારે ડિઝાઇન બદલાઈ ગઈ. પેજ અપડેટ થયું છે; કૃપા કરીને ફરી જુઓ. |
| `OrderLink.errors.alreadyAnswered` | This design already has a response. | इस डिज़ाइन का जवाब पहले ही दिया जा चुका है। | આ ડિઝાઇનનો જવાબ પહેલેથી અપાઈ ગયો છે. |
| `OrderLink.errors.invalidLink` | This link is not available. Please contact the shop. | यह लिंक उपलब्ध नहीं है। कृपया दुकान से संपर्क करें। | આ લિંક ઉપલબ્ધ નથી. કૃપા કરીને દુકાનનો સંપર્ક કરો. |
| `OrderLink.errors.limited` | Too many attempts. Please wait a few minutes and try again. | बहुत ज़्यादा कोशिशें। कुछ मिनट रुककर फिर से कोशिश करें। | બહુ વધારે પ્રયાસ. થોડી મિનિટ રાહ જોઈને ફરી પ્રયાસ કરો. |
| `OrderLink.errors.generic` | Could not send. Please try again. | भेजा नहीं जा सका। कृपया फिर से कोशिश करें। | મોકલી ન શકાયું. કૃપા કરીને ફરી પ્રયાસ કરો. |
| `OrderLink.payTitle` | Payment | भुगतान | ચુકવણી |
| `OrderLink.balanceDue` | Balance due: {amount} | बाकी रकम: {amount} | બાકી રકમ: {amount} |
| `OrderLink.pay` | Pay {amount} with UPI | UPI से {amount} दें | UPI થી {amount} ચૂકવો |
| `OrderLink.payAtShop` | Please pay {amount} at the shop. | कृपया दुकान पर {amount} दें। | કૃપા કરીને દુકાને {amount} ચૂકવો. |
| `OrderLink.paidInFull` | Fully paid. Thank you! | पूरा भुगतान हो गया। धन्यवाद! | પૂરી ચુકવણી થઈ ગઈ. આભાર! |
| `OrderLink.payNote` | After you pay, the shop marks it received. It may take a little while to show here. | पैसे भेजने के बाद दुकान उसे दर्ज करेगी। यहाँ दिखने में थोड़ा समय लग सकता है। | તમે ચૂકવો પછી દુકાન તેને નોંધશે. અહીં દેખાવામાં થોડો સમય લાગી શકે છે. |
| `StatusActions.waitingForCustomer` | Waiting for the customer to confirm the design. Send the customer link. | ग्राहक के डिज़ाइन पक्का करने का इंतज़ार है। ग्राहक को लिंक भेजें। | ગ્રાહક ડિઝાઇન પાકી કરે તેની રાહ છે. ગ્રાહકને લિંક મોકલો. |
| `StatusActions.deliveredFinal` | Delivered. No further steps. | दे दिया। आगे कोई चरण नहीं। | આપી દીધો. હવે કોઈ પગલું નથી. |
| `StatusActions.backToStitching` | Back to stitching (alterations) | वापस सिलाई में (बदलाव) | પાછું સિલાઈમાં (ફેરફાર) |
| `StatusActions.moveTo.cutting` | Start cutting | कटिंग शुरू करें | કટિંગ શરૂ કરો |
| `StatusActions.moveTo.stitching` | Start stitching | सिलाई शुरू करें | સિલાઈ શરૂ કરો |
| `StatusActions.moveTo.trial` | Ready for trial | ट्रायल के लिए तैयार | ટ્રાયલ માટે તૈયાર |
| `StatusActions.moveTo.ready` | Mark ready | तैयार करें | તૈયાર કરો |
| `StatusActions.moveTo.delivered` | Mark delivered | दे दिया करें | આપી દીધો કરો |
| `StatusActions.designNotConfirmed` | Cutting is locked until the customer confirms design version {version}. | ग्राहक के डिज़ाइन संस्करण {version} पक्का करने तक कटिंग बंद है। | ગ્રાહક ડિઝાઇન આવૃત્તિ {version} પાકી કરે ત્યાં સુધી કટિંગ બંધ છે. |
| `StatusActions.deliverWithBalanceTitle` | Balance due | पैसे बाकी हैं | પૈસા બાકી છે |
| `StatusActions.deliverWithBalanceBody` | {amount} is still due on this order. Mark it delivered anyway? | इस ऑर्डर पर {amount} अभी बाकी है। फिर भी दे दिया करें? | આ ઓર્ડર પર {amount} હજી બાકી છે. છતાં આપી દીધો કરવો છે? |
| `StatusActions.deliverAnyway` | Mark delivered | दे दिया करें | આપી દીધો કરો |
| `StatusActions.cancel` | Cancel | रद्द करें | રદ કરો |
| `StatusActions.errors.forbidden` | You cannot change this order. | आप यह ऑर्डर नहीं बदल सकते। | તમે આ ઓર્ડર બદલી શકતા નથી. |
| `StatusActions.errors.notFound` | This order no longer exists. | यह ऑर्डर अब मौजूद नहीं है। | આ ઓર્ડર હવે નથી. |
| `StatusActions.errors.designNotConfirmed` | The current design is not confirmed yet. | अभी का डिज़ाइन अभी पक्का नहीं है। | હાલની ડિઝાઇન હજી પાકી નથી. |
| `StatusActions.errors.staleStatus` | Someone changed this order a moment ago. The page has been updated. | किसी ने अभी-अभी यह ऑर्डर बदला है। पेज अपडेट हो गया है। | કોઈએ હમણાં જ આ ઓર્ડર બદલ્યો. પેજ અપડેટ થયું છે. |
| `StatusActions.errors.generic` | Could not change the status. Please try again. | स्थिति नहीं बदल सकी। कृपया फिर से कोशिश करें। | સ્થિતિ બદલી ન શકાઈ. કૃપા કરીને ફરી પ્રયાસ કરો. |
| `Timeline.steps` | Status steps | स्थिति के चरण | સ્થિતિનાં પગલાં |
| `Timeline.notReached` | Not yet | अभी नहीं | હજી નહીં |
| `Timeline.history` | History | इतिहास | ઇતિહાસ |
| `Timeline.actor.owner` | Owner | मालिक | માલિક |
| `Timeline.actor.staff` | Staff | स्टाफ़ | સ્ટાફ |
| `Timeline.actor.customer` | Customer | ग्राहक | ગ્રાહક |
| `Timeline.actor.design_changed` | Design changed | डिज़ाइन बदला | ડિઝાઇન બદલાઈ |
| `Timeline.actor.former_member` | Former member | पुराना सदस्य | જૂનો સભ્ય |
| `Board.label` | Order board | ऑर्डर बोर्ड | ઓર્ડર બોર્ડ |
| `Board.swipeHint` | Swipe sideways to see every status. | सारी स्थितियाँ देखने के लिए बगल में स्वाइप करें। | બધી સ્થિતિ જોવા માટે બાજુમાં સ્વાઇપ કરો. |
| `Board.emptyColumn` | No orders here. | यहाँ कोई ऑर्डर नहीं। | અહીં કોઈ ઓર્ડર નથી. |
| `Board.balanceDue` | Due {amount} | बाकी {amount} | બાકી {amount} |
| `Board.viewLabel` | View | दृश्य | દેખાવ |
| `Board.viewList` | List | सूची | યાદી |
| `Board.viewBoard` | Board | बोर्ड | બોર્ડ |
| `Payments.title` | Payments | भुगतान | ચુકવણી |
| `Payments.total` | Total | कुल | કુલ |
| `Payments.paid` | Paid | मिला | મળ્યા |
| `Payments.balance` | Balance | बाकी | બાકી |
| `Payments.overpaid` | Overpaid by {amount}. | {amount} ज़्यादा मिला। | {amount} વધારે મળ્યા. |
| `Payments.noPayments` | No payments yet. | अभी कोई भुगतान नहीं। | હજી કોઈ ચુકવણી નથી. |
| `Payments.kind.advance` | Advance | एडवांस | એડવાન્સ |
| `Payments.kind.payment` | Payment | भुगतान | ચુકવણી |
| `Payments.void` | Void | रद्द करें | રદ કરો |
| `Payments.voidTitle` | Void this payment? | यह भुगतान रद्द करें? | આ ચુકવણી રદ કરવી છે? |
| `Payments.voidBody` | {payment} will stay in the list, greyed out, and will no longer count. Use this only for a payment entered by mistake. It cannot be undone. | {payment} सूची में धुंधला दिखेगा और अब गिना नहीं जाएगा। इसका इस्तेमाल सिर्फ़ गलती से डाले गए भुगतान के लिए करें। इसे वापस नहीं किया जा सकता। | {payment} યાદીમાં ઝાંખી દેખાશે અને હવે ગણાશે નહીં. ફક્ત ભૂલથી નાખેલી ચુકવણી માટે જ વાપરો. આ પાછું કરી શકાશે નહીં. |
| `Payments.voidConfirm` | Void payment | भुगतान रद्द करें | ચુકવણી રદ કરો |
| `Payments.voidedAt` | voided {date} | {date} को रद्द किया | {date} એ રદ કરી |
| `Payments.record` | Mark received | पैसे मिले दर्ज करें | પૈસા મળ્યા નોંધો |
| `Payments.recordTitle` | Mark money received | मिले हुए पैसे दर्ज करें | મળેલા પૈસા નોંધો |
| `Payments.amount` | Amount (₹) | रकम (₹) | રકમ (₹) |
| `Payments.receivedAt` | Received at | कब मिले | ક્યારે મળ્યા |
| `Payments.receivedAtHint` | Leave empty for now. | अभी के लिए खाली छोड़ें। | હમણાં માટે ખાલી રાખો. |
| `Payments.method` | Paid by | कैसे दिया | કેવી રીતે આપ્યા |
| `Payments.overpayWarning` | This is more than the balance of {balance}. | यह बाकी रकम {balance} से ज़्यादा है। | આ બાકી રકમ {balance} કરતાં વધારે છે. |
| `Payments.overpayConfirm` | Yes, the customer paid more than the balance | हाँ, ग्राहक ने बाकी से ज़्यादा दिया | હા, ગ્રાહકે બાકી કરતાં વધારે આપ્યા |
| `Payments.cannotSee` | SilaiBook cannot see whether money arrived. Check your UPI app or the cash, then tap Mark received. | SilaiBook नहीं देख सकता कि पैसे आए या नहीं। अपना UPI ऐप या नकद जाँचें, फिर 'पैसे मिले दर्ज करें' दबाएँ। | SilaiBook જોઈ શકતું નથી કે પૈસા આવ્યા કે નહીં. તમારી UPI એપ અથવા રોકડ તપાસો, પછી 'પૈસા મળ્યા નોંધો' દબાવો. |
| `Payments.saved` | Payment saved. | भुगतान सेव हो गया। | ચુકવણી સેવ થઈ. |
| `Payments.cancel` | Cancel | रद्द करें | રદ કરો |
| `Payments.save` | Save payment | भुगतान सेव करें | ચુકવણી સેવ કરો |
| `Payments.saving` | Saving… | सेव हो रहा है… | સેવ થઈ રહ્યું છે… |
| `Payments.deliveredBalanceDue` | Delivered, {amount} due | दे दिया, {amount} बाकी | આપી દીધો, {amount} બાકી |
| `Payments.errors.forbidden` | Only the shop owner can do this. | यह सिर्फ़ दुकान के मालिक कर सकते हैं। | આ ફક્ત દુકાનના માલિક કરી શકે છે. |
| `Payments.errors.notFound` | This order or payment no longer exists. | यह ऑर्डर या भुगतान अब मौजूद नहीं है। | આ ઓર્ડર અથવા ચુકવણી હવે નથી. |
| `Payments.errors.needsOverpayConfirm` | This is more than the balance of {balance}. Tick the box to record it anyway. | यह बाकी रकम {balance} से ज़्यादा है। फिर भी दर्ज करने के लिए बॉक्स पर टिक करें। | આ બાકી રકમ {balance} કરતાં વધારે છે. છતાં નોંધવા માટે બોક્સ પર ટિક કરો. |
| `Payments.errors.alreadyVoided` | This payment is already voided. | यह भुगतान पहले ही रद्द हो चुका है। | આ ચુકવણી પહેલેથી રદ થઈ ગઈ છે. |
| `Payments.errors.invalid` | Please check the amount and the time. | कृपया रकम और समय जाँचें। | કૃપા કરીને રકમ અને સમય તપાસો. |
| `Payments.errors.generic` | Could not save. Please try again. | सेव नहीं हो सका। कृपया फिर से कोशिश करें। | સેવ ન થઈ શક્યું. કૃપા કરીને ફરી પ્રયાસ કરો. |
| `Upi.title` | Collect by UPI | UPI से पैसे लें | UPI થી પૈસા લો |
| `Upi.noUpi` | Add your shop's UPI ID in Settings to show a payment link and QR code. | पेमेंट लिंक और QR कोड दिखाने के लिए सेटिंग्स में दुकान का UPI ID डालें। | પેમેન્ટ લિંક અને QR કોડ બતાવવા માટે સેટિંગ્સમાં દુકાનનું UPI ID નાખો. |
| `Upi.openSettings` | Open settings | सेटिंग्स खोलें | સેટિંગ્સ ખોલો |
| `Upi.nothingDue` | Nothing is due. | कुछ बाकी नहीं है। | કંઈ બાકી નથી. |
| `Upi.amount` | Balance {amount} | बाकी {amount} | બાકી {amount} |
| `Upi.qrAlt` | UPI QR code for {amount} | {amount} के लिए UPI QR कोड | {amount} માટે UPI QR કોડ |
| `Upi.scan` | Scan with any UPI app | किसी भी UPI ऐप से स्कैन करें | કોઈ પણ UPI એપથી સ્કેન કરો |
| `Upi.open` | Open UPI app | UPI ऐप खोलें | UPI એપ ખોલો |
| `Upi.upiId` | UPI ID | UPI ID | UPI ID |
| `Upi.copy` | Copy | कॉपी करें | કૉપિ કરો |
| `Upi.copied` | Copied | कॉपी हो गया | કૉપિ થયું |
| `Upi.personalIdNote` | Some UPI apps do not accept a prefilled amount for personal UPI IDs. Then the customer can pay {amount} to the UPI ID above. | कुछ UPI ऐप निजी UPI ID पर पहले से भरी रकम नहीं मानते। तब ग्राहक ऊपर दिए UPI ID पर {amount} भेज सकता है। | કેટલીક UPI એપ અંગત UPI ID પર પહેલેથી ભરેલી રકમ સ્વીકારતી નથી. ત્યારે ગ્રાહક ઉપરના UPI ID પર {amount} મોકલી શકે છે. |
| `Upi.cannotSee` | SilaiBook cannot see whether money arrived. When you see it in your UPI app, tap Mark received. | SilaiBook नहीं देख सकता कि पैसे आए या नहीं। अपने UPI ऐप में दिखे तब 'पैसे मिले दर्ज करें' दबाएँ। | SilaiBook જોઈ શકતું નથી કે પૈસા આવ્યા કે નહીં. તમારી UPI એપમાં દેખાય ત્યારે 'પૈસા મળ્યા નોંધો' દબાવો. |
| `Settings.title` | Settings | सेटिंग्स | સેટિંગ્સ |
| `Settings.intro` | More settings come later. | और सेटिंग्स बाद में आएँगी। | વધુ સેટિંગ્સ પછી આવશે. |
| `Settings.upiId` | Shop UPI ID | दुकान का UPI ID | દુકાનનું UPI ID |
| `Settings.upiIdHint` | For example shopname@okaxis. Customers pay to this ID. | जैसे shopname@okaxis. ग्राहक इसी ID पर पैसे भेजते हैं। | જેમ કે shopname@okaxis. ગ્રાહકો આ ID પર પૈસા મોકલે છે. |
| `Settings.dailyCapacity` | Deliveries per day | रोज़ की डिलीवरी | રોજની ડિલિવરી |
| `Settings.dailyCapacityHint` | The calendar warns when a day has more deliveries than this. | किसी दिन इससे ज़्यादा डिलीवरी होने पर कैलेंडर चेतावनी देगा। | કોઈ દિવસે આનાથી વધુ ડિલિવરી હોય ત્યારે કેલેન્ડર ચેતવણી આપશે. |
| `Settings.locale` | Language of customer messages | ग्राहक संदेशों की भाषा | ગ્રાહક સંદેશની ભાષા |
| `Settings.saved` | Saved. | सेव हो गया। | સેવ થયું. |
| `Settings.loadError` | We could not load settings. Please try again. | सेटिंग्स लोड नहीं हो सकीं। कृपया फिर से कोशिश करें। | સેટિંગ્સ લોડ ન થઈ શક્યાં. કૃપા કરીને ફરી પ્રયાસ કરો. |
| `Settings.errors.forbidden` | Only the shop owner can do this. | यह सिर्फ़ दुकान के मालिक कर सकते हैं। | આ ફક્ત દુકાનના માલિક કરી શકે છે. |
| `Settings.errors.generic` | Could not save. Please try again. | सेव नहीं हो सका। कृपया फिर से कोशिश करें। | સેવ ન થઈ શક્યું. કૃપા કરીને ફરી પ્રયાસ કરો. |
| `Calendar.title` | Calendar | कैलेंडर | કેલેન્ડર |
| `Calendar.intro` | Deliveries due per day against your daily capacity, and trials. | हर दिन की डिलीवरी आपकी रोज़ की क्षमता के मुकाबले, और ट्रायल। | દરેક દિવસની ડિલિવરી તમારી રોજની ક્ષમતા સામે, અને ટ્રાયલ. |
| `Calendar.prev` | Earlier | पहले | પહેલાં |
| `Calendar.next` | Later | बाद में | પછી |
| `Calendar.thisWeek` | This week | यह हफ़्ता | આ અઠવાડિયું |
| `Calendar.overdue` | Overdue | देर हो चुकी | મોડું થયું |
| `Calendar.overdueHint` | Due before today and not delivered. | आज से पहले देना था और अभी नहीं दिया। | આજ પહેલાં આપવાનું હતું અને હજી આપ્યું નથી. |
| `Calendar.deliveries` | Deliveries | डिलीवरी | ડિલિવરી |
| `Calendar.trials` | Trials | ट्रायल | ટ્રાયલ |
| `Calendar.capacity` | {count} of {capacity} | {capacity} में से {count} | {capacity} માંથી {count} |
| `Calendar.overCapacity` | Over capacity | क्षमता से ज़्यादा | ક્ષમતા કરતાં વધુ |
| `Calendar.today` | Today | आज | આજે |
| `Calendar.dayEmpty` | Nothing planned. | कुछ तय नहीं। | કંઈ નક્કી નથી. |
| `Calendar.loadError` | We could not load the calendar. Please try again. | कैलेंडर लोड नहीं हो सका। कृपया फिर से कोशिश करें। | કેલેન્ડર લોડ ન થઈ શક્યું. કૃપા કરીને ફરી પ્રયાસ કરો. |
| `Calendar.overCapacityWarning` | That day would have {count} deliveries; your daily capacity is {capacity}. You can still save. | उस दिन {count} डिलीवरी हो जाएँगी; आपकी रोज़ की क्षमता {capacity} है। फिर भी सेव कर सकते हैं। | તે દિવસે {count} ડિલિવરી થઈ જશે; તમારી રોજની ક્ષમતા {capacity} છે. છતાં સેવ કરી શકો છો. |
| `LOCALE_LABELS` (src/i18n/routing.ts) | English | ?????? | ??????? |
