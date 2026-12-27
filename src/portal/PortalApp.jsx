// One application shell for every role. The server enforces access; this only decides what to show.
import { useCallback, useEffect, useState } from 'react';
import { Routes, Route, NavLink, Navigate, Link, useLocation } from 'react-router-dom';
import '../admin/admin.css';
import './portal.css';
import { api, nyTime } from '../admin/api.js';
import { Profile, Notifications } from './account.jsx';
import * as C from './customer.jsx';
import * as Co from './corporate.jsx';
import * as S from './sales.jsx';
import * as W from './service.jsx';
import * as F from './frontdesk.jsx';
import * as O from './office.jsx';
import Campaigns from '../admin/pages/Campaigns.jsx';
import Waitlist from '../admin/pages/Waitlist.jsx';
import Communications from '../admin/pages/Communications.jsx';
import Registrations from '../admin/pages/Registrations.jsx';
import Reports from '../admin/pages/Reports.jsx';
import SiteControl from '../admin/pages/SiteControl.jsx';
import Reservations from '../admin/pages/Reservations.jsx';

// [path, label, element(user)] — the first entry is the dashboard home.
const PORTALS = {
  vip: ['vip', [['dashboard', 'My membership', () => <C.VipHome />], ['coin', 'My coin', () => <C.MyCoin />], ['reservations', 'Reservations', () => <C.Reservations />], ['pass', 'Arrival QR', () => <C.EntryPass />], ['invitations', 'My invitations', () => <C.Invitations />], ['credit', 'Credit and history', () => <C.Credit />], ['visits', 'Visit history', () => <C.Visits />], ['events', 'Exclusive events', () => <C.EventsList />], ['help', 'Concierge', () => <C.Help />]]],
  corporate_admin: ['corporate', [['dashboard', 'Company overview', () => <Co.Overview />], ['packages', 'Packages', () => <Co.Packages />], ['inventory', 'Coin inventory', () => <Co.Coins />], ['assign', 'Assign coins', () => <Co.Assign />], ['recipients', 'Employees and recipients', () => <Co.Recipients />], ['reservations', 'Reservations and groups', () => <Co.Bookings />], ['invoices', 'Invoices', () => <Co.Invoices />], ['statement', 'Statement and reports', () => <Co.Statement />], ['manager', 'Account manager', () => <Co.Manager />], ['settings', 'Company settings', () => <Co.Company />]]],
  corporate_member: ['corporate-member', [['dashboard', 'My gift', () => <C.CorporateMemberHome />], ['coin', 'My coin', () => <C.MyCoin />], ['reservations', 'My reservations', () => <C.Reservations />], ['pass', 'Arrival QR', () => <C.EntryPass />], ['credit', 'Credit and redemptions', () => <C.Credit />], ['visits', 'Visit history', () => <C.Visits />], ['help', 'Help', () => <C.Help />]]],
  member: ['member', [['dashboard', 'My access', () => <C.MemberHome />], ['registration', 'Registration and waiting list', () => <C.MyRegistration />], ['invitations', 'Invitation status', () => <C.Invitations />], ['reservations', 'My reservations', () => <C.Reservations />], ['pass', 'Entry pass', () => <C.EntryPass />], ['payments', 'Payment history', () => <C.Payments />], ['visits', 'Visit history', () => <C.Visits />], ['help', 'Help and support', () => <C.Help />]]],
  owner: ['management', [['dashboard', 'Executive summary', (u) => <O.Management user={u} />], ['reservations', 'Reservations', (u) => <Reservations user={u} />], ['finance', 'Finance', (u) => <O.Finance user={u} />], ['approvals', 'Approvals', (u) => <O.Finance user={u} view="approvals" />], ['menu', 'Menu', () => <O.Menu />], ['reports', 'Reports', (u) => <Reports user={u} />], ['website', 'Website control', (u) => <SiteControl user={u} />]]],
  salesperson: ['sales', [['dashboard', 'My dashboard', () => <S.SalesHome />], ['leads', 'My leads', () => <S.Leads />], ['pipeline', 'Sales pipeline', () => <S.Pipeline />], ['accounts', 'Corporate accounts', () => <S.Accounts />], ['meetings', 'Meetings', () => <S.Meetings />], ['follow-ups', 'Follow-ups', () => <S.FollowUps />], ['proposals', 'Proposals and packages', () => <S.Proposals />], ['orders', 'Orders and invoices', () => <S.Orders />], ['targets', 'Targets and commissions', () => <S.Targets />], ['reports', 'Reports', () => <S.Reports />]]],
  waiter: ['waiter', [['dashboard', 'My tables', () => <W.WaiterHome />], ['new-order', 'New order', () => <W.NewOrder />], ['orders', 'Active orders', () => <W.ActiveOrders />], ['kitchen', 'Kitchen status', () => <W.KitchenStatus />], ['ready', 'Ready to serve', () => <W.ReadyToServe />], ['menu', 'Menu', () => <W.MenuView />], ['requests', 'Guest requests', () => <W.GuestRequests />], ['bills', 'Bills', () => <W.Bills />], ['shift', 'My shift', () => <W.Shift />]]],
  concierge: ['concierge', [['dashboard', 'Arrivals', () => <F.Reception />], ['requests', 'Guest requests', () => <F.Requests />], ['reservations', 'Reservations', (u) => <Reservations user={u} />]]],
  experience_host: ['host', [['dashboard', 'Journey control', () => <F.Journey />]]],
  marketing_manager: ['marketing', [['dashboard', 'Overview', () => <O.Marketing />], ['campaigns', 'Campaigns and QR', (u) => <Campaigns user={u} />], ['registrations', 'Registrations', (u) => <Registrations user={u} />], ['waitlist', 'Waiting list', (u) => <Waitlist user={u} />], ['invitations', 'Invitations', (u) => <Waitlist user={u} section="invitations" />], ['email', 'Email campaigns', (u) => <Communications user={u} />], ['video', 'Loading video and media', () => <O.LoadingVideo />], ['website', 'Website control', (u) => <SiteControl user={u} />], ['reports', 'Reports', (u) => <Reports user={u} />]]],
  finance_manager: ['finance', [['dashboard', 'Overview', (u) => <O.Finance user={u} />], ['invoices', 'Invoices and payments', (u) => <O.Finance user={u} view="invoices" />], ['payments', 'Payment activity', (u) => <O.Finance user={u} view="payments" />], ['redemptions', 'Coin redemptions', (u) => <O.Finance user={u} view="redemptions" />], ['approvals', 'Refunds and adjustments', (u) => <O.Finance user={u} view="approvals" />], ['commissions', 'Commissions', (u) => <O.Finance user={u} view="commissions" />], ['reconciliation', 'Reconciliation', (u) => <O.Finance user={u} view="reconciliation" />]]],
  kitchen: ['kitchen', [['dashboard', 'Kitchen display', () => <W.Kitchen />]]],
};

