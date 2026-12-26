#!/usr/bin/env sh
# Starts the local TwinID test stack (see docker-compose.local.yml).
set -e
cd "$(dirname "$0")/.."
if [ ! -f .env.local ]; then
  {
    echo "SESSION_SECRET=$(openssl rand -hex 32)"
    echo "AUDIT_HMAC_KEY=$(openssl rand -hex 32)"
    echo "INBOUND_WEBHOOK_SECRET=$(openssl rand -hex 32)"
    echo "FIELD_ENCRYPTION_KEY=$(openssl rand -base64 32)"
    echo "SEARCH_PROVIDER=duckduckgo"
    echo "BREACH_PROVIDER=leakcheck"
    echo "ACCOUNT_PROVIDER=emailrep"
  } > .env.local
  echo "Created .env.local with fresh local secrets."
fi
docker compose -f docker-compose.local.yml up --build -d
echo
echo "TwinID is starting. Open http://localhost:3000 in about a minute."
echo "Logs:  docker compose -f docker-compose.local.yml logs -f api"
echo "Stop:  docker compose -f docker-compose.local.yml down      (add -v to wipe the data)"
