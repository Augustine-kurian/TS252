import { useEffect, useState } from 'react';
import { api } from '../api.js';

const LABEL = { test_mode: 'Test mode', setup_required: 'Setup required', built_in: 'Built in', connected: 'Connected' };

export default function Integrations() {
  const [rows, setRows] = useState(null), [err, setErr] = useState('');
  useEffect(() => { api('/api/admin/integrations').then((r) => setRows(r.rows)).catch((e) => setErr(e.message)); }, []);
  return (
    <div className="ta-page"><div><h1>Integrations</h1><p className="ta-sub">Every outside service and whether it is really connected. Nothing here is switched on yet, so nothing is sent, charged or synced.</p></div>
      {err && <div className="ta-card ta-err">{err}</div>}
      {!rows && !err && <div className="ta-skel" />}
      {rows && <div className="ta-grid g3">{rows.map((i) => (
        <div className="ta-card" key={i.id}><h3>{i.name}</h3>
          <p style={{ marginBottom: 8 }}><span className="ta-pill">{LABEL[i.status] || i.status}</span></p>
          <p style={{ color: 'var(--tx2)' }}>{i.purpose}</p><p style={{ marginTop: 8 }}>{i.note}</p>
          {i.env.length > 0 && <p style={{ marginTop: 8, color: 'var(--mute)', fontSize: 12 }}>Will need: {i.env.join(', ')}</p>}</div>))}</div>}
    </div>
  );
}

// Pages for modules that cannot work without an outside account or approved content. They show what is missing and do nothing else.
const SHELLS = {
  cms: { title: 'Website CMS', why: 'Editing public pages needs approved copy and a content workflow. All current website text is draft and unapproved.', needs: ['Approved copy from the client', 'Decision on who may edit and publish', 'A review step before publishing'], today: 'Site copy is changed in the code. Website control switches modes and features only.' },
  media: { title: 'Media library', why: 'A media library needs original, licensed footage and photography. Today the site uses AI reference clips for private review only.', needs: ['Original or licensed images and video', 'Storage for large files', 'Rights and credit records'], today: 'Reference clips are shown on the private review site only.' },
  journey: { title: 'Kerala journey control', why: 'Controlling the six-chapter journey (order, copy, clips) needs the final footage and approved wording.', needs: ['Original chapter footage', 'Approved chapter copy', 'A preview-and-publish step'], today: 'The journey is fixed in the code.' },
  batches: { title: 'Experience batches', why: 'Batches (groups of guests moving through one session) need the venue run-of-show decided first.', needs: ['The experience run-of-show and timings', 'Capacity per batch', 'Rules for how reservations map to batches'], today: 'Reservations are managed by date and time under Reservations. Coin batches are under Coin vault.' },
};
export function SetupShell({ id }) {
  const s = SHELLS[id];
  return (
    <div className="ta-page"><div><h1>{s.title}</h1><p className="ta-sub"><span className="ta-pill">Setup required</span></p></div>
      <div className="ta-card" style={{ maxWidth: 680, display: 'grid', gap: 12 }}>
        <p>{s.why}</p>
        <div><h3>What is needed</h3><ul style={{ margin: 0, paddingLeft: 18, color: 'var(--tx2)' }}>{s.needs.map((n) => <li key={n}>{n}</li>)}</ul></div>
        <div><h3>Today</h3><p style={{ color: 'var(--tx2)' }}>{s.today}</p></div>
      </div>
    </div>
  );
}
