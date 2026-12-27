import { useEffect, useState, useCallback } from 'react';
import { Routes, Route, NavLink, Navigate, useNavigate, useLocation } from 'react-router-dom';
import './admin.css';
import '../portal/portal.css';
import { Users, Menu, LoadingVideo, Finance, Events, Management } from '../portal/office.jsx';
import { Reception, Journey, Requests } from '../portal/frontdesk.jsx';
import { WaiterHome, Kitchen } from '../portal/service.jsx';
import * as Sales from '../portal/sales.jsx';
import { api, nyTime, can } from './api.js';
import Dashboard from './pages/Dashboard.jsx';
import Registrations from './pages/Registrations.jsx';
import SiteControl from './pages/SiteControl.jsx';
import Activity from './pages/Activity.jsx';
import Reservations from './pages/Reservations.jsx';
import Availability from './pages/Availability.jsx';
import CheckIn from './pages/CheckIn.jsx';
import CoinVault from './pages/CoinVault.jsx';
import Corporate from './pages/Corporate.jsx';
import Vip from './pages/Vip.jsx';
import Communications from './pages/Communications.jsx';
import Waitlist from './pages/Waitlist.jsx';
import Campaigns from './pages/Campaigns.jsx';
import Members from './pages/Members.jsx';
import Guests from './pages/Guests.jsx';
import Staff, { MyAccount } from './pages/Staff.jsx';
import Reports from './pages/Reports.jsx';
import Planner from './pages/Planner.jsx';
import Settings from './pages/Settings.jsx';
import Integrations, { SetupShell } from './pages/Integrations.jsx';
import Credits from './pages/Credits.jsx';
import Seating from './pages/Seating.jsx';
import Board from './pages/Board.jsx';
import BookingSetup from './pages/BookingSetup.jsx';
import Organizations from './pages/Organizations.jsx';
import Cards from './pages/Cards.jsx';
import ImportExport from './pages/ImportExport.jsx';

const NAV = [
  ['Overview', [['Dashboard', '/admin/dashboard', true], ['Business summary', '/admin/management', true], ['Users & roles', '/admin/users', true], ['Customer requests', '/admin/requests', true]]],
  ['Service', [['Reception', '/admin/reception', true], ['Tables & orders', '/admin/floor', true], ['Kitchen', '/admin/kitchen', true], ['Menu', '/admin/menu', true]]],
  ['Sales', [['Sales pipeline', '/admin/pipeline', true], ['Targets & commissions', '/admin/targets', true]]],
  ['Marketing', [['Registrations', '/admin/registrations', true], ['Campaigns & QR', '/admin/campaigns', true], ['Waitlist', '/admin/waitlist', true], ['Invitations', '/admin/invitations', true]]],
  ['Guest management', [['Guest directory', '/admin/guests', true], ['Member accounts', '/admin/members', true], ['VIP members', '/admin/vip', true], ['Corporate accounts', '/admin/corporate', true], ['Coin vault', '/admin/coins', true]]],
  ['Membership', [['Organizations', '/admin/organizations', true], ['Membership cards', '/admin/cards', true], ['Excel import & export', '/admin/import', true]]],
  ['Reservations', [['Live board', '/admin/board', true], ['Booking setup', '/admin/booking', true], ['All reservations', '/admin/reservations', true], ['Availability', '/admin/availability', true], ['Seating plan', '/admin/seating', true], ['Walk-ins', '/admin/walk-ins', true], ['Guest check-in', '/admin/check-in', true]]],
  ['Experience', [['Kerala journey', '/admin/journey', true], ['VIP events', '/admin/events', true]]],
  ['Finance', [['Finance', '/admin/finance', true], ['Invoices & payments', '/admin/invoices', true], ['Refunds & approvals', '/admin/approvals', true], ['Credits & redemptions', '/admin/credits', true]]],
  ['Content', [['Loading video', '/admin/video', true], ['Website CMS', '/admin/cms', 'setup'], ['Media library', '/admin/media', 'setup'], ['Communications', '/admin/communications', true]]],
  ['Management', [['Website control', '/admin/site-control', true], ['Activity logs', '/admin/activity', true], ['Launch planner', '/admin/planner', true], ['Reports', '/admin/reports', true], ['Staff', '/admin/staff', true], ['Integrations', '/admin/integrations', true], ['Settings', '/admin/settings', true]]],
];
const MODE_LABEL = { teaser: 'Teaser', pre_launch: 'Pre-launch', invitation_only: 'Invitation only', soft_launch: 'Soft launch', live: 'Live', closed: 'Temporarily closed' };

export function useToast() {
  const [t, setT] = useState('');
  const show = useCallback((m) => { setT(m); setTimeout(() => setT(''), 3500); }, []);
  return [t, show];
}