function Bell({ base }) {
  const [n, setN] = useState(0); const loc = useLocation();
  const load = useCallback(() => api('/api/auth/notifications').then((r) => setN(r.unread)).catch(() => {}), []);
  useEffect(() => { load(); const t = setInterval(load, 15000); return () => clearInterval(t); }, [load, loc.pathname]);
  return <Link className="ta-btn ghost" to={`/${base}/notifications`}>Alerts{n > 0 && ` (${n})`}</Link>;
}

export default function PortalApp() {
  const loc = useLocation();
  const [me, setMe] = useState(undefined), [open, setOpen] = useState(false);
  const load = useCallback(() => api('/api/auth/me').then((r) => setMe(r)).catch(() => setMe({ user: null })), []);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { setOpen(false); window.scrollTo(0, 0); load(); }, [loc.pathname, load]);   // notices an expired session
  if (me === undefined) return <div className="ta" />;
  const user = me.user;
  if (!user) return <Navigate to={`/login?next=${encodeURIComponent(loc.pathname)}`} replace />;
  const [base, nav] = PORTALS[user.role] || [];
  // Wrong dashboard (or a role without one here): go to your own.
  if (!base || loc.pathname.split('/')[1] !== base) return <Navigate to={user.home} replace />;
  const signOut = () => api('/api/auth/logout', { method: 'POST', body: {} }).finally(() => location.assign(me.demo ? '/demo' : '/login'));
  return (
    <div className="ta ta-shell">
      <aside className={`ta-side${open ? ' open' : ''}`} aria-label="Dashboard navigation">
        <div className="ta-brand"><b>TS252</b><small>{user.roleLabel.toUpperCase()}</small></div>
        {[...nav, ['profile', 'My profile'], ['notifications', 'Notifications']].map(([path, text]) => <NavLink key={path} to={`/${base}/${path}`} className={({ isActive }) => `ta-nav${isActive ? ' on' : ''}`}>{text}</NavLink>)}
      </aside>
      <div className="ta-main">
        <header className="ta-top">
          <button className="ta-btn ghost ta-menu" onClick={() => setOpen(!open)} aria-expanded={open}>Menu</button>
          <span className="clock">New York · {nyTime()}</span>
          <span className="ta-user"><Bell base={base} />{me.demo && <Link className="ta-btn ghost" to="/demo">Demo</Link>}<span className="ta-name">{user.name}</span><button className="ta-btn ghost" onClick={signOut}>Sign out</button></span>
        </header>
        <Routes>
          {nav.map(([path, , el]) => <Route key={path} path={path} element={<div key={path}>{el(user)}</div>} />)}
          <Route path="profile" element={<Profile user={user} onChanged={load} onSignedOut={() => location.assign('/login')} />} />
          <Route path="notifications" element={<Notifications />} />
          <Route path="*" element={<Navigate to={user.home} replace />} />
        </Routes>
      </div>
    </div>
  );
}
export const PORTAL_PATHS = ['vip', 'corporate', 'corporate-member', 'member', 'management', 'sales', 'waiter', 'concierge', 'host', 'marketing', 'finance', 'kitchen'];
