# SilaiBook project rules

The blueprint is the source of truth. The decisions file refines it and wins on conflicts.

#[[file:docs/blueprint.md]]

#[[file:docs/decisions.md]]

- Work in the phases listed in the blueprint. Do not start the next phase without the user's OK.
- Never put the Supabase service key in client code.
- Every new table: RLS on, no `anon` grants, explicit `authenticated` grants, composite foreign keys for same-boutique checks, and tests.
