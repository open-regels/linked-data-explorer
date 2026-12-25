#!/bin/sh
# rba-realm.sh: add what the RONL Business API needs to the realm ronl of the own
# profile's Keycloak: the realm roles citizen, caseworker and admin, the public
# client ronl-business-api and its token mappers. Keycloak imports
# ronl-realm.json on its first start only, so an installation that existed
# before the RONL Business API was switched on gets them here.
#
# Idempotent: creates only what is missing, and never deletes or replaces what
# is there. The one change to an existing item: an RBA_URL the client does not
# list yet is added to its redirect URIs, web origins and post-logout redirect
# URIs (the realm was imported with an earlier, or the default, RBA_URL). The
# definitions are those of ronl-realm.json: change both together.
#
# No user attributes are declared: this Keycloak (23) has no declarative user
# profile, so any attribute a mapper reads can be set on a user as it is.
#
#   KEYCLOAK_BASE_URL         Keycloak, e.g. http://keycloak:8080
#   KEYCLOAK_ADMIN            its admin account (default admin)
#   KEYCLOAK_ADMIN_PASSWORD   that account's password
#   RBA_URL                   the origin of the RONL Business API
#   KCADM_TIMEOUT             seconds one kcadm call may take (default 60)
#
# Runs in the Keycloak image, with its kcadm.sh. Exits 1 on the first failure,
# and on a kcadm call that does not finish within KCADM_TIMEOUT, so a hang can
# never block `docker compose up`.
#
# The admin password is passed as --password, so it is on kcadm's command line
# while the sign-in runs. Keycloak 23's kcadm has no environment variable or
# file for it, and piping it to its prompt on stdin hung at random (the
# prompt sometimes never saw the line). This is a short-lived one-shot on the
# stack's internal network, signing in to the stack's own Keycloak.

set -eu

: "${KEYCLOAK_BASE_URL:?KEYCLOAK_BASE_URL is required}"
: "${KEYCLOAK_ADMIN_PASSWORD:?KEYCLOAK_ADMIN_PASSWORD is required}"
: "${RBA_URL:?RBA_URL is required}"
KEYCLOAK_ADMIN=${KEYCLOAK_ADMIN:-admin}
KCADM=${KCADM:-/opt/keycloak/bin/kcadm.sh}
KCADM_TIMEOUT=${KCADM_TIMEOUT:-60}
REALM=ronl
CLIENT=ronl-business-api

die() { echo "rba-realm: $1" >&2; exit 1; }

# 0 would switch the bound off (timeout 0 never ends the call).
case $KCADM_TIMEOUT in
  '' | *[!0-9]*) die "KCADM_TIMEOUT must be a whole number of seconds, got '$KCADM_TIMEOUT'" ;;
  *[!0]*) ;;
  *) die "KCADM_TIMEOUT must be at least 1 second (0 would switch the bound off), got '$KCADM_TIMEOUT'" ;;
esac

# An origin only: http(s)://host[:port], in lower case, with no path (not even
# a trailing slash), user info, query, fragment or wildcard, and a port of 1 to
# 5 digits if any. It goes into the client's redirect URIs as "$RBA_URL/*".
# rba-preflight in compose.yaml checks it the same way: change both together.
case $RBA_URL in
  http://*) host_port=${RBA_URL#http://} ;;
  https://*) host_port=${RBA_URL#https://} ;;
  *) die "RBA_URL must start with http:// or https://, got '$RBA_URL'" ;;
esac
case $host_port in
  '' | [:.-]* | *: | *[!]A-Za-z0-9.:[-]*)
    die "RBA_URL must be an origin, http(s)://host[:port] with no path or trailing slash, got '$RBA_URL'" ;;
  *[ABCDEFGHIJKLMNOPQRSTUVWXYZ]*)
    die "RBA_URL must be in lower case (Keycloak and CORS compare origins exactly), got '$RBA_URL'" ;;
esac
case $host_port in
  \[*\]*) port_part=${host_port#*\]} ;; # an IPv6 literal, [::1]
  *:*) port_part=:${host_port#*:} ;;
  *) port_part= ;;
