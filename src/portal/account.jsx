import { useState } from 'react';
import { useData, useAction, Page, Card, Table, Form, Qr, day } from './ui.jsx';
import { label, fmtDate } from '../admin/api.js';

export function Profile({ user, onSignedOut, onChanged }) {
  const consent = useData('/api/auth/consent');
  const act = useData('/api/auth/activity');
  const { run, note } = useAction(onChanged);
  const [mfa, setMfa] = useState(null);
  return (
    <Page title="My profile" sub={`${user.email} · ${user.roleLabel}`} data={consent.data} err={consent.err}>{() => <>
      {note}
      <div className="ta-grid half">
        <Card title="Details">
          <Form initial={user} fields={[['name', 'Name', 'text', null, true], ['phone', 'Phone'], ...(user.kind === 'member' ? [['preferences', 'Hospitality and dietary preferences', 'textarea'], ['marketing', 'Marketing email', 'select', [['yes', 'Yes, send me news'], ['no', 'No']]]] : [])]}
            onSubmit={async (v) => { await run('/api/auth/profile', { ...v, marketing_consent: v.marketing ? v.marketing === 'yes' : undefined }, { method: 'PATCH' }); return false; }} />
          {user.kind === 'member' && <p className="ta-sub">Marketing email is currently {consent.data.marketing_consent ? 'on' : 'off'}.</p>}
        </Card>
        <Card title="Password">
          <Form fields={[['current', 'Current password', 'password', null, true], ['next', 'New password (10+ characters)', 'password', null, true]]} submit="Change password"
            onSubmit={async (v) => { if (await run('/api/auth/password', v)) onSignedOut(); }} />
        </Card>
        <Card title="Two-step sign-in">
          {user.mfa ? <Form fields={[['password', 'Password', 'password', null, true]]} submit="Turn off" onSubmit={async (v) => { if (await run('/api/auth/mfa/disable', v)) onChanged(); }} />
            : mfa ? <><Qr svg={mfa.svg} caption={`Scan with an authenticator app, or type ${mfa.secret}`} /><Form fields={[['code', '6-digit code', 'text', null, true]]} submit="Turn on" onSubmit={async (v) => { if (await run('/api/auth/mfa/enable', v)) { setMfa(null); onChanged(); } }} /></>
              : <><p className="ta-sub">Optional. Adds a code from an authenticator app when you sign in.</p><button className="ta-btn ghost" onClick={async () => setMfa(await run('/api/auth/mfa/setup', {}, { ok: 'Scan the code below.' }))}>Set up</button></>}
        </Card>
      </div>
      <Card title="Activity history"><Table rows={act.data?.rows?.slice(0, 25)} cols={[['When', (r) => fmtDate(r.at)], ['Action', (r) => label(r.action)], ['Outcome', 'outcome']]} /></Card>
    </>}</Page>
  );
}

export function Notifications() {
  const { data, err, reload } = useData('/api/auth/notifications');
  const { run } = useAction(reload);
  return (
    <Page title="Notifications" data={data} err={err} actions={<button className="ta-btn ghost" onClick={() => run('/api/auth/notifications/read')}>Mark all read</button>}>{() => <Card>
      {data.rows.length === 0 ? <p className="ta-empty">No notifications.</p> : data.rows.map((n) => <div key={n.id} className="ta-row" style={{ display: 'block', opacity: n.read_at ? 0.55 : 1 }}><b>{n.title}</b><div className="ta-sub">{n.body}</div><small className="ta-sub">{day('at')(n)}</small></div>)}
    </Card>}</Page>
  );
}
