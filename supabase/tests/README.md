# Database tests

`rls.test.ts` runs every migration in `supabase/migrations` against PGlite, after `setup.sql` (a stub of Supabase roles, `auth.uid()` and `storage`).

Run: `npm run test:db` (PGlite and Vitest are dev dependencies).

Status: 48 tests pass against PGlite. One fix was needed on first run: `app.is_member` and `app.is_owner` moved from 0001 to 0002, because SQL function bodies are validated at creation and `public.members` must exist first.

What PGlite cannot test is listed in `docs/decisions.md` under "Local testing".
