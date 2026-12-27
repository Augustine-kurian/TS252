// Loading-video and voice-entry settings with draft → publish → restore, plus media upload and streaming.
import fs from 'node:fs';
import path from 'node:path';
import { tx } from './db.js';
import { uuid, nowIso } from './security.js';
import { setting, putSetting } from './core.js';

export const DEFAULT_INTRO = { enabled: true, desktop: '/media/loading-1080.mp4', mobile: '/media/loading-720.mp4', poster: '/media/loading-poster.jpg', frequency: 'every', skip: true, sound: false, transition_ms: 900,
  phrase: 'Sadhanam kayyil undo?', malayalam: 'സാധനം കയ്യിൽ ഉണ്ടോ?', translation: 'Do you have the thing?', response: 'Sadhanam kayyil undu.', max_attempts: 3, reference_audio: null,
  background: true, loop: true, position_desktop: '50% 50%', position_mobile: '42% 50%', overlay_desktop: 78, overlay_mobile: 88 };
// What "Restore default settings" resets: the video and how it looks, not the voice wording.
const VIDEO_KEYS = ['enabled', 'desktop', 'mobile', 'poster', 'frequency', 'skip', 'sound', 'transition_ms', 'background', 'loop', 'position_desktop', 'position_mobile', 'overlay_desktop', 'overlay_mobile'];
export const MEDIA_DIR = () => path.resolve(process.env.TS252_MEDIA || 'data/media');
const MAX_UPLOAD = 80 * 1024 * 1024;
const KINDS = { mp4: (b) => b.subarray(4, 8).toString() === 'ftyp', jpg: (b) => b[0] === 0xff && b[1] === 0xd8, png: (b) => b.subarray(1, 4).toString() === 'PNG', m4a: (b) => b.subarray(4, 8).toString() === 'ftyp', mp3: (b) => b.subarray(0, 3).toString() === 'ID3' || (b[0] === 0xff && (b[1] & 0xe0) === 0xe0) };
const SLOTS = { desktop: ['mp4'], mobile: ['mp4'], poster: ['jpg', 'png'], reference_audio: ['mp3', 'm4a'] };
const TYPES = { mp4: 'video/mp4', jpg: 'image/jpeg', png: 'image/png', m4a: 'audio/mp4', mp3: 'audio/mpeg' };

