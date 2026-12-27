// Waiter and kitchen screens: large touch targets, few steps.
import { useState } from 'react';
import { usd, label, fmtDate } from '../admin/api.js';
import { useData, useAction, Page, Card, Stats, Table, Form, Pill, money } from './ui.jsx';

const Floor = ({ title, children }) => { const { data, err, reload } = useData('/api/service/floor'); const a = useAction(reload); return <Page title={title} data={data} err={err}>{() => <>{a.note}{children(data, a, reload)}</>}</Page>; };

function OrderPanel({ orderId, menu, close }) {
  const { data, err, reload } = useData(`/api/service/orders/${orderId}`);
  const a = useAction(reload);
  const [cat, setCat] = useState(menu[0]?.id), [q, setQ] = useState(''), [pick, setPick] = useState(null), [mods, setMods] = useState([]), [note, setNote] = useState(''), [qty, setQty] = useState(1);
  if (!data) return <div className="ta-drawer wide">{err || <div className="ta-skel" />}<button className="ta-btn ghost" onClick={close}>Close</button></div>;
  const o = data.order, closed = o.status !== 'open';
  const items = q ? menu.flatMap((c) => c.items).filter((i) => i.name.toLowerCase().includes(q.toLowerCase())) : menu.find((c) => c.id === cat)?.items || [];
  const add = async () => { if (await a.run(`/api/service/orders/${o.id}/items`, { item_id: pick.id, qty, modifiers: mods, note }, { ok: `Added ${pick.name}.` })) { setPick(null); setMods([]); setNote(''); setQty(1); } };
  return (
    <div className="ta-drawer wide" role="dialog" aria-label={`Order ${o.order_no}`}>
      <div className="ta-head"><h2>{o.table_label} · {o.order_no}</h2><button className="ta-btn ghost" onClick={close}>Close</button></div>
      {o.guest_name && <p className="ta-sub">{o.guest_name}</p>}
      {a.note}
      <Card title="Items">
        {data.items.length === 0 && <p className="ta-sub">No items yet.</p>}
        {data.items.map((i) => <div key={i.id} className="ta-row"><span>{i.qty} × {i.name}{i.modifiers && <small className="ta-sub"> · {i.modifiers}</small>}{i.note && <small className="ta-sub"> · “{i.note}”</small>}</span>
          <span className="ta-actions">{usd(i.price_cents * i.qty)} <Pill s={i.status} />{i.status === 'draft' && <button className="ta-btn ghost" onClick={() => a.run(`/api/service/items/${i.id}`, {}, { method: 'DELETE', ok: 'Removed.' })}>Remove</button>}{i.status === 'ready' && <button className="ta-btn" onClick={() => a.run(`/api/service/items/${i.id}/served`, {}, { ok: 'Served.' })}>Served</button>}</span></div>)}
        {data.items.some((i) => i.status === 'draft') && <button className="ta-btn big" onClick={() => a.run(`/api/service/orders/${o.id}/send`, {}, { ok: 'Sent to kitchen.' })}>Send to kitchen</button>}
      </Card>
      {!closed && <Card title="Menu">
        <input className="ta-input" placeholder="Search menu" aria-label="Search menu" value={q} onChange={(e) => setQ(e.target.value)} />
        <div className="ta-seg wrap">{menu.map((c) => <button key={c.id} className={cat === c.id && !q ? 'on' : ''} onClick={() => { setCat(c.id); setQ(''); }}>{c.name}</button>)}</div>
        <div className="ta-tiles">{items.map((i) => <button key={i.id} disabled={Boolean(i.sold_out)} aria-pressed={pick?.id === i.id} onClick={() => { setPick(i); setMods([]); }}><b>{i.name}</b><span>{i.sold_out ? 'Sold out' : usd(i.price_cents)}</span>{i.dietary && <small>{i.dietary}</small>}</button>)}{!items.length && <p className="ta-sub">No items here.</p>}</div>
        {pick && <div className="ta-pick"><b>{pick.name}</b>
          <div className="ta-actions">{pick.modifiers.map((m) => <label key={m} className="ta-chip"><input type="checkbox" checked={mods.includes(m)} onChange={(e) => setMods(e.target.checked ? [...mods, m] : mods.filter((x) => x !== m))} />{m}</label>)}</div>
          <div className="ta-actions"><button className="ta-btn ghost big" aria-label="Fewer" onClick={() => setQty(Math.max(1, qty - 1))}>−</button><b className="ta-qty">{qty}</b><button className="ta-btn ghost big" aria-label="More" onClick={() => setQty(qty + 1)}>+</button></div>
          <input className="ta-input" placeholder="Preparation instructions" aria-label="Preparation instructions" value={note} onChange={(e) => setNote(e.target.value)} />
          <button className="ta-btn big" onClick={add}>Add to order</button></div>}
      </Card>}
      <Card title="Bill">
        {[['Subtotal', o.subtotal_cents], ['Approved discount', -o.discount_cents], ['Credit applied', -o.credit_cents], ['Paid', -o.paid_cents]].map(([k, v]) => <div key={k} className="ta-row"><span>{k}</span><span>{usd(v)}</span></div>)}
        <div className="ta-row ta-due"><span>Remaining to pay</span><b>{usd(o.due_cents)}</b></div>
        <p className="ta-sub">Tax and service charges are not configured.</p>
        {!closed && !o.bill_requested_at && <button className="ta-btn big" onClick={() => a.run(`/api/service/orders/${o.id}/bill`, {}, { ok: 'Bill requested.' })}>Request bill</button>}
        {!closed && o.bill_requested_at && <>
          {o.due_cents > 0 && data.coins.map((c) => <button key={c.id} className="ta-btn big" onClick={() => a.run(`/api/service/orders/${o.id}/redeem`, { coin_id: c.id }, { ok: 'Credit applied.' })}>Apply credit: {c.serial} ({usd(c.balance_cents)} available)</button>)}
          <div className="ta-actions">
            <button className="ta-btn big" onClick={() => a.run(`/api/service/orders/${o.id}/settle`, { method: 'sandbox' }, { ok: 'Settled and closed.' })}>{o.due_cents ? 'Take sandbox payment' : 'Close table'}</button>
            {o.due_cents > 0 && <button className="ta-btn ghost big" onClick={() => confirm(`Confirm ${usd(o.due_cents)} was paid outside this system?`) && a.run(`/api/service/orders/${o.id}/settle`, { method: 'recorded' }, { ok: 'Recorded and closed.' })}>Record outside payment</button>}
          </div></>}
        {!closed && <details><summary>Request a discount</summary>{data.discount_pending ? <p className="ta-sub">Waiting for management approval.</p> : <Form fields={[['amount_cents', 'Amount (USD)', 'money', null, true], ['reason', 'Reason', 'text', null, true]]} submit="Ask management" onSubmit={async (v) => Boolean(await a.run(`/api/service/orders/${o.id}/discount`, v, { ok: 'Sent for approval.' }))} />}</details>}
        {closed && <p><Pill s="completed" /> This order is closed.</p>}
      </Card>
    </div>
  );
}

