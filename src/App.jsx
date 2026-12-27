import { lazy, Suspense } from 'react';
import { useEffect } from 'react';
import { Routes, Route, Navigate, useLocation } from 'react-router-dom';
import { track } from './lib/track.js';
import Entrance from './pages/Entrance.jsx';
import Register from './pages/Register.jsx';
import VipActivate from './pages/VipActivate.jsx';
import Unsubscribe from './pages/Unsubscribe.jsx';
import RequestInvitation from './pages/RequestInvitation.jsx';
import Invite from './pages/Invite.jsx';
import { Signup } from './pages/MemberAuth.jsx';
import { SignIn, ResetPassword } from './pages/SignIn.jsx';
import CardAccess from './pages/CardAccess.jsx';
import Book from './pages/Book.jsx';
const Admin = lazy(() => import('./admin/AdminApp.jsx'));
const Portal = lazy(() => import('./portal/PortalApp.jsx'));
// Excluded from production builds: the import is dropped when DEV is false.
const Demo = import.meta.env.DEV ? lazy(() => import('./pages/Demo.jsx')) : null;
const PORTALS = ['vip', 'corporate', 'corporate-member', 'member', 'management', 'sales', 'waiter', 'concierge', 'host', 'marketing', 'finance', 'kitchen'];

// Lazy so the entrance's loading task (import of Home) is a real, measurable download.
const Home = lazy(() => import('./pages/Home.jsx'));

export default function App() {
  const { pathname } = useLocation();
  useEffect(() => { if (!['admin', ...PORTALS].includes(pathname.split('/')[1]) && pathname !== '/reset') track('page_view'); }, [pathname]);
  return (
    <Suspense fallback={<div style={{ minHeight: '100svh', background: '#080808' }} />}>
      <Routes>
        <Route path="/" element={<Entrance />} />
        <Route path="/home" element={<Home />} />
        <Route path="/register" element={<Register />} />
        <Route path="/request-invitation" element={<RequestInvitation />} />
        <Route path="/invite" element={<Invite />} />
        <Route path="/login" element={<SignIn />} />
        <Route path="/reset" element={<ResetPassword />} />
        {Demo && <Route path="/demo" element={<Demo />} />}
        {PORTALS.map((b) => <Route key={b} path={`/${b}/*`} element={<Portal />} />)}
        <Route path="/signup" element={<Signup />} />
        <Route path="/account" element={<Navigate to="/member/dashboard" replace />} />
        <Route path="/members" element={<CardAccess />} />
        <Route path="/book" element={<Book />} />
        <Route path="/unsubscribe" element={<Unsubscribe />} />
        <Route path="/vip/activate" element={<VipActivate />} />
        <Route path="/admin/*" element={<Admin />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Suspense>
  );
}
