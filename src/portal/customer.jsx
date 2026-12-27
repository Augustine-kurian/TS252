// VIP, corporate-member and public-member dashboards share these views; all data comes from one scoped endpoint.
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, usd, label } from '../admin/api.js';
import { useData, useAction, Page, Card, Stats, Table, Form, Pill, Qr, money, day, pill } from './ui.jsx';

const useMe = () => useData('/api/portal/overview');
const first = (n) => n.split(' ')[0];
const STEPS = ['Registered', 'Waitlisted', 'Invited', 'Reserved', 'Experienced'];
const View = ({ title, sub, children }) => { const { data, err, reload } = useMe(); const a = useAction(reload); return <Page title={typeof title === 'function' && data ? title(data) : typeof title === 'function' ? 'Welcome' : title} sub={sub} data={data} err={err}>{() => <>{a.note}{children(data, a, reload)}</>}</Page>; };

function QrFor({ url, caption }) {
  const [d, setD] = useState(null);
  useEffect(() => { api(url).then(setD).catch(() => setD(null)); }, [url]);
  return d ? <Qr svg={d.svg} caption={caption || `${d.reference || ''} ${d.code}`} /> : null;
}

const MembershipCard = ({ d }) => (
  <div className="ta-card-vip">
    <div className="ta-head"><b>TS252</b><Pill s={d.membership?.status || d.coins[0]?.status || 'registered'} /></div>
    <div><div className="ta-bigname">{d.name}</div><div className="ta-sub">{d.membership?.membership_no || d.code}{(d.membership?.coin_serial || d.coins[0]?.serial) && ` · ${d.membership?.coin_serial || d.coins[0].serial}`}</div></div>
    <div className="ta-head"><small>Since {String(d.membership?.activation_date || d.since).slice(0, 10)}</small><small>Credit {usd(d.balance_cents)}</small></div>
  </div>
);
const Upcoming = ({ d }) => { const r = [...d.reservations].reverse().find((x) => x.upcoming); return r ? <p><b>{r.reference}</b> · {r.service_date} at {r.time} · {r.party_size} guest(s) <Pill s={r.status} /></p> : <p className="ta-sub">No upcoming reservation. <Link to="/book" className="ta-u">Book now</Link></p>; };

export function VipHome() {
  return <View title={(d) => `Welcome back, ${first(d.name)}.`}>{(d) => <>
    <div className="ta-grid half"><MembershipCard d={d} /><Card title="Upcoming reservation"><Upcoming d={d} /></Card></div>
    <Stats items={[['Membership', label(d.membership?.status || 'none')], ['Available credit', usd(d.balance_cents)], ['Accompanying guests', d.membership?.guest_allowance ?? 0], ['Visits', d.reservations.filter((r) => r.status === 'completed').length]]} />
    <Card title="Your privileges">{d.membership?.privileges.length ? <div className="ta-actions">{d.membership.privileges.map((p) => <Pill key={p} s={p} />)}</div> : <p className="ta-sub">No privileges are configured for this membership.</p>}{d.membership?.benefits && <p className="ta-sub">{d.membership.benefits}</p>}</Card>
  </>}</View>;
}
export function CorporateMemberHome() {
  return <View title={(d) => `Welcome, ${first(d.name)}.`} sub="Your gifted TS252 experience">{(d) => { const c = d.coins[0]; return <>
    {c && <p className="ta-lead">Your TS252 experience has been gifted by {c.corporate_name}.</p>}
    <Stats items={[['Company', c?.corporate_name], ['Member ID', d.code], ['Coin', c?.serial], ['Gift value', usd(c?.face_value_cents)], ['Available credit', usd(d.balance_cents)], ['Status', label(c?.status || 'none')], ['Valid until', c?.expires_at || 'No expiry set']]} />
    <div className="ta-grid half"><MembershipCard d={d} /><Card title="Upcoming reservation"><Upcoming d={d} /></Card></div>
  </>; }}</View>;
}
export function MemberHome() {
  return <View title={(d) => `Welcome to TS252, ${first(d.name)}.`}>{(d, a) => <>
    <ol className="ta-steps" aria-label="Your journey">{STEPS.map((s, i) => <li key={s} className={i <= d.journey.step ? 'on' : ''} aria-current={i === d.journey.step ? 'step' : undefined}>{s}</li>)}</ol>
    <Stats items={[['Current stage', d.journey.stage], ['Member ID', d.code], ['Registration', d.registration ? d.registration.reference : 'Not on the list'], ['Visits', d.reservations.filter((r) => r.status === 'completed').length]]} />
    <div className="ta-grid half"><MembershipCard d={d} /><Card title="Upcoming reservation"><Upcoming d={d} /></Card></div>
    {!d.verified && <div className="ta-banner">Your email has not been verified yet. The team confirms accounts; earlier history appears once they do.</div>}
  </>}</View>;
}