function Tables({ d, a, mineOnly }) {
  const [order, setOrder] = useState(null), [all, setAll] = useState(!mineOnly);
  const tables = all ? d.tables : d.tables.filter((t) => t.waiter_id === d.me);
  const open = async (t) => { if (t.order_id) return setOrder(t.order_id); const r = await a.run('/api/service/orders', { table_id: t.id }, { ok: `Order started for ${t.label}.` }); if (r) setOrder(r.id); };
  return (<>
    <div className="ta-seg"><button className={all ? '' : 'on'} onClick={() => setAll(false)}>My tables</button><button className={all ? 'on' : ''} onClick={() => setAll(true)}>All tables</button></div>
    <div className="ta-floor">{tables.map((t) => <article key={t.id} className={`ta-table s-${t.status.replace(/ /g, '-')}`}>
      <div className="ta-head"><b>{t.label}</b><Pill s={t.status} /></div>
      <p className="ta-sub">{t.guests ? `${t.guests} guest(s) · ${t.guest_name} · ${label(t.category || 'public')}` : `${t.seats} seats`}{t.arrival && ` · ${t.arrival.includes('T') ? `arrived ${fmtDate(t.arrival)}` : t.arrival}`}</p>
      <p className="ta-sub">{t.order_value_cents ? usd(t.order_value_cents) : 'No order'} · {t.waiter_name || 'Unassigned'}</p>
      {t.dietary && <p className="ta-alert">Dietary: {t.dietary}</p>}{t.requests_note && <p className="ta-sub">“{t.requests_note}”</p>}
      {t.pending.map((p) => <button key={p.id} className="ta-btn ghost" onClick={() => a.run(`/api/service/requests/${p.id}/done`, {}, { ok: 'Done.' })}>{p.body} ✓</button>)}
      {t.status === 'cleaning' ? <button className="ta-btn big ghost" onClick={() => a.run(`/api/service/tables/${t.id}/clean`, {}, { ok: 'Table ready.' })}>Mark clean</button> : <button className="ta-btn big" onClick={() => open(t)}>{t.order_id ? 'Open order' : 'New order'}</button>}
    </article>)}{!tables.length && <p className="ta-empty">No tables are assigned to you.</p>}</div>
    {order && <OrderPanel orderId={order} menu={d.menu} close={() => setOrder(null)} />}
  </>);
}
export const WaiterHome = () => <Floor title="My tables">{(d, a) => <>
  <Stats items={[['Assigned tables', d.shift.assigned], ['Occupied', d.shift.occupied], ['Active orders', d.shift.active_orders], ['Pending', d.shift.pending], ['Ready to serve', d.shift.ready], ['Completed (24h)', d.shift.completed], ['Pending bills', d.shift.pending_bills]]} />
  <Tables d={d} a={a} mineOnly />
</>}</Floor>;
const OrderList = ({ title, filter, mode }) => <Floor title={title}>{(d, a) => <Orders d={d} a={a} filter={filter} mode={mode} />}</Floor>;
function Orders({ d, filter }) {
  const [order, setOrder] = useState(null);
  return <>
    <Table rows={d.orders.filter(filter)} empty="Nothing here." cols={[['Order', 'order_no'], ['Table', 'table_label'], ['Items', (r) => r.items.map((i) => `${i.qty}× ${i.name} (${i.status})`).join(', ') || '—'], ['Due', money('due_cents')], ['', (r) => <button className="ta-btn" onClick={() => setOrder(r.id)}>Open</button>]]} />
    {order && <OrderPanel orderId={order} menu={d.menu} close={() => setOrder(null)} />}
  </>;
}
export const ActiveOrders = () => <OrderList title="Active orders" filter={() => true} />;
export const KitchenStatus = () => <OrderList title="Kitchen status" filter={(o) => o.items.some((i) => ['sent', 'accepted', 'preparing'].includes(i.status))} />;
export const ReadyToServe = () => <OrderList title="Ready to serve" filter={(o) => o.items.some((i) => i.status === 'ready')} />;
export const Bills = () => <OrderList title="Bills" filter={(o) => o.bill_requested_at} />;
export const NewOrder = () => <Floor title="New order">{(d, a) => <Tables d={d} a={a} />}</Floor>;
export const MenuView = () => <Floor title="Menu">{(d) => d.menu.map((c) => <Card key={c.id} title={c.name}><Table rows={c.items} cols={[['Item', 'name'], ['Price', money('price_cents')], ['Dietary', (r) => r.dietary || '—'], ['', (r) => (r.sold_out ? <Pill s="sold out" /> : null)]]} /></Card>)}</Floor>;
export const GuestRequests = () => <Floor title="Guest requests">{(d, a) => <>
  <Card title="Log a request"><Form fields={[['table_id', 'Table', 'select', d.tables.map((t) => [t.id, t.label]), true], ['body', 'Request', 'text', null, true]]} onSubmit={async (v) => Boolean(await a.run('/api/service/requests', v))} /></Card>
  <Table rows={d.tables.flatMap((t) => t.pending.map((p) => ({ ...p, table: t.label })))} empty="No open requests." cols={[['Table', 'table'], ['Request', 'body'], ['', (r) => <button className="ta-btn" onClick={() => a.run(`/api/service/requests/${r.id}/done`, {}, { ok: 'Done.' })}>Done</button>]]} />
</>}</Floor>;
export const Shift = () => <Floor title="My shift">{(d) => <Stats items={[['Tables assigned', d.shift.assigned], ['Bills closed (24h)', d.shift.completed], ['Service total recorded', usd(d.shift.service_cents)], ['Tips recorded', usd(d.shift.tips_cents)], ['Open requests', d.shift.requests]]} />}</Floor>;