function Login({ onDone }) {
  const [err, setErr] = useState(''), [busy, setBusy] = useState(false), [show, setShow] = useState(false);
  async function submit(e) {
    e.preventDefault(); setBusy(true); setErr('');
    const f = new FormData(e.currentTarget);
    try { const r = await api('/api/admin/login', { method: 'POST', body: { email: f.get('email'), password: f.get('password'), remember: f.get('remember') === 'on' } }); onDone(r.user); }
    catch (x) { setErr(x.message); } finally { setBusy(false); }
  }
  return (
    <div className="ta ta-login">
      <form onSubmit={submit}>
        <div className="t"><b>TS252</b><small>THE CONTROL ROOM</small></div>
        <p style={{ textAlign: 'center', color: 'var(--tx2)' }}>Authorised personnel only.</p>
        <label>Email<input className="ta-input" name="email" type="email" autoComplete="username" required /></label>
        <label>Password
          <span style={{ display: 'flex', gap: 8 }}>
            <input className="ta-input" name="password" type={show ? 'text' : 'password'} autoComplete="current-password" required />
            <button type="button" className="ta-btn ghost" onClick={() => setShow(!show)} aria-pressed={show}>{show ? 'Hide' : 'Show'}</button>
          </span>
        </label>
        <label style={{ display: 'flex', gap: 8, alignItems: 'center' }}><input type="checkbox" name="remember" /> Remember this device for 30 days</label>
        {err && <p role="alert" style={{ color: 'var(--err)' }}>{err}</p>}
        <button className="ta-btn" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
        <p style={{ color: 'var(--mute)', fontSize: 12, textAlign: 'center' }}><a href="/login" style={{ textDecoration: 'underline' }}>Forgot password or using two-step sign-in?</a></p>
      </form>
    </div>
  );
}

function Bell() {
  const [d, setD] = useState({ rows: [], unread: 0 }), [open, setOpen] = useState(false);
  const load = useCallback(() => api('/api/admin/notifications').then(setD).catch(() => {}), []);
  useEffect(() => { load(); const t = setInterval(load, 60000); return () => clearInterval(t); }, [load]);
  return (
    <span className="ta-bell">
      <button className="ta-btn ghost" aria-label={`Notifications, ${d.unread} unread`} aria-expanded={open} onClick={() => { setOpen(!open); load(); }}>Alerts</button>
      {d.unread > 0 && <b aria-hidden="true">{d.unread}</b>}
      {open && <div className="ta-pop" role="dialog" aria-label="Notifications">
        {d.rows.length === 0 ? <p className="ta-sub">No notifications.</p> : d.rows.map((n) => <div key={n.id} className="ta-row" style={{ display: 'block', opacity: n.read_at ? 0.6 : 1 }}><b>{n.title}</b><div style={{ color: 'var(--tx2)' }}>{n.body}</div><small style={{ color: 'var(--mute)' }}>{nyTime(new Date(n.at))}</small></div>)}
        {d.unread > 0 && <button className="ta-btn ghost" onClick={async () => { await api('/api/admin/notifications/read', { method: 'POST', body: {} }); load(); }}>Mark all read</button>}
      </div>}
    </span>
  );
}

