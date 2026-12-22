import { useState } from 'react';
import { call, money } from './api.js';
import { Btn, Field, Lozenge, Meter, Msg, Spin, useLoad } from './ui.jsx';

const TONE = { 'Accepted and protected': 'ok', 'Under review': 'warn', 'Not accepted': 'bad', 'Closed as duplicate': 'bad' };
const MDF_TONE = { approved: 'ok', rejected: 'bad', submitted: 'warn', pending: 'warn' };
const cap = (s) => (s ? s[0].toUpperCase() + s.slice(1) : s);

export default function PortalDetail({ ctx }) {
  const issueKey = ctx.extension?.request?.key;
  const { data, error, loading, reload } = useLoad(() => call('portal.detail', { issueKey }), [issueKey]);
  if (loading && !data) return <div className="wrap"><Spin /></div>;
  if (error) return <div className="wrap"><Msg tone="bad">{error}</Msg></div>;
  const d = data || {};
  const lines = d.creditLines || [];
  return (
    <div className="wrap stack">
      <div className="row"><h3 className="grow" style={{ margin: 0 }}>Registration</h3><Lozenge tone={TONE[d.status] || ''}>{d.status || 'Received'}</Lozenge></div>
      {d.reason && <div className="sub">{d.reason}</div>}
      {d.protectedUntil && d.daysLeft != null && (
        <Meter label={`Protected until ${String(d.protectedUntil).slice(0, 10)}`} figure={`${d.daysLeft} days left`}
          value={d.windowDays ? (d.daysLeft / d.windowDays) * 100 : 100} tone={d.daysLeft <= 14 ? 'warn' : 'ok'} />
      )}
      {lines.length > 0 && <div>
        <h3>Credit</h3>
        {lines.map((l, i) => <div key={i} className="row small"><span className="grow">{l.period} · {l.kind === 'influenced' ? 'Co-sell' : 'Sourced'}</span><Lozenge tone={l.status === 'Recorded' ? 'ok' : 'bad'}>{l.status}</Lozenge></div>)}
      </div>}
      {d.mdf && <Mdf mdf={d.mdf} onSubmitted={reload} />}
    </div>
  );
}

function Mdf({ mdf, onSubmitted }) {
  const claims = mdf.claims || [];
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ activity: '', amount: '', currency: 'USD', proofText: '' });
  const [busy, setBusy] = useState(false);
  const [res, setRes] = useState(null);
  const set = (k) => (e) => setF((p) => ({ ...p, [k]: e.target.value }));
  const ok = f.activity.trim() && Number(f.amount) > 0 && f.proofText.trim();
  const approved = claims.filter((c) => c.status === 'approved').reduce((s, c) => s + c.amount, 0);
  const submit = async () => {
    setBusy(true); setRes(null);
    try {
      const r = await call('mdf.submit', { activity: f.activity.trim(), amount: Number(f.amount), currency: f.currency.trim().toUpperCase(), proofText: f.proofText.trim() });
      setRes({ tone: 'ok', text: `${r.claimKey} submitted.` });
      setF({ activity: '', amount: '', currency: f.currency, proofText: '' }); setOpen(false); onSubmitted();
    } catch (e) { setRes({ tone: 'bad', text: e.message }); } finally { setBusy(false); }
  };
  return <div>
    <div className="row"><h3 className="grow" style={{ margin: 0 }}>Marketing funds</h3>{!open && <Btn small onClick={() => setOpen(true)}>New claim</Btn>}</div>
    {mdf.budget != null && <div className="gap"><Meter label={`${mdf.period} budget`} figure={`${money(approved)} of ${money(mdf.budget)}`} value={mdf.budget ? (approved / mdf.budget) * 100 : 0} tone={approved > mdf.budget ? 'bad' : ''} /></div>}
    {claims.length > 0 && <table className="gap small"><tbody>{claims.map((c) => <tr key={c.claimKey}><td>{c.claimKey}</td><td>{c.activity}</td><td className="num">{money(c.amount)} {c.currency}</td><td className="right"><Lozenge tone={MDF_TONE[c.status] || ''}>{cap(c.status)}</Lozenge></td></tr>)}</tbody></table>}
    <Msg tone={res?.tone}>{res?.text}</Msg>
    {open && <div className="card">
      <Field label="Activity" id="ma"><input id="ma" value={f.activity} onChange={set('activity')} /></Field>
      <div className="row"><div className="grow"><Field label="Amount" id="mm"><input id="mm" type="number" min="0" value={f.amount} onChange={set('amount')} /></Field></div>
        <div style={{ width: 90 }}><Field label="Currency" id="mc"><input id="mc" maxLength={3} value={f.currency} onChange={set('currency')} /></Field></div></div>
      <Field label="Proof of spend" id="mp"><textarea id="mp" rows={3} placeholder="Invoice number or link" value={f.proofText} onChange={set('proofText')} /></Field>
      <div className="row gap"><Btn kind="primary" disabled={!ok || busy} onClick={submit}>{busy ? 'Submitting…' : 'Submit'}</Btn><Btn onClick={() => setOpen(false)}>Cancel</Btn></div>
    </div>}
  </div>;
}
