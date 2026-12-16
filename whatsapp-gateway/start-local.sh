#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")"
umask 077
command -v docker >/dev/null || { echo "Install Docker Engine first."; exit 1; }
docker compose version >/dev/null || { echo "Install Docker Compose v2 first."; exit 1; }
command -v openssl >/dev/null || { echo "Install openssl first."; exit 1; }
command -v curl >/dev/null || { echo "Install curl first."; exit 1; }

if [ ! -f .env ]; then
  printf 'WA_TOKEN=%s\nALLOWED_ORIGINS=https://alsaka.vercel.app\n' "$(openssl rand -hex 32)" > .env
  chmod 600 .env
else
  echo "Existing .env preserved. Check its WA_TOKEN and ALLOWED_ORIGINS before use."
fi
docker compose up -d --build
for ((i=0; i<30; i++)); do
  if curl --silent --fail --max-time 3 http://127.0.0.1:3900/healthz >/dev/null; then
    echo "Gateway HTTP health check passed."
    echo "This does NOT confirm WhatsApp pairing."
    echo "Gateway listens on 127.0.0.1:3900; use a trusted HTTPS reverse proxy for remote access."
    echo "Read WA_TOKEN locally from .env; do not paste it into chat or public logs."
    exit 0
  fi
  sleep 2
done
docker compose ps
echo "Health check failed. Inspect local logs privately with docker compose logs --tail=100 gateway."
exit 1
