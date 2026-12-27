import crypto from 'node:crypto';

// ---- passwords: scrypt, per-user salt. Nothing readable is ever stored. ----
export function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  const key = crypto.scryptSync(pw, salt, 64, { N: 16384, r: 8, p: 1 });
  return `scrypt$${salt.toString('base64')}$${key.toString('base64')}`;
}
export function verifyPassword(pw, stored) {
  const [alg, s, k] = String(stored).split('$');
  if (alg !== 'scrypt') return false;
  const key = crypto.scryptSync(pw, Buffer.from(s, 'base64'), 64, { N: 16384, r: 8, p: 1 });
  const want = Buffer.from(k, 'base64');
  return want.length === key.length && crypto.timingSafeEqual(key, want);
}
export const newToken = () => crypto.randomBytes(32).toString('base64url');
export const sha256 = (v) => crypto.createHash('sha256').update(v).digest('hex');
export const uuid = () => crypto.randomUUID();
export const nowIso = () => new Date().toISOString();

// ---- RBAC. Enforced in the API layer on every admin call. ----
export const ROLES = {
  super_admin: { label: 'Super Admin', perms: ['*'] },
  owner: { label: 'Owner / Director', perms: ['management.view', 'approvals.decide', 'menu.manage', 'sales.manage', 'journey.use', 'service.use', 'concierge.use', 'media.manage', 'finance.refund', 'finance.request', 'booking.configure', 'cards.view', 'cards.manage', 'cards.import', 'reports.view', 'planner.view', 'planner.edit', 'settings.view', 'settings.edit', 'integrations.view', 'seating.view', 'seating.edit', 'dashboard.view', 'registrations.view', 'registrations.edit', 'registrations.export', 'site.view', 'site.configure', 'site.publish', 'audit.view', 'enquiries.view', 'enquiries.edit', 'finance.view', 'reservations.view', 'reservations.create', 'reservations.edit', 'reservations.checkin', 'venue.configure', 'vip.view', 'vip.edit', 'corporate.view', 'corporate.edit', 'corporate.payment', 'coins.view', 'coins.verify', 'coins.manage', 'coins.credit', 'coins.redeem', 'coins.export', 'comms.view', 'comms.edit', 'comms.approve', 'comms.send', 'comms.suppress', 'waitlist.view', 'waitlist.decide', 'invitations.issue', 'access.configure', 'marketing.view', 'marketing.edit'] },
  corporate_manager: { label: 'Corporate Manager', perms: ['sales.manage', 'dashboard.view', 'registrations.view', 'vip.view', 'corporate.view', 'corporate.edit', 'coins.view', 'coins.verify', 'coins.manage', 'reservations.view', 'reservations.create'] },
  reservation_manager: { label: 'Reservation Manager', perms: ['concierge.use', 'booking.configure', 'cards.view', 'corporate.view', 'reports.view', 'planner.view', 'seating.view', 'seating.edit', 'dashboard.view', 'registrations.view', 'reservations.view', 'reservations.create', 'reservations.edit', 'reservations.checkin', 'venue.configure', 'vip.view', 'coins.view', 'coins.verify', 'coins.redeem', 'waitlist.view', 'waitlist.decide', 'invitations.issue', 'access.configure'] },
  membership_manager: { label: 'Membership Manager', perms: ['dashboard.view', 'registrations.view', 'reservations.view', 'corporate.view', 'corporate.edit', 'vip.view', 'vip.edit', 'cards.view', 'cards.manage', 'cards.import'] },
  marketing_manager: { label: 'Marketing Team', perms: ['media.manage', 'marketing.use', 'cards.view', 'corporate.view', 'reports.view', 'planner.view', 'planner.edit', 'dashboard.view', 'registrations.view', 'registrations.edit', 'registrations.export', 'site.view', 'enquiries.view', 'enquiries.edit', 'reservations.view', 'comms.view', 'comms.edit', 'comms.send', 'comms.suppress', 'waitlist.view', 'marketing.view', 'marketing.edit'] },
  content_editor: { label: 'Content Editor', perms: ['dashboard.view', 'site.view', 'site.configure'] },
  concierge: { label: 'Reception Team', perms: ['concierge.use', 'cards.view', 'seating.view', 'seating.edit', 'dashboard.view', 'registrations.view', 'reservations.view', 'reservations.create', 'reservations.checkin', 'vip.view', 'coins.verify', 'coins.redeem'] },
  finance_manager: { label: 'Finance Manager', perms: ['approvals.decide', 'finance.request', 'sales.manage', 'reports.view', 'dashboard.view', 'finance.view', 'finance.refund', 'corporate.view', 'corporate.payment', 'coins.view', 'coins.credit', 'coins.export'] },
  salesperson: { label: 'Salesperson', perms: ['sales.use'] },
  waiter: { label: 'Waiter', perms: ['service.use'] },
  experience_host: { label: 'Experience Host', perms: ['journey.use'] },
  kitchen: { label: 'Kitchen', perms: ['kitchen.use'] },
  readonly_analyst: { label: 'Read-only Analyst', perms: ['reports.view', 'planner.view', 'seating.view', 'dashboard.view', 'registrations.view', 'site.view', 'reservations.view', 'vip.view', 'corporate.view', 'coins.view', 'marketing.view'] },
};
export const ALL_PERMS = [...new Set(Object.values(ROLES).flatMap((r) => r.perms).filter((p) => p !== '*')), 'staff.manage'];
export const can = (role, perm) => { const p = ROLES[role]?.perms || []; return p.includes('*') || p.includes(perm); };

// ---- in-memory sliding-window rate limiter (per key) ----
export function makeLimiter(max, windowMs) {
  const hits = new Map();
  return (key) => {
    const now = Date.now();
    const arr = (hits.get(key) || []).filter((t) => now - t < windowMs);
    if (arr.length >= max) { hits.set(key, arr); return false; }
    arr.push(now); hits.set(key, arr);
    if (hits.size > 5000) for (const [k, v] of hits) if (!v.some((t) => now - t < windowMs)) hits.delete(k);
    return true;
  };
}