export function MyCoin() {
  return <View title="My coin">{(d, a) => <>
    <Table rows={d.coins} empty="No coin has been assigned to you." cols={[['Coin', 'serial'], ['Status', pill('status')], ['Value', money('face_value_cents')], ['Balance', money('balance_cents')], ['Valid until', (r) => r.expires_at || '—'], ['From', (r) => r.corporate_name || 'TS252']]} />
    {d.coins.some((c) => ['issued', 'delivered'].includes(c.status)) && <Card title="Activate your coin"><Form fields={[['serial', 'Coin number', 'text', null, true], ['code', 'Activation code', 'text', null, true]]} submit="Activate coin" onSubmit={async (v) => Boolean(await a.run('/api/portal/coin/activate', v, { ok: 'Coin activated.' }))} /></Card>}
  </>}</View>;
}

export function Reservations() {
  return <View title="My reservations">{(d, a) => <>
    <div className="ta-actions"><Link className="ta-btn" to="/book">Book a table</Link></div>
    {d.reservations.length === 0 && <p className="ta-empty">No reservations yet.</p>}
    {d.reservations.map((r) => <Card key={r.reference}>
      <div className="ta-head"><div><b>{r.reference}</b> · {r.service_date} at {r.time} · {r.party_size} guest(s)</div><Pill s={r.status} /></div>
      {r.status === 'awaiting_payment' && <div className="ta-banner">Reservation fee {usd(d.fee.cents)}. SANDBOX — no money moves.
        <div className="ta-actions"><button className="ta-btn" onClick={() => a.run(`/api/portal/reservations/${r.reference}/pay`, { outcome: 'success' })}>Pay (sandbox)</button><button className="ta-btn ghost" onClick={() => a.run(`/api/portal/reservations/${r.reference}/pay`, { outcome: 'fail' })}>Simulate a declined payment</button></div></div>}
      {r.upcoming && r.can_change && <details><summary>Change or cancel</summary>
        <Form initial={r} fields={[['date', 'Date', 'date'], ['party_size', 'Guests', 'number'], ['companions', 'Accompanying guest names'], ['special_requests', 'Special requests', 'textarea']]} submit="Save changes"
          onSubmit={async (v) => { await a.run(`/api/portal/reservations/${r.reference}`, { ...v, date: v.date || r.service_date }, { method: 'PATCH', ok: 'Reservation updated.' }); return false; }} />
        <button className="ta-btn ghost" onClick={() => confirm('Cancel this reservation?') && a.run(`/api/public/booking/${r.reference}/cancel`, {}, { ok: 'Reservation cancelled.' })}>Cancel reservation</button></details>}
    </Card>)}
  </>}</View>;
}

