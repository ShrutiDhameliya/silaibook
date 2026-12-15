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

## Local testing
Docker and the Supabase CLI were not usable in the build sandbox, and the npm registry was blocked. SQL tests use PGlite through Vitest, with a stub of Supabase's `auth`, roles and `storage` schemas (`supabase/tests/setup.sql`).
PGlite cannot test: real Supabase Auth and JWT handling, PostgREST behavior (column privileges through the API, RPC exposure), Storage API and the real `storage` schema and policies, signed URLs, Realtime, extensions that Supabase preinstalls, or the exact Postgres major version. Test these on a real Supabase project before launch.
