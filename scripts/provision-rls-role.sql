-- =============================================================================
-- RESTU — Least-Privilege Non-Superuser Runtime Database Role (NOBYPASSRLS)
-- =============================================================================
-- Usage:
--   psql "$DATABASE_URL" \
--     -v app_user="restu_app" \
--     -v app_password="STRONG_GENERATED_PASSWORD" \
--     -f scripts/provision-rls-role.sql
--
-- Security Properties:
--   * NOSUPERUSER, NOCREATEDB, NOCREATEROLE, NOINHERIT, NOBYPASSRLS
--   * Cannot bypass Row-Level Security policies on any tenant-owned table
--   * Restricted to DML (SELECT, INSERT, UPDATE, DELETE) + sequence usage only
--   * TRUNCATE privilege is explicitly withheld (protects immutable GL tables)
--   * Schema migrations MUST run using a separate privileged migration role
--   * Post-Migration Note (F-08): ALTER DEFAULT PRIVILEGES only applies to
--     tables created by the exact role that executed this script. Re-run this
--     script (or the GRANT ALL TABLES statement below) after applying new
--     migrations (e.g. 019, 020) if the migration role differs.
-- =============================================================================

SELECT format(
  'DO $$ BEGIN
     IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = %L) THEN
       CREATE ROLE %I LOGIN PASSWORD %L NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS;
     ELSE
       ALTER ROLE %I WITH LOGIN PASSWORD %L NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS;
     END IF;
   END $$;',
  :'app_user', :'app_user', :'app_password', :'app_user', :'app_password'
) \gexec

SELECT format('REVOKE CREATE ON SCHEMA public FROM PUBLIC;') \gexec
SELECT format('GRANT USAGE ON SCHEMA public TO %I;', :'app_user') \gexec
SELECT format('REVOKE TRUNCATE ON ALL TABLES IN SCHEMA public FROM %I;', :'app_user') \gexec
SELECT format('GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO %I;', :'app_user') \gexec
SELECT format('GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO %I;', :'app_user') \gexec
SELECT format('ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO %I;', :'app_user') \gexec
SELECT format('ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO %I;', :'app_user') \gexec

-- Verify role attributes (must show rolsuper = f, rolbypassrls = f)
SELECT rolname, rolsuper, rolbypassrls, rolcreatedb, rolcreaterole
FROM pg_roles
WHERE rolname = :'app_user';
