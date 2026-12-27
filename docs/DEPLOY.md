# Deploying TS252 on one Node host

The website and the API run as **one Node process** (`server/prod.js`) on the same domain. That keeps cookies, QR short links (`/q/…`) and sign-in simple. Nothing here has been deployed by this project: you create the hosting account and press the buttons.

## What the host must provide
- **Node 24 or newer** (the database uses the built-in `node:sqlite`).
- **A persistent disk** for the SQLite file. Without one, every restart or redeploy erases all registrations, reservations, coins and admin accounts.
- **HTTPS** (every mainstream host adds it). Cookies are `Secure`, so sign-in fails over plain http.
- **Exactly one running instance.** SQLite is a single-writer file: do not scale this to several instances.

## Environment variables
| Name | Value |
|---|---|
| `TS252_DB` | Path on the persistent disk, e.g. `/var/data/ts252.db` |
| `TS252_MEDIA` | Folder on the persistent disk for uploaded videos and posters, e.g. `/var/data/media` |
| `TS252_TRUST_PROXY` | `1` when the host puts a proxy in front (almost always). Without it every visitor looks like the proxy and shares one rate limit. |
| `PORT` | Usually set by the host. Default 3000. |
| `TS252_INSECURE_COOKIES` | Leave unset. Testing over plain http only. |

## Option A: Render (blueprint included)
1. Push the repository to GitHub (private).
2. In Render choose **New → Blueprint**, pick the repository. `render.yaml` creates the web service and a 1 GB disk.
3. Wait for the first deploy; open the `.onrender.com` address and check `/healthz` says `ok`.
4. Create the first admin from the service's **Shell** tab: `node scripts/create-admin.mjs you@yourdomain.com "Your Name"` (it asks for a password and prints nothing secret).
5. Sign in at `/admin`.
6. Add your custom domain under **Settings → Custom Domains** and follow the DNS steps.

## Option B: any Docker host (Fly.io, Railway, a VPS)
`Dockerfile` builds the site and starts the server. Mount a volume at `/data`, publish port 3000, run **one** instance.
```bash
docker build -t ts252 .
docker run -p 3000:3000 -v ts252-data:/data ts252
```
Create the first admin with `docker exec -it <container> node scripts/create-admin.mjs you@yourdomain.com "Your Name"`.

## Before real guests use it
- A new database starts with the voice screen **off**: switch on `voice_challenge` in Website control.
- Demo accounts and the `/demo` page do not work in production.
- Use your own admin email; delete any test or preview admin.
- In **Campaigns & QR** set the public base URL to your live `https://` domain **before printing any QR code**.
- **Back up the database.** Copy the SQLite file (and its `-wal` file, or use `sqlite3 .backup`) to somewhere else on a schedule. A disk is not a backup.
- The email provider is not connected: messages are recorded, never delivered. Member password reset and email verification need one.
- Legal review of consent, age gate and analytics is still pending.
- The production build does **not** include the reference clips in `reference-media/` (those pages show "original footage pending"). The **loading video** in `public/media/` **is** included and public: confirm you may publish it.

## Not verified
`server/prod.js` was tested locally (static files, SPA routes, API, health check, proxy address handling, path traversal). The Dockerfile and `render.yaml` have **not** been run on a real host: expect to adjust plan names or build settings on first deploy.
