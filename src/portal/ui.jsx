// Shared building blocks for every dashboard. Styling comes from admin.css (.ta black-and-red system).
import { useCallback, useEffect, useState } from 'react';
import { api, usd, label } from '../admin/api.js';

// One server-sent-events connection; every mounted view refetches when anything changes.
const subs = new Set();
let source = null;
function subscribe(fn) {
  subs.add(fn);
  if (!source && window.EventSource) { source = new EventSource('/api/live'); let t; source.onmessage = () => { clearTimeout(t); t = setTimeout(() => subs.forEach((f) => f()), 150); }; }
  return () => { subs.delete(fn); if (!subs.size && source) { source.close(); source = null; } };
}
export function useData(url) {
  const [data, setData] = useState(null), [err, setErr] = useState('');
  const reload = useCallback(() => api(url).then((d) => { setData(d); setErr(''); }).catch((e) => setErr(e.message)), [url]);
  useEffect(() => { setData(null); reload(); const off = subscribe(reload); const t = setInterval(reload, 30000); return () => { off(); clearInterval(t); }; }, [reload]);
  return { data, err, reload };
}

// Runs a write, shows the outcome, returns the response (or null on failure).
export function useAction(reload) {
  const [msg, setMsg] = useState(null), [busy, setBusy] = useState(false);
  const run = async (path, body = {}, { method = 'POST', ok } = {}) => {
    setBusy(true);
    try { const r = await api(path, { method, body }); setMsg({ text: r.message || (r.ok === false ? 'Not completed.' : ok || 'Saved.'), link: r.link || r.invite_link, bad: r.ok === false }); reload?.(); return r; }
    catch (e) { setMsg({ text: e.message, bad: true }); return null; }
    finally { setBusy(false); }
  };
  const note = msg && <div className={msg.bad ? 'ta-banner ta-bad' : 'ta-banner'} role="status">{msg.text}{msg.link && <> <code className="ta-link">{location.origin}{msg.link}</code></>} <button type="button" className="ta-x" aria-label="Dismiss" onClick={() => setMsg(null)}>×</button></div>;
  return { run, busy, note, setMsg };
}

export function Page({ title, sub, children, data, err, actions }) {
  return (
    <div className="ta-page">
      <div className="ta-head"><div><h1>{title}</h1>{sub && <p className="ta-sub">{sub}</p>}</div>{actions}</div>
      {err ? <div className="ta-card ta-err">{err}</div> : data === null ? <div className="ta-skel" /> : typeof children === 'function' ? children() : children}
    </div>
  );
}
export const Card = ({ title, children, actions }) => <section className="ta-card">{title && <div className="ta-head"><h3>{title}</h3>{actions}</div>}{children}</section>;
export const Stats = ({ items }) => <div className="ta-stats">{items.filter(Boolean).map(([k, v, note]) => <div key={k} className="ta-card"><h3>{k}</h3><div className="v">{v ?? '—'}</div>{note && <small className="ta-sub">{note}</small>}</div>)}</div>;
export const Pill = ({ s }) => (s ? <span className={`ta-pill ta-st-${String(s).replace(/ /g, '_')}`}>{label(s)}</span> : null);
export const money = (k) => (r) => usd(r[k]);
export const day = (k) => (r) => (r[k] ? String(r[k]).slice(0, 10) : '—');
export const pill = (k) => (r) => <Pill s={r[k]} />;

export function Table({ cols, rows, empty = 'Nothing here yet.' }) {
  if (!rows?.length) return <p className="ta-empty">{empty}</p>;
  return (
    <div className="ta-tablewrap"><table>
      <thead><tr>{cols.map(([h], j) => <th key={j}>{h}</th>)}</tr></thead>
      <tbody>{rows.map((r, i) => <tr key={r.id || r.reference || r.receipt_no || i}>{cols.map(([, k], j) => <td key={j}>{typeof k === 'function' ? k(r) : r[k] ?? '—'}</td>)}</tr>)}</tbody>
    </table></div>
  );
}

export function Bars({ rows, value = 'value', name = 'label', format = (v) => v }) {
  if (!rows?.length) return <p className="ta-empty">No data yet.</p>;
  const max = Math.max(1, ...rows.map((r) => r[value]));
  return <div>{rows.map((r) => <div key={r[name]} className="ta-barrow"><span>{r[name]}</span><div className="ta-bar"><i style={{ width: `${(r[value] / max) * 100}%` }} /></div><b>{format(r[value])}</b></div>)}</div>;
}

// fields: [name, label, type?, options?]  — type: text | email | number | date | select | textarea | money | password
export function Form({ fields, submit = 'Save', onSubmit, initial = {} }) {
  const [busy, setBusy] = useState(false);
  return (
    <form className="ta-formgrid" onSubmit={async (e) => {
      e.preventDefault(); setBusy(true);
      const el = e.currentTarget, v = Object.fromEntries(new FormData(el));
      for (const [n, , t] of fields) if (t === 'money') v[n] = Math.round(Number(v[n] || 0) * 100);
      try { if (await onSubmit(v)) el.reset(); } finally { setBusy(false); }
    }}>
      {fields.map(([n, l, t = 'text', opts, required]) => (
        <label key={n} className="ta-field">{l}
          {t === 'select' ? <select className="ta-input" name={n} defaultValue={initial[n] ?? ''} required={required}><option value="">Choose…</option>{(opts || []).map(([v, x]) => <option key={v} value={v}>{x}</option>)}</select>
            : t === 'textarea' ? <textarea className="ta-input" name={n} rows="3" defaultValue={initial[n] ?? ''} required={required} />
              : <input className="ta-input" name={n} type={t === 'money' ? 'number' : t} step={t === 'money' ? '0.01' : undefined} min={t === 'money' || t === 'number' ? '0' : undefined} defaultValue={initial[n] ?? ''} required={required} />}
        </label>
      ))}
      <div className="ta-actions" style={{ alignSelf: 'end' }}><button className="ta-btn" disabled={busy}>{submit}</button></div>
    </form>
  );
}
export const Qr = ({ svg, caption }) => <figure className="ta-qr"><div dangerouslySetInnerHTML={{ __html: svg }} /><figcaption>{caption}</figcaption></figure>;
