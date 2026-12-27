# Dashboards, demo data and the loading video

## Run it
No build step is needed for local use. Run one of these at a time (both use port 5173).

    ./start-preview.sh   # your real local data (data/ts252.db)
    ./start-demo.sh      # fictional demo data (data/ts252-demo.db)

With a system Node 22+: `npm install`, `npm run dev`, `npm run demo`, `npm test`, `npm run build`, `npm run start:prod`.
Database migrations in `server/migrations/` run automatically on start.

## Demo accounts
    node scripts/demo.mjs seed      # recreate data and new random passwords
    node scripts/demo.mjs disable   # switch all demo accounts off
    node scripts/demo.mjs remove    # delete demo database, uploads and credentials file

Passwords are written to `TS252-DEMO-LOGINS.txt` (owner-readable, git-ignored). Demo accounts are refused
unless the server runs in demo mode, and always when `NODE_ENV=production`. `/demo` exists only in development.
Sign-in is limited to 20 attempts in 10 minutes; restarting the local server clears the count.

## Addresses (http://127.0.0.1:5173)
`/` public entrance, `/home` experience, `/login`, `/signup`, `/members`, `/book`, `/demo`.
Dashboards: `/admin`, `/management`, `/vip`, `/corporate`, `/corporate-member`, `/member`, `/sales`,
`/waiter`, `/concierge`, `/host`, `/marketing`, `/finance`, `/kitchen` (each `/dashboard`).

## Loading video
One video element plays the clip as the loading video, then keeps playing behind the voice and sign-in screens
(short dissolve at each restart, pause button, pauses in a hidden tab, still poster under reduced motion).
Background playback, looping, video position and overlay darkness are settings on the same admin page,
with "Restore default settings".
Original: `media-originals/loading-original.mp4`. Web copies and poster: `public/media/`.
Manage under Admin > Loading video (also in the Marketing dashboard): upload, preview, publish, restore.
The voice screen appears only when the `voice_challenge` switch is on in Website control.

## Not connected (setup required)
- Payments: sandbox or manually recorded only. No money moves.
- Email/SMS: none. Activation and reset links are shown to staff to pass on.
- Resy, Instagram, journey hardware: not connected.

## To be decided or supplied
- Confirm the Malayalam spelling of the phrase; supply a recording of it (the video has no sound).
- Reservation fee ($20 is proposed; off in real data), tax and service charge, commission rates,
  cancellation rules, privileges, when the venue location is revealed.
- Approved copy, legal, age gate and analytics consent review.

## Not checked
No linter or type checker is configured (the project is plain JavaScript). Camera QR scanning and spoken
phrase recognition need a real device with permission and were not exercised.
