#!/bin/sh
# preflight.sh: refuses to start the CRM (profile crm) while one of its settings is
# missing, a placeholder or unresolvable. It only looks host names up; it connects
# to nothing. Run by the one-shot crm-preflight.
set -eu

fail=0
no() { echo "crm preflight: $*" >&2; fail=1; }

# As rba-preflight in compose.yaml checks RBA_URL: an origin, in lower case.
case $CRM_URL in
  http://*) host_port=${CRM_URL#http://} ;;
  https://*) host_port=${CRM_URL#https://} ;;
  *) host_port= ;;
esac
port=
case $host_port in *:*) port=${host_port#*:} ;; esac
case $host_port in
  '' | [:.-]* | *: | *[!a-z0-9.:-]*)
    no "set CRM_URL in .env to an origin in lower case, http(s)://host[:port] with no path or trailing slash (got '$CRM_URL')" ;;
esac
case $port in
  *[!0-9]* | ??????*) no "set CRM_URL in .env with a port of 1 to 5 digits after the host, if any (got '$CRM_URL')" ;;
esac

# Empty: CRM_URL. Unlike that one it may have a path.
case $CRM_HOME_URL in
  *[!A-Za-z0-9:/._~%-]*) no "set CRM_HOME_URL in .env to an address without query or spaces (got '$CRM_HOME_URL')" ;;
  '' | http://?* | https://?*) ;;
  *) no "set CRM_HOME_URL in .env to an address that starts with http:// or https:// (got '$CRM_HOME_URL')" ;;
esac

for name in CRM_DB_PASSWORD CRM_ADMIN_PASSWORD CRM_OIDC_CLIENT_SECRET; do
  value=$(printenv "$name" || true)
  case $value in
    '' | change-me*) no "set $name in .env (generate one: openssl rand -hex 24)" ;;
  esac
done
# It goes into Keycloak's JSON as it is.
case $CRM_OIDC_CLIENT_SECRET in
  *[!A-Za-z0-9_.~-]*) no "use only letters, digits and _ . ~ - in CRM_OIDC_CLIENT_SECRET (generate one: openssl rand -hex 24)" ;;
esac

resolves() { # resolves NAME HOST
  if [ -z "$2" ]; then
    no "set $1 in .env"
  elif ! getent hosts "$2" >/dev/null 2>&1; then
    no "$1 names host '$2', which does not resolve here (without --profile own, set it to your own service)"
  fi
}
host=${KEYCLOAK_URL#*://}
host=${host%%/*}
resolves KEYCLOAK_URL "${host%:*}"
resolves CRM_DB_HOST "$CRM_DB_HOST"

[ "$fail" = 0 ] && echo "crm preflight: settings set"
exit "$fail"
