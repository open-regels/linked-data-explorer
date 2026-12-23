#!/bin/sh
# rba-realm.sh: add what the RONL Business API needs to the realm ronl of the own
# profile's Keycloak: the realm roles citizen, caseworker and admin, the public
# client ronl-business-api and its token mappers. Keycloak imports
# ronl-realm.json on its first start only, so an installation that existed
# before the RONL Business API was switched on gets them here.
#
# Idempotent: creates only what is missing, and never changes or deletes what is
# there. The definitions are those of ronl-realm.json: change both together.
#
# No user attributes are declared: this Keycloak (23) has no declarative user
# profile, so any attribute a mapper reads can be set on a user as it is.
#
#   KEYCLOAK_BASE_URL         Keycloak, e.g. http://keycloak:8080
#   KEYCLOAK_ADMIN            its admin account (default admin)
#   KEYCLOAK_ADMIN_PASSWORD   that account's password
#   RBA_URL                   the origin of the RONL Business API
#
# Runs in the Keycloak image, with its kcadm.sh. Exits 1 on the first failure.

set -eu

: "${KEYCLOAK_BASE_URL:?KEYCLOAK_BASE_URL is required}"
: "${KEYCLOAK_ADMIN_PASSWORD:?KEYCLOAK_ADMIN_PASSWORD is required}"
: "${RBA_URL:?RBA_URL is required}"
KEYCLOAK_ADMIN=${KEYCLOAK_ADMIN:-admin}
KCADM=${KCADM:-/opt/keycloak/bin/kcadm.sh}
REALM=ronl
CLIENT=ronl-business-api

die() { echo "rba-realm: $1" >&2; exit 1; }

case $RBA_URL in
  *[\"\\\ ]* | */) die "RBA_URL must be an origin without a trailing slash, got '$RBA_URL'" ;;
  http://?* | https://?*) ;;
  *) die "RBA_URL must start with http:// or https://, got '$RBA_URL'" ;;
esac

config=$(mktemp)
trap 'rm -f "$config"' EXIT

kc() { "$KCADM" "$@" --config "$config"; }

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
  echo "rba-realm: nothing to add, realm $REALM already has the roles, the client $CLIENT and its mappers"
else
  echo "rba-realm: added $added item(s) to realm $REALM"
fi
