# Tableside Build Plan

Dec 23, 2026 · @subhan

## Plan at a glance

Build in eight phases, in this order, and do not start a phase until the previous one passes its check. Each phase ends with something you can run and show. The stack follows the [architecture doc](https://claude.ai/artifact/RijXPGpHcHyGFPqYfN1PF7): one Node.js server, SQLite, plain HTML pages, Web Push, no paid services.

| Phase | Goal | Rough effort | Done when |
| --- | --- | --- | --- |
| 0. Setup | Repo, tools, domain, server | 0.5 to 1 day | A hello-world page loads over HTTPS on your domain. |
| 1. Backend core | Database, auth, tickets, chat, WebSocket hub | 3 days | You can create a ticket with curl and see it arrive on a WebSocket client. |
| 2. Guest page | Four buttons and chat sheet | 2 days | A phone opens a table link and all four buttons work. |
| 3. Staff dashboard | Live board, sound, chat, mark done | 3 days | A guest tap makes the dashboard flash and beep with no refresh. |
| 4. Push notifications | Alerts on staff phones | 2 days | A guest tap buzzes an Android phone and an iPhone with the app installed. |
| 5. Admin area | Tables, QR codes, reset, menu | 2 days | You can set up a new restaurant and print its QR codes without touching the database. |
| 6. Hardening | Abuse controls, speed, backups | 2 days | Page loads in under 2 seconds on throttled 4G; a spam test gets muted. |
| 7. Pilot | One or two real restaurants | 2 weeks live | Staff respond to alerts, and the owner wants to keep using it. |

Effort is a rough estimate for one experienced developer working focused days, and it will vary. Phases 0 to 6 add up to about 15 working days before the pilot.

## Phase 0: Setup

Goal: a working project and a live server before any feature work.

- [ ] Create a Git repository and a README with the run steps.
- [ ] Install Node 22 and start a project with Fastify, `ws`, `better-sqlite3`, `web-push` and `qrcode`.
- [ ] Pick a project name and buy one domain (the only required spend, about one year of a domain fee).
- [ ] Rent the smallest VPS you are comfortable with and install Caddy for automatic HTTPS.
- [ ] Point the domain at the server and deploy a hello-world page.
- [ ] Put the domain behind the free Cloudflare plan.
- [ ] Add an `.env` file for secrets, and keep it out of Git.

Done when: the hello-world page loads over HTTPS on your domain.

## Phase 1: Backend core

Goal: the full server logic, testable without any front end.

- [ ] Write the SQLite schema and migrations: `restaurants`, `tables`, `tickets`, `messages`, `staff`, `push_subscriptions`. Put `restaurant_id` on every table.
- [ ] Add a data-access layer so every query takes `restaurant_id`; no raw queries elsewhere.
- [ ] Guest endpoints, identified by the table token: create ticket (call, bill, menu), send chat message, read chat history, read table state.
- [ ] Ticket rule: one open ticket per type per table; a repeat tap returns the existing ticket.
- [ ] Staff auth: sign in with email and password (argon2), signed HttpOnly session cookie, roles `staff` and `admin`.
- [ ] Staff endpoints: list open tickets, mark seen, mark done, send chat reply.
- [ ] WebSocket hub with a room per restaurant (staff) and per table (guest), 25 second heartbeat, and catch-up by last event ID.
- [ ] Rate limits on every guest endpoint, per IP and per table.
- [ ] A seed script that creates one demo restaurant, staff user and five tables.
- [ ] Automated tests for the ticket rule, tenant isolation and the WebSocket flow.

Done when: a curl call creates a ticket and a test WebSocket client receives it, and a second restaurant cannot read the first one’s data.

## Phase 2: Guest page

Goal: the page diners see, as small and fast as possible.

- [ ] Serve `/t/<token>` as one HTML file with inline CSS and JS. No framework, no web fonts, no images on first paint.
- [ ] Show the restaurant name and table label, then four large buttons: Call Waiter, Request Bill, View Menu, Chat with Waiter.
- [ ] Each button sends a plain HTTPS request, then shows a clear state such as “Waiter notified”. A repeat tap shows “Already on the way”.
- [ ] View Menu opens the restaurant’s menu PDF or URL in a new tab and also sends the low-priority menu ticket.
- [ ] Chat opens as a bottom sheet. History loads only when it opens. Add quick-reply chips for napkins, water and extra plates.
- [ ] Connect the WebSocket after first paint, with reconnect and backoff. Fall back to polling every few seconds if it is blocked.
- [ ] Handle a reset table: the page returns to a clean state when the session ID changes.
- [ ] Make buttons at least 48 px tall, and test on iOS Safari and Android Chrome.
- [ ] Measure the page size and keep it under 30 KB compressed.

Done when: a phone opens a table link and all four buttons work, and a throttled 4G Lighthouse run loads the page in under 2 seconds.

## Phase 3: Staff dashboard

Goal: the screen at the service station that staff watch all shift.

- [ ] Staff sign-in page, then the dashboard at `/staff`.
- [ ] A board of open tickets, newest first, each showing table label, type, and time waiting.
- [ ] Colour and age: tickets turn more urgent as they wait, and an unanswered ticket stands out.
- [ ] Buttons on each ticket: Seen, Done.
- [ ] Chat panel per table with unread counts, and a reply box.
- [ ] Visual alert: a flash on new tickets and a number in the browser tab title.
- [ ] Audible alert: a short sound on a new ticket. Browsers block sound until a tap, so add a one-time “Enable sound” button.
- [ ] Live updates over WebSocket, with reconnect and catch-up so nothing is missed after a drop.
- [ ] A connection status light so staff can tell when the dashboard is offline.
- [ ] Make it installable as a web app and keep the screen awake on the tablet.

Done when: a guest tap makes the dashboard flash and beep with no refresh, and a chat message appears in the right table’s panel.

## Phase 4: Push notifications

Goal: whoever is closest gets a buzz on their own phone.

- [ ] Generate VAPID keys once and store them in `.env`.
- [ ] Write a service worker that shows the notification and opens the dashboard when tapped.
- [ ] Add an “Enable notifications” button in the staff app that saves the phone’s subscription to `push_subscriptions`.
- [ ] On every new ticket and guest message, send a push to the restaurant’s subscribed staff.
- [ ] Remove subscriptions that the push service reports as expired.
- [ ] Write a short iPhone guide: open the staff page in Safari, tap Share, Add to Home Screen, open from the home screen, then enable notifications. This needs iOS 16.4 or later.
- [ ] Show a staff phone’s notification state in the app so people can see if they are subscribed.
- [ ] Test on one Android phone and one iPhone, with the screen locked.

Done when: a guest tap buzzes both phones. Keep the loud dashboard as the primary alert, because push is not guaranteed to arrive.

## Phase 5: Admin area

Goal: a restaurant can be set up and run without anyone editing the database.

- [ ] Admin-only pages at `/admin`, behind the admin role.
- [ ] Tables: add, rename and remove tables, or add a range such as 1 to 20 in one step.
- [ ] QR codes: generate each table’s QR as SVG, and a printable page with the restaurant name and table label under each code.
- [ ] Reset table: close open tickets, rotate the session ID and clear the guest chat.
- [ ] Tickets: view all open tickets and mark any as completed.
- [ ] Menu: set a URL, or upload a PDF (PDF only, 15 MB limit, stored under a generated filename).
- [ ] Staff: create, disable and reset passwords for staff accounts.
- [ ] Rotate a table token if a QR code is leaked or damaged.
- [ ] A script to create a new restaurant, its admin account and its first tables, for onboarding customers.

Done when: you can create a new restaurant, print its QR codes and have a staff member sign in, without touching the database by hand.

## Phase 6: Hardening

Goal: make it safe to put in front of real guests.

- [ ] Auto-mute: stop accepting requests from a table that exceeds its limit, show “Table 7 muted” on the dashboard, and let staff unmute.
- [ ] Cloudflare Turnstile (free) on the first request from a new device.
- [ ] Block a device or IP from the dashboard, and log every guest request with table, IP and time.
- [ ] Optional table code printed under the QR, changing on every reset, to unlock chat.
- [ ] Strict security headers, a content security policy, and HTTPS only.
- [ ] Run Lighthouse on a throttled 4G profile and fix anything that pushes the guest page over 2 seconds.
- [ ] Compress responses with Brotli or gzip and cache the static shell.
- [ ] Nightly backup of the SQLite file to a second location, and one full restore test.
- [ ] A `/healthz` endpoint and a free uptime monitor that emails you when it fails.
- [ ] Test the full flow on iOS Safari and Android Chrome, on mobile data and on slow Wi-Fi.

Done when: the guest page loads in under 2 seconds on throttled 4G, a spam test gets the table muted, and a backup restores cleanly.

## Phase 7: Pilot

Goal: find out whether staff and guests actually use it, before building anything more.

- [ ] Pick one or two friendly restaurants and agree on a two-week trial, free or at a token price.
- [ ] Print the QR cards, set up the staff accounts and the service-station tablet, and train staff in about 10 minutes.
- [ ] Be on call for the first few services in case something breaks.
- [ ] Record the numbers below each week.
- [ ] Talk to the owner and two or three staff at the end of week one and week two.
- [ ] Decide using the gate below, and write down what to change.

What to measure:

| Measure | Why it matters |
| --- | --- |
| Tickets per day, by type | Shows whether guests use the buttons at all. |
| Time from tap to “seen” | Shows whether staff notice the alerts. |
| Time from tap to “done” | Shows whether service actually gets faster. |
| Tickets never marked seen | Shows missed alerts and staff habits. |
| Chat messages per day | Shows whether chat is useful or just noise. |
| Spam or muted tables | Shows whether abuse controls are enough. |
| Owner feedback and willingness to pay | The final test of whether this is a product. |

Gate: scale up only if staff respond to most tickets and the owner wants to keep it. If not, fix the biggest problem and run the pilot again before building anything else. Candidates for later: the Next.js dashboard, Postgres, the AI service and billing.

## Reference: folders and endpoints

A suggested layout. Rename freely.

```text
tableside/
  src/
    server.js          start Fastify and the WebSocket server
    db.js              SQLite connection and migrations
    data/              data-access functions, always take restaurant_id
    routes/
      guest.js         guest endpoints, token auth
      staff.js         staff endpoints, session auth
      admin.js         admin endpoints
    realtime.js        rooms, broadcast, catch-up by event ID
    push.js            web-push sending
    auth.js            argon2, sessions, roles
    limits.js          rate limits, auto-mute
  public/
    guest/             one HTML file, inline CSS and JS
    staff/             dashboard, service worker, manifest
    admin/             admin pages
  migrations/          numbered SQL files
  scripts/             seed, create-restaurant, backup
  test/
  .env.example
  README.md
```

Suggested endpoints:

| Method and path | Who | Purpose |
| --- | --- | --- |
| `GET /t/:token` | Guest | The guest page for that table. |
| `POST /api/t/:token/tickets` | Guest | Create a ticket of type call, bill or menu. |
| `GET /api/t/:token/messages` | Guest | Chat history for the current session. |
| `POST /api/t/:token/messages` | Guest | Send a chat message. |
| `POST /api/staff/login` | Staff | Sign in and set the session cookie. |
| `GET /api/staff/tickets` | Staff | Open tickets for the restaurant. |
| `POST /api/staff/tickets/:id/seen` and `/done` | Staff | Update a ticket’s status. |
| `POST /api/staff/tables/:id/messages` | Staff | Reply in a table’s chat. |
| `POST /api/staff/push/subscribe` | Staff | Save a phone’s push subscription. |
| `POST /api/admin/tables/:id/reset` | Admin | Close tickets, rotate the session ID. |
| `PUT /api/admin/menu` | Admin | Set the menu URL or upload a PDF. |
| `GET /ws` | Guest and staff | WebSocket for live updates. |
| `GET /healthz` | Monitor | Health check. |