esac
case $port_part in
  '') ;;
  :*)
    case ${port_part#:} in
      '' | *[!0-9]* | ??????*) die "RBA_URL's port must be 1 to 5 digits after the host, got '$RBA_URL'" ;;
    esac
    ;;
  *) die "RBA_URL must be an origin, http(s)://host[:port] with no path or trailing slash, got '$RBA_URL'" ;;
esac

config=$(mktemp)
trap 'rm -f "$config"' EXIT

# Every kcadm call is bounded: timeout ends it (TERM, then KILL 5 s later) and
# exits 124, or 137 if it had to kill it. 137 is also what any other KILL (the
# kernel's out-of-memory killer, say) leaves, so kc names both causes for it.
# stdin is passed on: kcadm reads the client and mapper JSON from it (-f -).
kc() {
  rc=0
  timeout -k 5 "$KCADM_TIMEOUT" "$KCADM" "$@" --config "$config" || rc=$?
  case $rc in
    124) echo "rba-realm: kcadm $1 $2 did not finish within ${KCADM_TIMEOUT}s against $KEYCLOAK_BASE_URL (timed out); stopped" >&2 ;;
    137) echo "rba-realm: kcadm $1 $2 did not finish against $KEYCLOAK_BASE_URL (timed out after ${KCADM_TIMEOUT}s, or killed); stopped" >&2 ;;
  esac
  return "$rc"
}

out=$(kc config credentials --server "$KEYCLOAK_BASE_URL" --realm master \
  --user "$KEYCLOAK_ADMIN" --password "$KEYCLOAK_ADMIN_PASSWORD" 2>&1) ||
  die "cannot sign in to Keycloak at $KEYCLOAK_BASE_URL as '$KEYCLOAK_ADMIN' (is it running; are KEYCLOAK_ADMIN and KEYCLOAK_ADMIN_PASSWORD those of its first start?): $out"

added=0

has_line() { # has_line LIST LINE
  case "
$1
" in
    *"
$2
"*) return 0 ;;
    *) return 1 ;;
  esac
}

roles=$(kc get roles -r "$REALM" --fields name --format csv --noquotes) ||
  die "cannot read the roles of realm $REALM"

ensure_role() { # ensure_role NAME DESCRIPTION
  if has_line "$roles" "$1"; then return 0; fi
  kc create roles -r "$REALM" -s "name=$1" -s "description=$2" ||
    die "creating role $1 failed"
  echo "rba-realm: added role $1"
  added=$((added + 1))
}

ensure_role citizen 'Citizen using the services of the RONL Business API'
ensure_role caseworker 'Caseworker processing applications in the RONL Business API'
ensure_role admin 'Administrator of the RONL Business API'

client_id() {
  kc get clients -r "$REALM" -q "clientId=$CLIENT" --fields id --format csv --noquotes
}

id=$(client_id) || die "cannot read the clients of realm $REALM"
if [ -z "$id" ]; then
  kc create clients -r "$REALM" -f - <<JSON || die "creating client $CLIENT failed"
{
  "clientId": "$CLIENT",
  "name": "RONL Business API",
  "enabled": true,
  "publicClient": true,
  "standardFlowEnabled": true,
  "directAccessGrantsEnabled": false,
  "implicitFlowEnabled": false,
  "redirectUris": ["$RBA_URL/*"],
  "webOrigins": ["$RBA_URL"],
  "attributes": {
    "post.logout.redirect.uris": "$RBA_URL/*",
    "pkce.code.challenge.method": "S256",
    "access.token.lifespan": "900"
  }
}
JSON
  echo "rba-realm: added client $CLIENT"
  added=$((added + 1))
  id=$(client_id) || die "cannot read the clients of realm $REALM"
  [ -n "$id" ] || die "client $CLIENT is not there after creating it"
fi

# The client's URLs. Keycloak imports the realm on its first start only, with
# RBA_URL as it was then (http://rba.localhost when unset). When RBA is switched
# on later at another origin, RBA_URL is ADDED to the redirect URIs, web origins
# and post-logout redirect URIs. Nothing there is ever replaced or removed.
client=$(kc get "clients/$id" -r "$REALM") || die "cannot read client $CLIENT"

