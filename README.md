# Tableside (QR-Table_Service)

Diners scan a table QR code to call a waiter, ask for the bill, view the menu or chat.
See `Tableside Build Plan.md` for the phases.

## Run locally

    nvm use              # Node 22
    npm install
    cp .env.example .env
    npm run dev          # http://127.0.0.1:3000
    npm test

## Deploy (Ubuntu VPS)

1. Install Node 22 (at `/usr/bin/node`) and Caddy.
2. Point your domain's A record at the server.
3. Create the user: `sudo useradd --system tableside`
4. Copy the project to `/opt/tableside` (without `node_modules`), then run `npm ci --omit=dev` there.
5. Create `/opt/tableside/.env` from `.env.example`.
6. Copy `deploy/tableside.service` to `/etc/systemd/system/`, then `sudo systemctl enable --now tableside`.
7. Copy `deploy/Caddyfile` to `/etc/caddy/Caddyfile`, set your domain, then `sudo systemctl reload caddy`.
8. In Cloudflare, proxy the record and set SSL/TLS mode to Full (strict).
