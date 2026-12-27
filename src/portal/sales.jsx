import { useState } from 'react';
import { usd, label } from '../admin/api.js';
import { useData, useAction, Page, Card, Stats, Table, Form, Bars, Pill, money, day, pill } from './ui.jsx';

const View = ({ title, children }) => { const { data, err, reload } = useData('/api/sales/overview'); const a = useAction(reload); return <Page title={title} data={data} err={err}>{() => <>{a.note}{children(data, a)}</>}</Page>; };
const leadFields = [['company', 'Company', 'text', null, true], ['contact', 'Contact person'], ['designation', 'Designation'], ['email', 'Email', 'email'], ['phone', 'Phone'], ['location', 'Office location'], ['source', 'Lead source'], ['value_cents', 'Estimated value (USD)', 'money'], ['next_follow_up', 'Next follow-up', 'date'], ['notes', 'Notes', 'textarea']];

export const SalesHome = () => <View title="My dashboard">{(d) => <>
  <Stats items={[['Monthly target', usd(d.kpi.target_cents)], ['Achieved', usd(d.kpi.achieved_cents)], ['Completion', `${d.kpi.pct}%`], ['Open leads', d.kpi.leads], ['Corporate accounts', d.kpi.accounts], ['Pending proposals', d.kpi.proposals], ['Confirmed deals', d.kpi.won], ['Coins sold', d.kpi.coins_sold], ['Package revenue', usd(d.kpi.revenue_cents)], ['Outstanding', usd(d.kpi.outstanding_cents)], ['Follow-ups (7 days)', d.kpi.follow_ups], ['Commission', usd(d.kpi.commission_cents)]]} />
  <div className="ta-bar big"><i style={{ width: `${Math.min(100, d.kpi.pct)}%` }} /></div>
  <Card title="Pipeline"><Bars rows={d.stages.map((s) => ({ label: label(s), value: d.leads.filter((l) => l.stage === s).length }))} /></Card>
  {d.team.length > 0 && <Card title="Team"><Table rows={d.team} cols={[['Salesperson', 'name'], ['Target', money('target_cents')], ['Achieved', money('achieved_cents')], ['Open leads', 'leads']]} /></Card>}
</>}</View>;

export const Leads = () => <View title="My leads">{(d, a) => <>
  <Card title="New lead"><Form fields={leadFields} submit="Create lead" onSubmit={async (v) => Boolean(await a.run('/api/sales/leads', v, { ok: 'Lead created.' }))} /></Card>
  <Table rows={d.leads} cols={[['Lead', 'lead_no'], ['Company', 'company'], ['Contact', 'contact'], ['Stage', pill('stage')], ['Value', money('value_cents')], ['Follow-up', (r) => r.next_follow_up || '—'], ['Last conversation', 'last_conversation']]} />
</>}</View>;

