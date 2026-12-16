# Saqqa WhatsApp gateway: persistent Linux deployment

Use an existing Raspberry Pi or a persistent Linux VM, e.g. an eligible Oracle Always Free VM. Free cloud capacity and uptime are not guaranteed. Do not select a paid plan without approval. Baileys is unofficial; WhatsApp may restrict accounts. Send only expected transactional messages to consenting recipients; the official Business Platform is preferable for production.

## Docker Compose
On a trusted Linux host with Git and Docker Compose:
```sh
git clone --branch chatgpt/saqqa-gateway-deploy https://github.com/3laasaber/ELOLSOURCE.git
cd ELOLSOURCE/whatsapp-gateway
umask 077
printf 'WA_TOKEN=%s\nALLOWED_ORIGINS=https://YOUR-POS-HOST\n' "$(openssl rand -hex 32)" > .env
# Replace YOUR-POS-HOST with the actual HTTPS origin, without a trailing slash.
docker compose up -d --build
curl --fail http://127.0.0.1:3900/healthz
```

The service binds to loopback only. Configure your own trusted HTTPS reverse proxy or authenticated private tunnel to reach localhost:3900. Do not expose port 3900 directly. Preserve the Authorization header; restrict access to authorized POS devices/users. The same WA_TOKEN must be entered in the POS WhatsApp settings; do not commit or share it. Pair the dedicated business account by QR from the authorized POS screen. Status and QR require authentication; healthz discloses only process availability.

The named Docker volume preserves WhatsApp credentials across container rebuilds; never publish or copy it into a public repository. Do not run docker compose down -v unless intentionally deleting the session. Back up the volume privately and securely. Queue and daily counters remain in memory and are lost on restart. Test one consented transactional message before enabling automation.

Daily report generation currently runs in the POS browser, not in this gateway. Always-on reporting requires a separate server-side scheduler and authorized access to the sales data. This deployment alone does not provide that feature.
