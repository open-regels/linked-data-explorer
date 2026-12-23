#!/bin/sh
# rba-database.sh: the login role rba and the database rba, owned by it, in the
# own profile's PostgreSQL, for the RONL Business API (profile rba). The
# backend creates its tables in it at start-up.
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

if [ "$added" = 0 ]; then
  echo "rba-database: nothing to add, role rba and database rba are there"
fi
