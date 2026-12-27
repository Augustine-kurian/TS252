// Production server: one Node process serves the built website (dist/) and the TS252 API from the same origin.
// No npm dependencies at runtime (node:http + node:sqlite only).
//   PORT                 listen port (default 3000)
//   TS252_DB             SQLite file; must be on a PERSISTENT disk (default data/ts252.db)
//   TS252_TRUST_PROXY=1  behind a reverse proxy/load balancer: use the last X-Forwarded-For hop as the client address
//   TS252_INSECURE_COOKIES=1  only for testing over plain http (never in production)
process.env.NODE_ENV = 'production';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { openDb } from './db.js';
import { createApi } from './api.js';

const root = path.resolve(process.env.TS252_DIST || 'dist');
const port = Number(process.env.PORT || 3000);
const secure = process.env.TS252_INSECURE_COOKIES !== '1';
const trustProxy = process.env.TS252_TRUST_PROXY === '1';
if (!fs.existsSync(path.join(root, 'index.html'))) { console.error(`No build found at ${root}. Run "npm run build" first.`); process.exit(1); }

const db = openDb();
const api = createApi(db, { secureCookies: secure, scheduler: true });

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.woff': 'font/woff', '.mp4': 'video/mp4', '.txt': 'text/plain; charset=utf-8', '.map': 'application/json' };

function clientAddress(req) {
  if (trustProxy) {
    const hops = String(req.headers['x-forwarded-for'] || '').split(',').map((s) => s.trim()).filter(Boolean);
    if (hops.length) return hops[hops.length - 1];
  }
  return req.socket.remoteAddress || '';
}

function sendFile(req, res, file, cache) {
  const ext = path.extname(file).toLowerCase();
  const { size } = fs.statSync(file);
  res.setHeader('Content-Type', TYPES[ext] || 'application/octet-stream');
  res.setHeader('Cache-Control', cache);
  const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
  let start = 0, end = size - 1;
  if (range && (range[1] || range[2])) {
    start = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]));
    end = range[1] && range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
    if (start > end || start >= size) { res.statusCode = 416; res.setHeader('Content-Range', `bytes */${size}`); return res.end(); }
    res.statusCode = 206; res.setHeader('Content-Range', `bytes ${start}-${end}/${size}`);
  }
  res.setHeader('Accept-Ranges', 'bytes');
  res.setHeader('Content-Length', end - start + 1);
  if (req.method === 'HEAD') return res.end();
  fs.createReadStream(file, { start, end }).pipe(res);
}

const server = http.createServer(async (req, res) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(self), geolocation=()');
  if (secure) res.setHeader('Strict-Transport-Security', 'max-age=15552000');
  try {
    // The API code reads the client address from req.socket; behind a proxy that must be the real visitor, not the proxy.
    // Object.defineProperty(req, 'socket', { value: { remoteAddress: clientAddress(req) }, configurable: true });
   Object.defineProperty(req.socket, 'remoteAddress', { value: clientAddress(req), configurable: true });
    const pathname = new URL(req.url, 'http://x').pathname;
    if (pathname === '/healthz') { db.prepare('SELECT 1').get(); res.setHeader('Cache-Control', 'no-store'); res.setHeader('Content-Type', 'text/plain'); return res.end('ok'); }
    if (await api(req, res)) return;
    if (req.method !== 'GET' && req.method !== 'HEAD') { res.statusCode = 405; return res.end(); }
    let rel;
    try { rel = decodeURIComponent(pathname); } catch { res.statusCode = 400; return res.end(); }
    const file = path.normalize(path.join(root, rel));
    if (file !== root && !file.startsWith(root + path.sep)) { res.statusCode = 403; return res.end(); }
    if (fs.existsSync(file) && fs.statSync(file).isFile()) {
      return sendFile(req, res, file, rel.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'public, max-age=300');
    }
    if (path.extname(rel)) { res.statusCode = 404; return res.end('Not found'); }   // missing asset: a real 404, not the app shell
    return sendFile(req, res, path.join(root, 'index.html'), 'no-cache');            // client-side routes (/home, /admin/..., /account)
  } catch (e) {
    console.error('[server]', e.message);
    if (!res.headersSent) { res.statusCode = 500; res.end('Something went wrong.'); } else res.end();
  }
});

server.listen(port, '0.0.0.0', () => console.log(`TS252 listening on :${port} (db: ${process.env.TS252_DB || 'data/ts252.db'}, cookies secure: ${secure}, proxy trusted: ${trustProxy})`));
const stop = () => { server.close(() => { try { db.close(); } catch { /* */ } process.exit(0); }); setTimeout(() => process.exit(0), 5000).unref(); };
process.on('SIGTERM', stop); process.on('SIGINT', stop);
