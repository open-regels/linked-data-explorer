#!/bin/sh
# Runs once, when the postgres container starts on an EMPTY data volume
# (docker-entrypoint-initdb.d). Creates a database and a login role for the
# LDE backend and one for Operaton, each owning its own database. The
# passwords come from the environment (deploy/compose/.env); nothing secret
# lives in this file. psql quotes them with :'var', so any character is safe
# here; DATABASE_URL in .env still needs a URL-safe password (hex).
set -eu

psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname postgres \
  -v lde_password="$LDE_DB_PASSWORD" \
  -v operaton_password="$OPERATON_DB_PASSWORD" <<'SQL'
CREATE ROLE lde LOGIN PASSWORD :'lde_password';
CREATE DATABASE lde OWNER lde;
CREATE ROLE operaton LOGIN PASSWORD :'operaton_password';
CREATE DATABASE operaton OWNER operaton;
SQL
