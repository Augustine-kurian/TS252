import { useCallback, useEffect, useState } from 'react';
import { api, fmtDate } from '../api.js';

const toBase64 = (file) => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(',')[1]); r.onerror = no; r.readAsDataURL(file); });
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const report = (b64) => `data:${XLSX};base64,${b64}`;

export default function ImportExport() {
  const [file, setFile] = useState(null), [preview, setPreview] = useState(null), [result, setResult] = useState(null), [history, setHistory] = useState([]), [err, setErr] = useState(''), [busy, setBusy] = useState(false);
  const loadHistory = useCallback(() => api('/api/admin/import/history').then((r) => setHistory(r.rows)).catch((e) => setErr(e.message)), []);
  useEffect(() => { loadHistory(); }, [loadHistory]);
  const run = async (fn) => { setBusy(true); setErr(''); try { await fn(); } catch (e) { setErr(e.message); } finally { setBusy(false); } };
  const pick = (f) => { setPreview(null); setResult(null); setErr(''); setFile(null); if (!f) return; run(async () => {
    if (f.size > 2 * 1024 * 1024) throw new Error('The file must be under 2 MB.');
    const data = { file: await toBase64(f), filename: f.name }; setFile(data);
    setPreview(await api('/api/admin/import/preview', { method: 'POST', body: data }));
  }); };
  const commit = () => run(async () => { setResult(await api('/api/admin/import/commit', { method: 'POST', body: file })); setPreview(null); loadHistory(); });
  const errors = (result || preview)?.errors || [];
  const reportData = (result || preview)?.error_report;
  return (
    <div className="ta-page">
      <div><h1>Excel import & export</h1><p className="ta-sub">Customers and membership cards. Nothing is saved until you confirm the preview.</p></div>
      <div className="ta-card" style={{ display: 'grid', gap: 12 }}>
        <div className="ta-actions"><a className="ta-btn ghost" href="/api/admin/import/template.xlsx">Download template</a><a className="ta-btn ghost" href="/api/admin/import/export.xlsx">Export customers and members</a></div>
        <label className="ta-field">Choose a .xlsx file to preview<input className="ta-input" type="file" accept=".xlsx" onChange={(e) => pick(e.target.files[0])} /></label>
        {busy && <p role="status">Working…</p>}
        {err && <p role="alert" style={{ color: 'var(--err)' }}>{err}</p>}
      </div>
      {preview && <>
        <div className="ta-stats">{[['Rows', preview.total], ['Ready', preview.valid], ['With problems', preview.invalid]].map(([t, v]) => <div key={t} className="ta-card"><h3>{t}</h3><div className="v">{v}</div></div>)}</div>
        <div className="ta-tablewrap"><table><thead><tr><th>Row</th><th>Name</th><th>Email</th><th>Category</th><th>Company</th><th>Card</th><th>Action</th></tr></thead>
          <tbody>{preview.preview.map((r) => <tr key={r.row}><td>{r.row}</td><td>{r.name}</td><td>{r.email}</td><td>{r.category}</td><td>{r.company || '—'}</td><td>{r.code || '—'}</td><td><span className={`ta-pill ${r.ok ? 'ta-st-active' : 'ta-st-blocked'}`}>{r.action}</span></td></tr>)}</tbody></table></div>
        <button className="ta-btn" style={{ justifySelf: 'start' }} disabled={busy || !preview.valid} onClick={commit}>Import {preview.valid} valid row{preview.valid === 1 ? '' : 's'}</button>
      </>}
      {result && <div className="ta-note" role="status">Import complete: {result.imported} saved, {result.unchanged} unchanged, {result.failed} skipped, of {result.total} rows.</div>}
      {errors.length > 0 && <div className="ta-card" style={{ display: 'grid', gap: 8 }}><h3>Rows with problems</h3>{errors.slice(0, 100).map((e) => <div key={e.row} className="ta-row"><span>Row {e.row} · {e.name || e.email || 'blank'}</span><span style={{ color: 'var(--err)' }}>{e.errors.join(' ')}</span></div>)}{reportData && <a className="ta-btn ghost" style={{ justifySelf: 'start' }} download="tod-import-errors.xlsx" href={report(reportData)}>Download error report</a>}</div>}
      <div className="ta-card"><h3>Import history</h3>{history.length === 0 ? <p className="ta-sub">No imports yet.</p> : history.map((h) => <div key={h.at} className="ta-row"><span>{fmtDate(h.at)} · {h.filename} · {h.by_name}</span><span>{h.imported} of {h.total} saved, {h.failed} skipped</span></div>)}</div>
    </div>
  );
}
