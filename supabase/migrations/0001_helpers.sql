-- 0001: private schema, default privileges, shared helper functions.
-- Deny by default: new tables get no grants for anon or authenticated.
-- Grants are written explicitly in 0006_rls_and_grants.sql.

alter default privileges in schema public revoke all on tables from anon, authenticated;
alter default privileges in schema public revoke all on sequences from anon, authenticated;
alter default privileges in schema public revoke execute on functions from public, anon, authenticated;

create schema if not exists app;
revoke all on schema app from public;
grant usage on schema app to authenticated, service_role;

create or replace function app.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

-- 64 hex characters. Each gen_random_uuid() has 122 random bits.
create or replace function app.new_token()
returns text
language sql
volatile
set search_path = ''
as $$
  select replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
$$;
revoke all on function app.new_token() from public;
-- Column defaults run as the inserting role, so the roles that insert tokens need execute.
grant execute on function app.new_token() to authenticated, service_role;
