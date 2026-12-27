# TS252 — THE CONTROL ROOM: setup

Requires Node 22.5+ (uses built-in `node:sqlite`; no database server, no new npm packages).

## First administrator (no default credentials exist)
```bash
npm run admin:create -- you@yourdomain.com "Your Name" super_admin
```
You are prompted for a password (hidden, min 12 chars). Roles: super_admin, owner, marketing_manager, content_editor, concierge, finance_manager, readonly_analyst.

## Run
```bash
npm start          # website + API + admin on http://127.0.0.1:5173
```
Public site `/` · registration `/register` · admin `/admin/login` (any `/admin/*` shows the sign-in when signed out).
Database: `data/ts252.db`, created and migrated on first request (`server/migrations/*.sql`). Back it up by copying the file while the server is stopped (or `sqlite3 .backup`).

## Tests / build
```bash
npm test && npm run build
```

## Deployment — read this
The static build (`dist/`) on Netlify has **no backend**: `/api/*` will 404 there, so registration and the dashboard will not work. Deploy the API on a Node host (`npm run preview` serves dist + API; put it behind HTTPS so cookies are `Secure` — set `secureCookies` in the plugin/server) or port `server/` to your chosen platform. Not deployed anywhere by this work.

## Built vs not built
Built: auth, RBAC, audit log, registrations (+consent, CSV), anonymous analytics, website control, reservations/availability/check-in, VIP memberships, corporate accounts, Coin Vault + immutable ledger, campaigns & QR (tracked short links at /q/CODE, own QR generator, first-touch attribution), waitlist + invitations (one-time hashed links, expiry, limits, request page at /request-invitation, acceptance page at /invite), communications (templates, campaigns, approval, scheduling, delivery log, consent, suppressions, unsubscribe, internal notifications), guest directory, staff management (temporary passwords shown once, forced change at first sign-in), reports (+ reservations CSV), launch planner (live readiness checks + tasks), settings, integrations status, seating plan (server-checked table clashes), credits & redemptions (ledger view + CSV), member accounts (email + password at /signup and /login, account page at /account; staff verify each account under Guest management → Member accounts before bookings, membership and coin balances appear).
Communications runs in **test mode**: no email/SMS/WhatsApp provider is connected, so sends are recorded, never delivered. Scheduled sends use an in-process timer (fine for preview; use a real job runner in production).
Deploying to a Node host: see docs/DEPLOY.md.

Setup-required pages (they only explain what is missing and do nothing): Payments, Refunds, Website CMS, Media library, Kerala journey control, Experience batches.

Not built: MFA, member password reset and email verification (need an email provider; staff passwords can be reset by a Super Admin), real payments, real integrations, demo-seed mode, realtime, SMS/WhatsApp, transactional triggers (confirmations/reminders are templates only).

## QR codes
QR codes encode `<public address>/q/CODE`. Set the real public address in Campaigns & QR before printing. `/q/*` is served by the TS252 server, so a static-only host (for example Netlify without a backend) will 404 on it. The code itself never changes once created; only its destination and on/off state can.
