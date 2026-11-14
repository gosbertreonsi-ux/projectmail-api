#!/usr/bin/env bash
# Operator-run internal launch candidate. Does not deploy to an unowned VPS.
set -Eeuo pipefail
cd "$(dirname "$0")/../.."
envfile=deploy/selfhost/stack.env
composefile=deploy/selfhost/compose.yaml
if [[ ! -f "$envfile" ]]; then echo "BLOCKED: configure $envfile using stack.env.example"; exit 2; fi
command -v docker >/dev/null || { echo "BLOCKED: Docker missing"; exit 2; }
compose=(docker compose --env-file "$envfile" -f "$composefile")
"${compose[@]}" --profile maintenance config --quiet
check_cert(){
 [[ -s deploy/selfhost/certs/fullchain.pem && -s deploy/selfhost/certs/privkey.pem ]] ||
   { echo "BLOCKED: install real TLS certificate and private key in deploy/selfhost/certs"; exit 2; }
 openssl x509 -checkend 604800 -noout -in deploy/selfhost/certs/fullchain.pem >/dev/null ||
   { echo "BLOCKED: invalid/expiring mailserver TLS certificate"; exit 2; }
}
preflight(){
 check_cert
 "${compose[@]}" --profile maintenance run --build --rm --no-deps preflight
 echo "PASS: deployment configuration/DNS checks; manual delivery gates still required."
}
migrate(){
 echo "Backup dedicated ProjectMail PostgreSQL before migrating."
 read -r -p "Type MIGRATE PROJECTMAIL to approve: " consent
 [[ "$consent" == "MIGRATE PROJECTMAIL" ]] || { echo "Cancelled"; exit 2; }
 "${compose[@]}" up -d db
 "${compose[@]}" --profile maintenance run --build --rm -e PROJECTMAIL_MIGRATION_APPROVED=true migrate
}
start(){
 preflight
 "${compose[@]}" up -d db mailserver
 "${compose[@]}" --profile maintenance run --build --rm smtpcheck
 local count
 count="$("${compose[@]}" exec -T db psql -U projectmail -d projectmail -tAc 'SELECT count(*) FROM mail_schema_migrations' 2>/dev/null || true)"
 [[ "$count" =~ ^[[:space:]]*9[[:space:]]*$ ]] ||
   { echo "BLOCKED: run explicit ProjectMail migration first"; exit 2; }
 "${compose[@]}" up -d --build api caddy
 echo "Internal stack started. Public launch and E-Shop cutover still require real external mail/relay tests."
}
case "${1:-}" in
  preflight) preflight;;
  migrate) migrate;;
  start) start;;
  status) "${compose[@]}" ps;;
  *) echo "Usage: ./deploy/selfhost/launch.sh preflight|migrate|start|status"; exit 2;;
esac
