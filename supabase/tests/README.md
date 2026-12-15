# Database tests

`rls.test.ts` runs every migration in `supabase/migrations` against PGlite, after `setup.sql` (a stub of Supabase roles, `auth.uid()` and `storage`).

Run (after `npm install -D @electric-sql/pglite vitest`):

    npx vitest run supabase/tests

Status: written, NOT YET RUN. The build sandbox had no npm registry access and no working Docker, so neither the migrations nor these tests have been executed. Expect small fixes on the first run.

What PGlite cannot test is listed in `docs/decisions.md` under "Local testing".
