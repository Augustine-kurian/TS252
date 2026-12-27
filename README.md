# TS252.NYC — local preview (V5 prototype)

React 19 + Vite + React Router. Routes: `/` (toddy-pour entrance), `/home` (six-chapter scroll hero).

## Run
Node 20+ required.
    npm install && npm run dev      # http://127.0.0.1:5173/
    npm test && npm run build

## Where things live
- `src/config/journeyConfig.js` — chapters, scroll ranges, safe zones, sequences (`status`: placeholder | reference | original)
- `src/config/content/journey.js` — all hero copy, every line `source: 'draft'`
- `src/config/siteConfig.js` — photoTreatment, pourSource, ageGate (off), pour timing
- `/home?static=1` forces the reduced-motion / low-power version

## Dropping in real footage (later)
Frames go in `public/sequences/<shot>-<landscape|portrait>/0001.webp …`, then set that sequence's
`status` to `'original'` in `journeyConfig.js`. `scripts/make-sequence.mjs` (ffmpeg + sharp) is NOT written yet.

The loading video in `public/media/` is shown to every visitor. Clips in `reference-media/` are private
references and are not part of the production build. Keep this repository private.

Dashboards, demo logins and the loading video: see [docs/PORTALS.md](docs/PORTALS.md).