array_line() { # array_line FIELD: kcadm prints a JSON array on one line
  printf '%s\n' "$client" | grep -E "^ *\"$1\" : \[" || true
}

ensure_in_array() { # ensure_in_array FIELD VALUE
  case $(array_line "$1") in
    *"\"$2\""*) return 0 ;;
  esac
  kc update "clients/$id" -r "$REALM" -s "$1+=$2" || die "adding $2 to $1 of client $CLIENT failed"
  echo "rba-realm: added $2 to $1 of client $CLIENT"
  added=$((added + 1))
}

ensure_in_array redirectUris "$RBA_URL/*"
ensure_in_array webOrigins "$RBA_URL"

# An attribute, not an array: the URIs separated by ##.
logout=$(printf '%s\n' "$client" |
  sed -n 's/^ *"post\.logout\.redirect\.uris" : "\([^"]*\)".*/\1/p')
case "##$logout##" in
  *"##$RBA_URL/*##"*) ;;
  *)
    if [ -n "$logout" ]; then value="$logout##$RBA_URL/*"; else value="$RBA_URL/*"; fi
    kc update "clients/$id" -r "$REALM" -s "attributes.\"post.logout.redirect.uris\"=$value" ||
      die "adding $RBA_URL/* to the post-logout redirect URIs of client $CLIENT failed"
    echo "rba-realm: added $RBA_URL/* to the post-logout redirect URIs of client $CLIENT"
    added=$((added + 1))
    ;;
esac

mappers=$(kc get "clients/$id/protocol-mappers/models" -r "$REALM" --fields name --format csv --noquotes) ||
  die "cannot read the mappers of client $CLIENT"

ensure_mapper() { # ensure_mapper NAME TYPE CONFIG_JSON_MEMBERS
  if has_line "$mappers" "$1"; then return 0; fi
  kc create "clients/$id/protocol-mappers/models" -r "$REALM" -f - <<JSON || die "creating mapper $1 failed"
{
  "name": "$1",
  "protocol": "openid-connect",
  "protocolMapper": "$2",
  "consentRequired": false,
  "config": { $3 }
}
JSON
  echo "rba-realm: added mapper $1"
  added=$((added + 1))
}

in_all_tokens='"id.token.claim": "true", "access.token.claim": "true", "userinfo.token.claim": "true"'

# claim_mapper NAME TYPE USER_ATTRIBUTE CLAIM [JSON_TYPE]
claim_mapper() {
  ensure_mapper "$1" "$2" \
    "\"user.attribute\": \"$3\", \"claim.name\": \"$4\", \"jsonType.label\": \"${5:-String}\", $in_all_tokens"
}

attribute=oidc-usermodel-attribute-mapper
property=oidc-usermodel-property-mapper

claim_mapper municipality $attribute municipality municipality
claim_mapper organisation_type $attribute organisation_type organisation_type
claim_mapper assurance_level $attribute assurance_level loa
claim_mapper bsn $attribute bsn bsn
claim_mapper employee_id $attribute employee_id employeeId
claim_mapper mandate $attribute mandate mandate JSON
claim_mapper preferred_username $property username preferred_username
claim_mapper email $property email email
claim_mapper given_name $property firstName given_name
claim_mapper family_name $property lastName family_name
ensure_mapper realm_roles oidc-usermodel-realm-role-mapper \
  "\"claim.name\": \"realm_access.roles\", \"jsonType.label\": \"String\", \"multivalued\": \"true\", $in_all_tokens"
ensure_mapper audience-mapper oidc-audience-mapper \
  "\"included.client.audience\": \"$CLIENT\", \"id.token.claim\": \"false\", \"access.token.claim\": \"true\", \"userinfo.token.claim\": \"false\""

if [ "$added" = 0 ]; then
  echo "rba-realm: nothing to add, realm $REALM already has the roles, the client $CLIENT with RBA_URL, and its mappers"
else
  echo "rba-realm: added $added item(s) to realm $REALM"
fi
