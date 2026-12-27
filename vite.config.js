import fs from 'node:fs';
import path from 'node:path';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Dev-only: serves ./reference-media at /reference/* (.mp4 with Range support, plus .jpg posters).
// It is a dev-server middleware, so nothing here is ever copied into `dist`.
function devReferenceMedia() {
  const dir = path.resolve('reference-media');
  return {
    name: 'ts252-dev-reference-media',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/reference', (req, res, next) => {
        const name = path.basename((req.url || '').split('?')[0]);
        const file = path.join(dir, name);
        const isJpg = name.endsWith('.jpg');
        if (!(name.endsWith('.mp4') || isJpg) || !fs.existsSync(file)) return next();
        const { size } = fs.statSync(file);
        const range = /bytes=(\d*)-(\d*)/.exec(req.headers.range || '');
        const start = range && range[1] ? Number(range[1]) : 0;
        const end = range && range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
        res.setHeader('Content-Type', isJpg ? 'image/jpeg' : 'video/mp4');
        res.setHeader('Accept-Ranges', 'bytes');
        res.setHeader('Cache-Control', 'no-store');
        if (range) {
          res.statusCode = 206;
          res.setHeader('Content-Range', `bytes ${start}-${end}/${size}`);
        }
        res.setHeader('Content-Length', end - start + 1);
        fs.createReadStream(file, { start, end }).pipe(res);
      });
    },
  };
}

// Review builds only (`vite build --mode review`): copy the reference clips + posters into the
// output so a PRIVATE review deploy can play them. Normal builds never run this.
function reviewReferenceMedia() {
  let cfg;
  return {
    name: 'ts252-review-reference-media',
    apply: 'build',
    configResolved(c) { cfg = c; },
    closeBundle() {
      if (cfg.mode !== 'review') return;
      const src = path.resolve('reference-media');
      const dest = path.resolve(cfg.build.outDir, 'reference');
      fs.mkdirSync(dest, { recursive: true });
      for (const f of fs.readdirSync(src)) {
        if (f.endsWith('.mp4') || /-poster-.*\.jpg$/.test(f)) fs.copyFileSync(path.join(src, f), path.join(dest, f));
      }
    },
  };
}

// Dev + preview: serve the TS252 backend (/api/*) from the same origin as the website.
function ts252Api() {
  let handler;
  const attach = (server) => {
    server.middlewares.use(async (req, res, next) => {
      if (!['/api/', '/q/', '/media-files/'].some((p) => req.url.startsWith(p))) return next();
      handler ??= await (async () => {
        const [{ openDb }, { createApi }] = await Promise.all([import('./server/db.js'), import('./server/api.js')]);
        return createApi(openDb(), { scheduler: true });
      })();
      if (!(await handler(req, res))) next();
    });
  };
  return { name: 'ts252-api', configureServer: attach, configurePreviewServer: attach };
}

export default defineConfig({
  plugins: [react(), ts252Api(), devReferenceMedia(), reviewReferenceMedia()],
  test: { environment: 'node' },
});
