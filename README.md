# Tableside (QR-Table_Service)

Diners scan a table QR code to call a waiter, ask for the bill, view the menu or chat.
See `Tableside Build Plan.md` for the phases.

## Run locally

    nvm use              # Node 22
    npm install
    cp .env.example .env # then set SESSION_SECRET and COOKIE_SECURE=false
    npm run vapid        # push notification keys, once
    npm run seed         # demo restaurant; prints the staff password and table tokens once
    npm run dev          # http://127.0.0.1:3000
    npm run links        # guest page address for each demo table
    npm run create-restaurant -- --name "Cafe Roma" --email owner@example.com --tables 10
    npm test

To open the guest page on a phone on the same Wi-Fi, start with `HOST=0.0.0.0 npm run dev`
and run `npm run links -- http://<this computer's IP>:3000`.

## Deploy (Ubuntu VPS)

1. Install Node 22 (at `/usr/bin/node`) and Caddy.
2. Point your domain's A record at the server.
3. Create the user: `sudo useradd --system tableside`
4. Copy the project to `/opt/tableside` (without `node_modules`), then run `npm ci --omit=dev` there.
5. Create `/opt/tableside/.env` from `.env.example` (new `SESSION_SECRET`, `COOKIE_SECURE=true`).
   Set `PUBLIC_URL` to your address before printing QR codes.
   Create `/opt/tableside/data`, owned by `tableside`, for the database and menu uploads.
6. Copy `deploy/tableside.service` to `/etc/systemd/system/`, then `sudo systemctl enable --now tableside`.
7. Copy `deploy/Caddyfile` to `/etc/caddy/Caddyfile`, set your domain, then `sudo systemctl reload caddy`.
8. In Cloudflare, proxy the record and set SSL/TLS mode to Full (strict).
9. Before real guests: configure Caddy `trusted_proxies` for Cloudflare's addresses. Without this,
   the app sees Cloudflare's IP instead of the guest's, and guests share per-IP limits.

## API

| Method and path | Who |
| --- | --- |
| `GET /t/:token` | Guest: the page |
| `GET /api/t/:token` | Guest: table state |
| `POST /api/t/:token/tickets` `{"type":"call"}` (or `bill`, `menu`) | Guest |
| `GET`, `POST /api/t/:token/messages` `{"body":"..."}` | Guest |
| `POST /api/staff/login` `{"email":"...","password":"..."}`, `/logout` | Staff |
| `GET /staff` | Staff: the dashboard |
| `GET /admin`, `/admin/print` | Admin: setup and printable QR codes |
| `/api/admin/...` tables, staff, menu, QR codes | Admin |
| `GET /menu/:file` | Public: uploaded menu PDF |
| `GET /api/staff/me`, `/chats` | Staff |
| `GET /api/staff/push/key`, `POST /api/staff/push/subscribe`, `/unsubscribe` | Staff |
| `GET /api/staff/tickets` | Staff |
| `POST /api/staff/tickets/:id/seen`, `/done` | Staff |
| `POST /api/staff/tables/:id/messages` | Staff |
| `GET /ws?token=...` (guest) or with the session cookie (staff); `&after=<event id>` to catch up | Both |