export function Kitchen() {
  const { data, err, reload } = useData('/api/kitchen/tickets');
  const a = useAction(reload);
  const mins = (t) => Math.max(0, Math.round((Date.now() - Date.parse(t)) / 60000));
  return (
    <Page title="Kitchen display" data={data} err={err}>{() => <>{a.note}
      {data.items.length === 0 && <p className="ta-empty">No open tickets.</p>}
      <div className="ta-floor">{Object.entries(Object.groupBy(data.items, (i) => i.order_no)).map(([no, items]) => <article key={no} className="ta-table">
        <div className="ta-head"><b>{items[0].table_label} · {no}</b><span className="ta-sub">{mins(items[0].sent_at)} min</span></div>
        {items.map((i) => <div key={i.id} className="ta-ticket"><div className="ta-head"><span><b>{i.qty} × {i.name}</b></span><Pill s={i.status} /></div>
          <small className="ta-sub">{i.station} · received {fmtDate(i.sent_at)}{i.modifiers && ` · ${i.modifiers}`}{i.note && ` · “${i.note}”`}</small>
          {i.status !== 'ready' && <div className="ta-actions">{[['accept', 'Accept', ['sent']], ['start', 'Start', ['sent', 'accepted']], ['ready', 'Ready', ['accepted', 'preparing']], ['unavailable', 'Unavailable', ['sent', 'accepted', 'preparing']]].filter((x) => x[2].includes(i.status)).map(([act, l]) => <button key={act} className={`ta-btn big${act === 'unavailable' ? ' ghost' : ''}`} onClick={() => a.run(`/api/kitchen/items/${i.id}`, { action: act }, { ok: l })}>{l}</button>)}</div>}
        </div>)}
      </article>)}</div>
    </>}</Page>
  );
}
