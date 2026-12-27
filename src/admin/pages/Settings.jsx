import { useEffect, useState } from 'react';
import { api, can } from '../api.js';
import { useToast } from '../AdminApp.jsx';

export default function Settings({ user }) {
  const [v, setV] = useState(null), [err, setErr] = useState('');
  const [toast, show] = useToast();
  const edit = can(user, 'settings.edit');
  useEffect(() => { api('/api/admin/settings/general').then((r) => setV(r.values)).catch((e) => setErr(e.message)); }, []);
  async function save(e) {
    e.preventDefault(); const f = Object.fromEntries(new FormData(e.currentTarget));
    try { await api('/api/admin/settings/general', { method: 'PUT', body: f }); setV(f); show('Settings saved'); } catch (x) { show(x.message); }
  }
  const F = ({ k, text, ...rest }) => <label className="ta-field">{text}<input className="ta-input" name={k} defaultValue={v[k]} disabled={!edit} {...rest} /></label>;
  const T = ({ k, text }) => <label className="ta-field">{text}<textarea className="ta-input" name={k} rows={3} defaultValue={v[k]} disabled={!edit} /></label>;
  return (
    <div className="ta-page"><div><h1>Settings</h1><p className="ta-sub">General details and policies. These are stored for staff use and the launch checklist: they are not shown on the public site yet, and policy wording must be supplied by the client and legal.</p></div>
      {err && <div className="ta-card ta-err">{err}</div>}
      {!v && !err && <div className="ta-skel" />}
      {v && <form className="ta-card" onSubmit={save} style={{ display: 'grid', gap: 14, maxWidth: 720 }}>
        <div className="ta-formgrid"><F k="venue_name" text="Venue name" maxLength={120} /><F k="launch_date" text="Launch date" type="date" /><F k="contact_email" text="Contact email" type="email" /><F k="contact_phone" text="Contact phone" /></div>
        <F k="address" text="Address" maxLength={240} />
        <T k="cancellation_policy" text="Cancellation policy" /><T k="age_policy" text="Age policy" /><F k="dress_code" text="Dress code / arrival note" maxLength={300} />
        <p className="ta-sub">Opening days, hours, seat allocation and party sizes are under <b>Availability</b>. Website mode is under <b>Website control</b>.</p>
        {edit ? <div><button className="ta-btn">Save settings</button></div> : <p className="ta-sub">You can view these settings but not change them.</p>}
      </form>}
      {toast && <div className="ta-toast" role="status">{toast}</div>}
    </div>
  );
}