export function EntryPass() {
  return <View title="Arrival QR" sub="Show this at the door">{(d) => { const up = [...d.reservations].reverse().filter((r) => r.upcoming && r.confirm_code && r.status !== 'awaiting_payment'); return <>
    {up.length ? <div className="ta-grid half">{up.slice(0, 4).map((r) => <Card key={r.reference} title={`${r.service_date} · ${r.time}`}><QrFor url={`/api/portal/qr/${r.reference}`} /></Card>)}</div> : <p className="ta-empty">Book a table to receive an arrival QR.</p>}
    <Card title="Membership verification"><QrFor url="/api/portal/card-qr" caption={`Member ${d.code}`} /></Card>
  </>; }}</View>;
}
export function MyRegistration() {
  return <View title="My registration">{(d, a) => <>
    <Card><p>Stage: <b>{d.journey.stage}</b></p><p className="ta-sub">{d.registration ? `Reference ${d.registration.reference}, registered ${d.registration.created_at.slice(0, 10)}` : 'You have not joined the public list yet.'}</p>
      {!d.registration && <Link className="ta-btn" to="/register">Join the list</Link>}</Card>
    <Card title="Invitation and waiting list"><p>Waiting list: {d.journey.waitlist ? <Pill s={d.journey.waitlist} /> : 'not requested'}</p><p className="ta-actions"><Link className="ta-btn" to="/request-invitation">Request an invitation</Link></p></Card>
  </>}</View>;
}
export function Invitations() {
  return <View title="My invitations">{(d) => <Table rows={d.invitations} empty="No invitations yet." cols={[['Status', pill('status')], ['Guests', 'party_size_allowed'], ['Issued', day('issued_at')], ['Expires', day('expires_at')]]} />}</View>;
}
export function Credit() {
  return <View title="Credit and history">{(d) => <>
    <Stats items={[['Available credit', usd(d.balance_cents)], ['Redemptions', d.transactions.filter((t) => t.kind === 'redeemed').length]]} />
    <Card title="Transaction history"><Table rows={d.transactions} cols={[['Date', day('at')], ['Coin', 'serial'], ['Type', (r) => label(r.kind)], ['Amount', money('amount_cents')], ['Balance', money('balance_after_cents')]]} /></Card>
    <Card title="Redemption terms"><p className="ta-sub">Credit is applied by staff against your bill from the central ledger. Expiry and other terms follow the package your company purchased; none are set by default.</p></Card>
  </>}</View>;
}
export function Payments() {
  return <View title="Payment history">{(d) => <Table rows={d.payments} empty="No payments." cols={[['Receipt', (r) => <a className="ta-u" href={`/api/portal/receipts/${r.receipt_no}`} target="_blank" rel="noreferrer">{r.receipt_no}</a>], ['For', (r) => label(r.kind)], ['Amount', money('amount_cents')], ['Status', pill('status')], ['Mode', 'mode'], ['Date', day('at')]]} />}</View>;
}
export function Visits() {
  return <View title="Visit history">{(d, a) => <>
    <Table rows={d.reservations.filter((r) => r.status === 'completed')} empty="No visits recorded yet." cols={[['Date', 'service_date'], ['Time', 'time'], ['Guests', 'party_size'], ['Reference', 'reference']]} />
    <Card title="Tell us how it was"><Form fields={[['rating', 'Rating', 'select', [5, 4, 3, 2, 1].map((n) => [n, `${n} / 5`]), true], ['comment', 'Comment', 'textarea']]} submit="Send feedback" onSubmit={async (v) => Boolean(await a.run('/api/portal/feedback', { ...v, rating: Number(v.rating) }, { ok: 'Thank you.' }))} /></Card>
  </>}</View>;
}
export function EventsList() {
  return <View title="Exclusive events">{(d) => <Table rows={d.events} empty="No events have been announced." cols={[['Date', 'event_date'], ['Event', 'title'], ['Details', 'details']]} />}</View>;
}
export function Help() {
  return <View title="Help and concierge">{(d, a) => <>
    <Card title="Ask for assistance"><Form fields={[['kind', 'Type', 'select', [['concierge', 'Concierge assistance'], ['help', 'Help with my account']], true], ['subject', 'Subject', 'text', null, true], ['body', 'Details', 'textarea']]} submit="Send request" onSubmit={async (v) => Boolean(await a.run('/api/portal/requests', v, { ok: 'Request sent.' }))} /></Card>
    <Card title="Your requests"><Table rows={d.requests} cols={[['Date', day('created_at')], ['Subject', 'subject'], ['Status', pill('status')], ['Reply', (r) => r.response || '—']]} /></Card>
  </>}</View>;
}
