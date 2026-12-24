#!/bin/sh
# rba-database.sh: the login role rba and the database rba, owned by it, in the
# own profile's PostgreSQL, for the RONL Business API (profile rba), and in it
# the table audit_logs, owned by rba. The backend creates its other tables at
# start-up, but not audit_logs: without it every audit write fails with
# 'relation "audit_logs" does not exist'.
#
# Run by the one-shot service rba-database on every start with --profile rba,
# so an installation whose data volume existed before RBA was switched on gets
# them too (init-databases.sh runs on an empty volume only). Idempotent: creates
# only what is missing, and never changes an existing role's password.
#
#   PGHOST             the stack's PostgreSQL service (postgres)
#   PGUSER             its superuser (postgres)
#   PGPASSWORD         that superuser's password (POSTGRES_PASSWORD)
#   RBA_DB_PASSWORD    the password for a NEW role rba
#
# psql quotes the password with :'var', so any character is safe here;
# RBA_DATABASE_URL in .env still needs a URL-safe password (hex).

set -eu

: "${PGHOST:?PGHOST is required}"
: "${PGPASSWORD:?PGPASSWORD is required}"
: "${RBA_DB_PASSWORD:?RBA_DB_PASSWORD is required}"
export PGUSER="${PGUSER:-postgres}"
export PGDATABASE=postgres

q() { psql -v ON_ERROR_STOP=1 -X -q -t -A "$@"; }

added=0

if [ -z "$(q -c "SELECT 1 FROM pg_roles WHERE rolname = 'rba'")" ]; then
  q -v rba_password="$RBA_DB_PASSWORD" <<'SQL'
CREATE ROLE rba LOGIN PASSWORD :'rba_password';
SQL
  echo "rba-database: added role rba"
  added=$((added + 1))
fi

# CREATE DATABASE cannot run inside a transaction block, so on its own.
if [ -z "$(q -c "SELECT 1 FROM pg_database WHERE datname = 'rba'")" ]; then
  q -c 'CREATE DATABASE rba OWNER rba'
  echo "rba-database: added database rba"
  added=$((added + 1))
fi

# The table audit_logs and its indexes, exactly as RBA defines them in
# config/postgres/init-databases.sql, created as rba so that rba owns them.
# This part can go once RBA's backend creates the table itself
# (ronl-business-api#602).
if [ -z "$(q -d rba -c "SELECT 1 WHERE to_regclass('public.audit_logs') IS NOT NULL")" ]; then
  q -d rba <<'SQL'
SET ROLE rba;
CREATE TABLE IF NOT EXISTS audit_logs (
    id SERIAL PRIMARY KEY,
    timestamp TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    tenant_id VARCHAR(255) NOT NULL,
    user_id VARCHAR(255) NOT NULL,
    action VARCHAR(100) NOT NULL,
    resource_type VARCHAR(100),
    resource_id VARCHAR(255),
    details JSONB,
    ip_address INET,
    user_agent TEXT,
    result VARCHAR(50) NOT NULL,
    error_message TEXT,
    request_id VARCHAR(255),
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);
SQL
  echo "rba-database: added table audit_logs"
  added=$((added + 1))
fi

for column in tenant_id user_id timestamp action request_id; do
  index="idx_audit_logs_$column"
  if [ -z "$(q -d rba -c "SELECT 1 WHERE to_regclass('public.$index') IS NOT NULL")" ]; then
    q -d rba -c "SET ROLE rba; CREATE INDEX IF NOT EXISTS $index ON audit_logs($column)"
    echo "rba-database: added index $index"
    added=$((added + 1))
  fi
done

if [ "$added" = 0 ]; then
  echo "rba-database: nothing to add, role rba, database rba and table audit_logs are there"
fi
