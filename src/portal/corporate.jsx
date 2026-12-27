import { Link } from 'react-router-dom';
import { usd } from '../admin/api.js';
import { useData, useAction, Page, Card, Stats, Table, Form, Bars, money, day, pill } from './ui.jsx';

const View = ({ title, children }) => { const { data, err, reload } = useData('/api/portal/corporate'); const a = useAction(reload); return <Page title={title} sub={data?.company.name} data={data} err={err}>{() => <>{a.note}{children(data, a)}</>}</Page>; };
const coinCols = [['Coin', 'serial'], ['Recipient', (r) => r.holder_name || 'Unassigned'], ['Email', (r) => r.holder_email || '—'], ['Status', pill('status')], ['Account', (r) => (r.holder_email ? (r.account_active ? 'Activated' : 'Invited') : '—')], ['Value', money('face_value_cents')], ['Balance', money('balance_cents')], ['Expires', (r) => r.expires_at || 'No expiry set']];

export const Overview = () => <View title="Company overview">{(d) => <>
  <Stats items={[['Packages', d.stats.packages], ['Coins purchased', d.stats.coins], ['Assigned', d.stats.assigned], ['Unassigned', d.stats.unassigned], ['Activated', d.stats.activated], ['Redeemed', d.stats.redeemed], ['Total value', usd(d.stats.value_cents)], ['Redeemed value', usd(d.stats.redeemed_cents)], ['Available balance', usd(d.stats.balance_cents)], ['Upcoming bookings', d.stats.upcoming], ['Utilisation', `${d.stats.utilisation_pct}%`]]} />
  <Card title="Value used"><Bars rows={[{ label: 'Redeemed', value: d.stats.redeemed_cents }, { label: 'Remaining', value: d.stats.balance_cents }]} format={usd} /></Card>
</>}</View>;
export const Coins = () => <View title="Coin inventory">{(d) => <Table rows={d.coins} empty="No coins yet. Coins are allocated after a package is paid." cols={coinCols} />}</View>;
export const Assign = () => <View title="Assign coins">{(d, a) => <>
  <Card title={`Assign an unused coin (${d.stats.unassigned} available)`}><Form fields={[['name', 'Recipient name', 'text', null, true], ['email', 'Recipient email', 'email', null, true], ['coin_id', 'Coin', 'select', d.coins.filter((c) => !c.holder_email).map((c) => [c.id, c.serial])]]} submit="Assign and invite"
    onSubmit={async (v) => { const r = await a.run('/api/portal/corporate/assign', v); if (r) a.setMsg({ text: `${r.serial} assigned to ${r.email}. Activation code ${r.activation_code} (shown once). Email is not connected, so send them the code${r.invite_link ? ' and this link:' : '.'}`, link: r.invite_link }); return Boolean(r); }} /></Card>
  <Card title="Import recipients (CSV: name,email)"><input type="file" accept=".csv,text/csv" className="ta-input" aria-label="Recipient CSV" onChange={async (e) => { const f = e.target.files[0]; if (!f) return; const r = await a.run('/api/portal/corporate/import', { csv: await f.text() }); if (r) a.setMsg({ text: r.results.map((x) => (x.error ? `${x.email}: ${x.error}` : `${x.email}: ${x.serial}, code ${x.activation_code}${x.invite_link ? `, link ${location.origin}${x.invite_link}` : ''}`)).join('  |  ') }); e.target.value = ''; }} /></Card>
</>}</View>;
export const Recipients = () => <View title="Employees and recipients">{(d, a) => <>
  <Table rows={d.coins.filter((c) => c.holder_email)} cols={coinCols} />
  <Card title="Request reassignment"><Form fields={[['subject', 'Which coin, and to whom?', 'text', null, true], ['body', 'Reason', 'textarea']]} submit="Send request" onSubmit={async (v) => Boolean(await a.run('/api/portal/requests', { ...v, kind: 'reassignment' }, { ok: 'Request sent.' }))} /></Card>
</>}</View>;
export const Packages = () => <View title="Packages">{(d, a) => <>
  <Card title="Your orders"><Table rows={d.orders} cols={[['Order', 'order_no'], ['Package', 'package_name'], ['Coins', 'coins_qty'], ['Price', money('price_cents')], ['Status', pill('status')]]} /></Card>
  <Card title="Available packages"><Table rows={d.packages} empty="No packages are published." cols={[['Package', 'name'], ['Coins', 'coins_qty'], ['Value each', money('face_value_cents')], ['Price', money('price_cents')], ['Valid', (r) => (r.validity_days ? `${r.validity_days} days` : 'No expiry set')], ['', (r) => <button className="ta-btn" onClick={() => confirm(`Request ${r.name} for ${usd(r.price_cents)}? An invoice will follow.`) && a.run('/api/portal/corporate/purchase', { package_id: r.id })}>Request</button>]]} /></Card>
</>}</View>;
export const Bookings = () => <View title="Corporate reservations">{(d, a) => <>
  <div className="ta-actions"><Link className="ta-btn" to="/book">Make a booking</Link></div>
  <Table rows={d.reservations} empty="No company reservations." cols={[['Reference', 'reference'], ['Guest', 'guest_name'], ['Date', 'service_date'], ['Time', 'time'], ['Guests', 'party_size'], ['Status', pill('status')]]} />
  <Card title="Group booking request"><Form fields={[['subject', 'Date and group size', 'text', null, true], ['body', 'Details', 'textarea']]} submit="Request group booking" onSubmit={async (v) => Boolean(await a.run('/api/portal/requests', { ...v, kind: 'group_booking' }, { ok: 'Request sent.' }))} /></Card>
</>}</View>;
export const Invoices = () => <View title="Invoices">{(d) => <Table rows={d.orders.filter((o) => o.invoice_no)} empty="No invoices yet." cols={[['Invoice', (r) => <a className="ta-u" href={`/api/portal/corporate/invoice/${r.id}`} target="_blank" rel="noreferrer">{r.invoice_no}</a>], ['Order', 'order_no'], ['Date', day('created_at')], ['Amount', money('price_cents')], ['Paid', money('paid_cents')], ['Status', pill('status')]]} />}</View>;
export const Statement = () => <View title="Credit statement and utilisation">{(d) => <>
  <div className="ta-actions"><a className="ta-btn" href="/api/portal/corporate/utilisation.csv">Download utilisation report</a></div>
  <Stats items={[['Purchased value', usd(d.stats.value_cents)], ['Redeemed', usd(d.stats.redeemed_cents)], ['Remaining', usd(d.stats.balance_cents)]]} />
  <Table rows={d.coins} cols={coinCols} />
</>}</View>;
export const Manager = () => <View title="Account manager">{(d, a) => <>
  <Card>{d.manager ? <><p><b>{d.manager.name}</b></p><p className="ta-sub">{d.manager.email}{d.manager.phone && ` · ${d.manager.phone}`}</p></> : <p className="ta-sub">No account manager has been assigned yet.</p>}</Card>
  <Card title="Send a message"><Form fields={[['subject', 'Subject', 'text', null, true], ['body', 'Message', 'textarea']]} submit="Send" onSubmit={async (v) => Boolean(await a.run('/api/portal/requests', { ...v, kind: 'help' }, { ok: 'Sent.' }))} /></Card>
  <Card title="Your requests"><Table rows={d.requests} cols={[['Date', day('created_at')], ['Subject', 'subject'], ['Status', pill('status')], ['Reply', (r) => r.response || '—']]} /></Card>
</>}</View>;
export const Company = () => <View title="Company settings">{(d) => <Card>{Object.entries({ Company: d.company.name, 'Account number': d.company.corp_no, Industry: d.company.industry, Contact: d.company.contact_name, Email: d.company.contact_email, 'Billing address': d.company.billing_address, Status: d.company.status }).map(([k, v]) => <div key={k} className="ta-row"><span className="ta-sub">{k}</span><span>{v || '—'}</span></div>)}<p className="ta-sub">To change company details, send a message to your account manager.</p></Card>}</View>;