function Lead({ lead, d, a, close }) {
  return (
    <div className="ta-drawer" role="dialog" aria-label={lead.company}>
      <div className="ta-head"><h2>{lead.company}</h2><button className="ta-btn ghost" onClick={close}>Close</button></div>
      {a.note}
      <p className="ta-sub">{lead.lead_no} · {lead.contact || 'No contact'} {lead.email} {lead.phone}</p>
      <label className="ta-field">Stage<select className="ta-input" value={lead.stage} onChange={(e) => a.run(`/api/sales/leads/${lead.id}`, { stage: e.target.value }, { method: 'PATCH' })}>{d.stages.map((s) => <option key={s} value={s}>{label(s)}</option>)}</select></label>
      <Card title="Add note, meeting or follow-up"><Form fields={[['kind', 'Type', 'select', [['note', 'Meeting note'], ['meeting', 'Meeting'], ['follow_up', 'Follow-up reminder'], ['contact', 'Contact person']], true], ['due_at', 'When', 'date'], ['body', 'Details', 'textarea', null, true]]} onSubmit={async (v) => Boolean(await a.run(`/api/sales/leads/${lead.id}/activities`, v))} /></Card>
      <Card title="Proposal"><Form fields={[['package_id', 'Package', 'select', d.packages.map((p) => [p.id, `${p.name} — ${usd(p.price_cents)}`]), true]]} submit="Create quotation" onSubmit={async (v) => Boolean(await a.run(`/api/sales/leads/${lead.id}/proposals`, v, { ok: 'Quotation created.' }))} />
        {d.proposals.filter((p) => p.lead_id === lead.id).map((p) => <div key={p.id} className="ta-row"><a className="ta-u" href={`/api/sales/proposals/${p.id}`} target="_blank" rel="noreferrer">{p.quote_no}</a><span>{usd(p.price_cents)}</span></div>)}
        {!['awaiting_payment', 'won', 'lost'].includes(lead.stage) && <button className="ta-btn" onClick={() => confirm('Create the company and a draft order for finance to invoice?') && a.run(`/api/sales/leads/${lead.id}/close`, {}, { ok: 'Order created. Finance has been asked to invoice.' })}>Accept deal and request invoice</button>}</Card>
      <Card title="History">{d.activities.filter((x) => x.lead_id === lead.id).map((x) => <div key={x.id} className="ta-row"><span>{label(x.kind)}: {x.body}</span><span className="ta-sub">{(x.due_at || x.at).slice(0, 10)}</span></div>)}</Card>
    </div>
  );
}
export function Pipeline() {
  const [open, setOpen] = useState(null);
  return <View title="Sales pipeline">{(d, a) => <>
    <p className="ta-sub">Drag a card between stages, or open it to change the stage.</p>
    <div className="ta-kanban">{d.stages.map((s) => <section key={s} aria-label={label(s)} onDragOver={(e) => e.preventDefault()} onDrop={(e) => { const id = e.dataTransfer.getData('id'); if (id) a.run(`/api/sales/leads/${id}`, { stage: s }, { method: 'PATCH', ok: 'Moved.' }); }}>
      <h3>{label(s)} <span>{d.leads.filter((l) => l.stage === s).length}</span></h3>
      {d.leads.filter((l) => l.stage === s).map((l) => <button key={l.id} draggable onDragStart={(e) => e.dataTransfer.setData('id', l.id)} onClick={() => setOpen(l.id)}><b>{l.company}</b><span>{usd(l.value_cents)}</span></button>)}
    </section>)}</div>
    {open && d.leads.find((l) => l.id === open) && <Lead lead={d.leads.find((l) => l.id === open)} d={d} a={a} close={() => setOpen(null)} />}
  </>}</View>;
}
const Activities = ({ title, kinds }) => <View title={title}>{(d, a) => <Table rows={d.activities.filter((x) => kinds.includes(x.kind))} cols={[['Company', 'company'], ['Details', 'body'], ['Due', (r) => r.due_at || '—'], ['', (r) => (r.done ? <Pill s="done" /> : <button className="ta-btn ghost" onClick={() => a.run(`/api/sales/activities/${r.id}/done`, {}, { ok: 'Done.' })}>Mark done</button>)]]} />}</View>;
export const Meetings = () => <Activities title="Meetings" kinds={['meeting']} />;
export const FollowUps = () => <Activities title="Follow-ups" kinds={['follow_up']} />;
export const Accounts = () => <View title="Corporate accounts">{(d) => <Table rows={d.accounts} cols={[['Account', 'corp_no'], ['Company', 'name'], ['Contact', 'contact_name'], ['Coins', 'coins'], ['Activated', 'activated'], ['Redeemed', money('redeemed_cents')], ['Status', pill('status')]]} />}</View>;
export const Proposals = () => <View title="Proposals and packages">{(d) => <>
  <Table rows={d.proposals} cols={[['Quotation', (r) => <a className="ta-u" href={`/api/sales/proposals/${r.id}`} target="_blank" rel="noreferrer">{r.quote_no}</a>], ['Company', 'company'], ['Package', 'package_name'], ['Price', money('price_cents')], ['Valid until', 'valid_until']]} />
  <Card title="Available packages"><Table rows={d.packages} cols={[['Package', 'name'], ['Coins', 'coins_qty'], ['Value each', money('face_value_cents')], ['Price', money('price_cents')]]} /></Card>
</>}</View>;
export const Orders = () => <View title="Orders, invoices and coin allocation">{(d, a) => <Table rows={d.orders} cols={[['Order', 'order_no'], ['Invoice', (r) => r.invoice_no || '—'], ['Company', 'company'], ['Coins', 'coins_qty'], ['Price', money('price_cents')], ['Paid', money('paid_cents')], ['Status', pill('status')], ['Coins allocated', (r) => (r.allocated ? 'Yes' : 'No')],
  ['', (r) => <span className="ta-actions">{r.status === 'draft' && <button className="ta-btn ghost" onClick={() => a.run(`/api/sales/orders/${r.id}/request`, { kind: 'invoice' }, { ok: 'Invoice requested.' })}>Request invoice</button>}{!r.allocated && r.status === 'paid' && <button className="ta-btn ghost" onClick={() => a.run(`/api/sales/orders/${r.id}/request`, { kind: 'allocation' }, { ok: 'Allocation requested.' })}>Request coins</button>}</span>]]} />}</View>;
export const Targets = () => <View title="Targets and commissions">{(d, a) => <>
  <Stats items={[['Target', usd(d.kpi.target_cents)], ['Achieved', usd(d.kpi.achieved_cents)], ['Commission recorded', usd(d.kpi.commission_cents)]]} />
  <Table rows={d.commissions} empty="No commissions. They accrue only where management has set a rate." cols={[['Person', 'name'], ['Order', 'order_no'], ['Amount', money('amount_cents')], ['Status', pill('status')], ['Date', day('at')]]} />
  {d.manage && <Card title="Set monthly target and commission"><Form fields={[['user_id', 'Salesperson', 'select', d.team.map((t) => [t.id, t.name]), true], ['month', 'Month (YYYY-MM)'], ['target_cents', 'Target (USD)', 'money'], ['commission_pct', 'Commission %', 'number'], ['incentive_cents', 'Fixed incentive per deal (USD)', 'money']]} onSubmit={async (v) => Boolean(await a.run('/api/sales/targets', v))} /></Card>}
</>}</View>;
export const Reports = () => <View title="My reports">{(d) => <>
  <button className="ta-btn" onClick={() => { const rows = [['lead', 'company', 'stage', 'value_usd', 'follow_up'], ...d.leads.map((l) => [l.lead_no, l.company, l.stage, (l.value_cents / 100).toFixed(2), l.next_follow_up || ''])]; const url = URL.createObjectURL(new Blob([rows.map((r) => r.map((x) => `"${String(x).replace(/^[=+\-@]/, "'$&").replace(/"/g, '""')}"`).join(',')).join('\n')], { type: 'text/csv' })); Object.assign(document.createElement('a'), { href: url, download: 'sales-report.csv' }).click(); URL.revokeObjectURL(url); }}>Download pipeline report</button>
  <Card title="Value by stage"><Bars rows={d.stages.map((s) => ({ label: label(s), value: d.leads.filter((l) => l.stage === s).reduce((t, l) => t + l.value_cents, 0) }))} format={usd} /></Card>
</>}</View>;
