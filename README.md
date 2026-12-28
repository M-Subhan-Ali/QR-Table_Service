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
    npm run backup      # copies the database and menus to BACKUP_DIR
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

10. Nightly backup: copy `deploy/tableside-backup.service` and `.timer` to `/etc/systemd/system/`,
    set `BACKUP_DIR` in `.env` to another disk that `tableside` can write to, then
    `sudo systemctl enable --now tableside-backup.timer`.
    To restore: stop the app, delete `data/tableside.db-wal` and `-shm`, copy the backup's
    `tableside.db` and `uploads` into `data/`, then start the app.
11. Point an uptime monitor at `/healthz`.

## Spam control

A table that sends more than 60 taps and messages a minute is muted for 15 minutes; staff can
unmute it on the dashboard, and block single phones there. Phones are known by a cookie, so
clearing cookies gets round a block (the table mute still applies). Guest requests are logged
with IP address and time and deleted after 30 days.

## Bot check (Turnstile)

Off unless `TURNSTILE_SITE_KEY` and `TURNSTILE_SECRET_KEY` are both set. When on, a new phone is
checked before its first tap or message, and again after 30 days. Create the free keys in the
Cloudflare dashboard under Turnstile, for your domain. To try it locally, use Cloudflare's test
keys: site `1x00000000000000000000AA`, secret `1x0000000000000000000000000000000AA` (always
passes). If Cloudflare cannot be reached, new phones are asked to call a waiter.

On Windows, install with `npm ci --ignore-scripts`: the packages ship ready-made binaries.

## API

| Method and path | Who |
| --- | --- |
| `GET /healthz` | Monitor |
| `GET /t/:token` | Guest: the page |
| `GET /api/t/:token` | Guest: table state |
| `POST /api/t/:token/tickets` `{"type":"call"}` (or `bill`, `menu`) | Guest |
| `GET`, `POST /api/t/:token/messages` `{"body":"..."}` | Guest |
| `POST /api/t/:token/verify` `{"token":"..."}` (only with Turnstile) | Guest |
| `POST /api/staff/login` `{"email":"...","password":"..."}`, `/logout` | Staff |
| `GET /staff` | Staff: the dashboard |
| `GET /admin`, `/admin/print` | Admin: setup and printable QR codes |
| `/api/admin/...` tables, staff, menu, QR codes | Admin |
| `GET /menu/:file` | Public: uploaded menu PDF |
| `GET /api/staff/me`, `/chats` | Staff |
| `GET /api/staff/push/key`, `POST /api/staff/push/subscribe`, `/unsubscribe` | Staff |
| `GET /api/staff/tickets` | Staff |
| `GET /api/staff/guard`, `POST /api/staff/tables/:id/unmute` | Staff |
| `POST /api/staff/blocked`, `DELETE /api/staff/blocked/:device` | Staff |
| `POST /api/staff/tickets/:id/seen`, `/done` | Staff |
| `POST /api/staff/tables/:id/messages` | Staff |
| `GET /ws?token=...` (guest) or with the session cookie (staff); `&after=<event id>` to catch up | Both |