export default function AdminApp() {
  const [user, setUser] = useState(undefined);
  const [mode, setMode] = useState('');
  const [open, setOpen] = useState(false);
  const [clock, setClock] = useState(nyTime());
  const nav = useNavigate(); const loc = useLocation();
  useEffect(() => { api('/api/admin/me').then((r) => setUser(r.user)).catch(() => setUser(null)); }, []);
  useEffect(() => { if (user && !can(user, 'dashboard.view')) api('/api/auth/me').then((r) => location.replace(r.user?.home || '/login')); }, [user]);
  useEffect(() => { if (user) api('/api/public/site-config').then((r) => setMode(r.mode)).catch(() => {}); }, [user, loc.pathname]);
  useEffect(() => { const t = setInterval(() => setClock(nyTime()), 30000); return () => clearInterval(t); }, []);
  useEffect(() => { setOpen(false); }, [loc.pathname]);
  // Session expiry: any 401 from a page bounces to login.
  useEffect(() => { const h = (e) => { if (e.reason?.status === 401) setUser(null); }; addEventListener('unhandledrejection', h); return () => removeEventListener('unhandledrejection', h); }, []);

  if (user === undefined) return <div className="ta" />;
  if (!user) return <Login onDone={(u) => { setUser(u); nav('/admin/dashboard', { replace: true }); }} />;
  const logout = async () => { await api('/api/admin/logout', { method: 'POST', body: {} }); setUser(null); nav('/admin/login'); };
  return (
    <div className="ta ta-shell">
      <aside className={`ta-side${open ? ' open' : ''}`} aria-label="Admin navigation">
        <div className="ta-brand"><b>TS252</b><small>THE CONTROL ROOM</small></div>
        <div className="ta-mode"><i /> {MODE_LABEL[mode] || '…'}</div>
        {NAV.map(([cat, items]) => (
          <div key={cat}><div className="ta-cat">{cat}</div>
            {items.map(([label, to, built]) => built
              ? <NavLink key={label} to={to} className={({ isActive }) => `ta-nav${isActive ? ' on' : ''}`}>{label}{built === 'setup' && <em>Setup required</em>}</NavLink>
              : <span key={label} className="ta-nav off" aria-disabled="true">{label}<em>Not built</em></span>)}
          </div>
        ))}
      </aside>
      <div className="ta-main">
        <header className="ta-top">
          <button className="ta-btn ghost ta-menu" onClick={() => setOpen(!open)} aria-label="Toggle navigation">Menu</button>
          <span className="clock">New York · {clock}</span>
          <span className="ta-user"><Bell /><NavLink className="ta-btn ghost" to="/admin/account">My account</NavLink><span>{user.name} · {user.roleLabel}</span><button className="ta-btn ghost" onClick={logout}>Sign out</button></span>
        </header>
        {user.must_change && !loc.pathname.endsWith('/account') && <div className="ta-banner" role="alert" style={{ margin: '16px 24px 0' }}>Your password was set by an administrator. <NavLink to="/admin/account" style={{ textDecoration: 'underline' }}>Choose your own password</NavLink>.</div>}
        <Routes>
          <Route path="dashboard" element={<Dashboard user={user} />} />
          <Route path="registrations" element={<Registrations user={user} />} />
          <Route path="reservations" element={<Reservations user={user} />} />
          <Route path="walk-ins" element={<Reservations user={user} walkIn />} />
          <Route path="availability" element={<Availability user={user} />} />
          <Route path="check-in" element={<CheckIn user={user} />} />
          <Route path="members" element={<Members user={user} />} />
          <Route path="guests" element={<Guests user={user} />} />
          <Route path="staff" element={<Staff user={user} />} />
          <Route path="account" element={<MyAccount user={user} onChanged={() => setUser({ ...user, must_change: false })} />} />
          <Route path="reports" element={<Reports user={user} />} />
          <Route path="planner" element={<Planner user={user} />} />
          <Route path="settings" element={<Settings user={user} />} />
          <Route path="integrations" element={<Integrations />} />
          <Route path="credits" element={<Credits user={user} />} />
          <Route path="seating" element={<Seating user={user} />} />
          <Route path="board" element={<Board user={user} />} />
          <Route path="booking" element={<BookingSetup user={user} />} />
          <Route path="organizations" element={<Organizations user={user} />} />
          <Route path="cards" element={<Cards user={user} />} />
          <Route path="import" element={<ImportExport />} />
          <Route path="management" element={<Management user={user} />} />
          <Route path="users" element={<Users user={user} />} />
          <Route path="requests" element={<Requests />} />
          <Route path="reception" element={<Reception />} />
          <Route path="floor" element={<WaiterHome />} />
          <Route path="kitchen" element={<Kitchen />} />
          <Route path="menu" element={<Menu />} />
          <Route path="pipeline" element={<Sales.Pipeline />} />
          <Route path="targets" element={<Sales.Targets />} />
          <Route path="journey" element={<Journey />} />
          <Route path="events" element={<Events />} />
          <Route path="finance" element={<Finance user={user} />} />
          <Route path="invoices" element={<Finance user={user} view="invoices" />} />
          <Route path="approvals" element={<Finance user={user} view="approvals" />} />
          <Route path="video" element={<LoadingVideo />} />
          {['cms', 'media'].map((id) => <Route key={id} path={id} element={<SetupShell id={id} />} />)}
          <Route path="vip" element={<Vip user={user} />} />
          <Route path="corporate" element={<Corporate user={user} />} />
          <Route path="coins" element={<CoinVault user={user} />} />
          <Route path="campaigns" element={<Campaigns user={user} />} />
          <Route path="waitlist" element={<Waitlist user={user} />} />
          <Route path="invitations" element={<Waitlist user={user} section="invitations" />} />
          <Route path="communications" element={<Communications user={user} />} />
          <Route path="site-control" element={<SiteControl user={user} />} />
          <Route path="activity" element={<Activity />} />
          <Route path="*" element={<Navigate to="/admin/dashboard" replace />} />
        </Routes>
      </div>
    </div>
  );
}