export function mediaRoutes({ db, requireUser, audit, HttpError, trim, getPublished }) {
  const bad = (m) => new HttpError(400, m);
  const published = () => ({ ...DEFAULT_INTRO, ...setting(db, 'intro_published', {}) });
  const clean = (v) => {
    const url = (x, d) => (typeof x === 'string' && /^\/(media|media-files)\/[\w.-]+$/.test(x) ? x : d);
    const o = { ...published(), ...v };
    const pos = (x, d) => (/^(100|\d{1,2})% (100|\d{1,2})%$/.test(x) ? x : d);
    const pct = (x, d) => (x === '' || x == null || Number.isNaN(Number(x)) ? d : Math.max(0, Math.min(95, Math.round(Number(x)))));
    return { enabled: Boolean(o.enabled), desktop: url(o.desktop, DEFAULT_INTRO.desktop), mobile: url(o.mobile, DEFAULT_INTRO.mobile), poster: url(o.poster, DEFAULT_INTRO.poster), frequency: o.frequency === 'session' ? 'session' : 'every', skip: Boolean(o.skip), sound: Boolean(o.sound),
      transition_ms: Math.max(0, Math.min(3000, Number(o.transition_ms) || 0)), phrase: trim(o.phrase, 120) || DEFAULT_INTRO.phrase, malayalam: trim(o.malayalam, 120), translation: trim(o.translation, 160), response: trim(o.response, 120), max_attempts: Math.max(1, Math.min(10, Number(o.max_attempts) || 3)), reference_audio: o.reference_audio ? url(o.reference_audio, null) : null,
      background: Boolean(o.background), loop: Boolean(o.loop), position_desktop: pos(o.position_desktop, DEFAULT_INTRO.position_desktop), position_mobile: pos(o.position_mobile, DEFAULT_INTRO.position_mobile), overlay_desktop: pct(o.overlay_desktop, DEFAULT_INTRO.overlay_desktop), overlay_mobile: pct(o.overlay_mobile, DEFAULT_INTRO.overlay_mobile) };
  };
  return {
    'GET /api/public/intro': () => { const s = getPublished(); return { ...published(), voice: Boolean(s.flags.voice_challenge), alternative: Boolean(s.flags.alternative_entry) }; },
    'GET /api/admin/intro': ({ req }) => { requireUser(req, 'media.manage'); return { published: published(), draft: { ...published(), ...setting(db, 'intro_draft', {}) }, history: setting(db, 'intro_history', []).map((h) => ({ id: h.id, at: h.at, by: h.by, desktop: h.config.desktop })), voice_on: Boolean(getPublished().flags.voice_challenge) }; },
    'PUT /api/admin/intro': ({ req, body }) => { const u = requireUser(req, 'media.manage'); putSetting(db, 'intro_draft', clean(body)); audit(u, 'save_intro_draft', 'intro', null, 'ok'); return { ok: true }; },
    'POST /api/admin/intro/defaults': ({ req }) => {
      const u = requireUser(req, 'media.manage');
      putSetting(db, 'intro_draft', clean({ ...setting(db, 'intro_draft', {}), ...Object.fromEntries(VIDEO_KEYS.map((k) => [k, DEFAULT_INTRO[k]])) }));
      audit(u, 'reset_intro_draft', 'intro', null, 'ok');
      return { ok: true };
    },
    'POST /api/admin/intro/publish': ({ req, body }) => {
      const u = requireUser(req, 'media.manage');
      return tx(db, () => {
        const history = setting(db, 'intro_history', []);
        const next = body.restore ? history.find((h) => h.id === body.restore)?.config : setting(db, 'intro_draft', null);
        if (!next) throw bad('Nothing to publish.');
        putSetting(db, 'intro_history', [{ id: uuid(), at: nowIso(), by: u.name, config: published() }, ...history].slice(0, 20));
        putSetting(db, 'intro_published', clean(next)); putSetting(db, 'intro_draft', clean(next));
        audit(u, body.restore ? 'restore_intro' : 'publish_intro', 'intro', null, 'ok');
        return { ok: true };
      });
    },
    // Raw request body; handled before JSON parsing (see api.js).
    'UPLOAD /api/admin/intro/upload': async ({ req, url }) => {
      const u = requireUser(req, 'media.manage');
      const slot = url.searchParams.get('slot'); if (!SLOTS[slot]) throw bad('Unknown upload slot.');
      let size = 0; const chunks = [];
      for await (const c of req) { size += c.length; if (size > MAX_UPLOAD) throw new HttpError(413, 'File is larger than 80 MB.'); chunks.push(c); }
      const buf = Buffer.concat(chunks);
      const ext = SLOTS[slot].find((k) => KINDS[k](buf));
      if (!ext) throw bad(`Upload a ${SLOTS[slot].join(' or ').toUpperCase()} file.`);
      fs.mkdirSync(MEDIA_DIR(), { recursive: true });
      const name = `${slot}-${uuid()}.${ext}`;
      fs.writeFileSync(path.join(MEDIA_DIR(), name), buf);
      putSetting(db, 'intro_draft', clean({ ...setting(db, 'intro_draft', {}), [slot]: `/media-files/${name}` }));
      audit(u, 'upload_media', 'intro', null, 'ok', null, { slot, name, size });
      return { ok: true, url: `/media-files/${name}` };
    },
  };
}

// Uploaded files with Range support, required by Safari and iOS.
export function serveMedia(req, res, pathname) {
  const name = path.basename(pathname), file = path.join(MEDIA_DIR(), name), type = TYPES[name.split('.').pop()];
  if (!type || !fs.existsSync(file)) { res.statusCode = 404; return res.end('Not found'); }
  const { size } = fs.statSync(file), r = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
  let start = 0, end = size - 1;
  if (r && (r[1] || r[2])) {
    start = r[1] ? Number(r[1]) : Math.max(0, size - Number(r[2])); end = r[1] && r[2] ? Math.min(Number(r[2]), size - 1) : size - 1;
    if (start > end || start >= size) { res.statusCode = 416; res.setHeader('Content-Range', `bytes */${size}`); return res.end(); }
    res.statusCode = 206; res.setHeader('Content-Range', `bytes ${start}-${end}/${size}`);
  }
  res.setHeader('Content-Type', type); res.setHeader('Accept-Ranges', 'bytes'); res.setHeader('Content-Length', end - start + 1); res.setHeader('X-Content-Type-Options', 'nosniff');
  fs.createReadStream(file, { start, end }).pipe(res);
}
