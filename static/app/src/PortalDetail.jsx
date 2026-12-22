import { useState } from 'react';
import { call, fmtDate, money } from './api.js';
import { Btn, Field, Lozenge, Msg, Spin, useLoad } from './ui.jsx';

const TONE = { 'Accepted and protected': 'ok', 'Under review': 'info', 'Not accepted': 'bad', 'Closed as duplicate': 'bad' };
const MDF_TONE = { approved: 'ok', rejected: 'bad', pending: 'warn' };
const daysLeft = (until) => Math.max(0, Math.ceil((new Date(until) - Date.now()) / 864e5));

export default function PortalDetail({ ctx }) {
  const issueKey = ctx.extension?.request?.key;
  const { data, error, loading, reload } = useLoad(() => call('portal.detail', { issueKey }), [issueKey]);
  if (loading && !data) return <div className="wrap"><Spin /></div>;
  if (error) return <div className="wrap"><Msg tone="bad">{error}</Msg></div>;
  const d = data || {};
  const lines = d.creditLines || [];
  const amounts = lines.some((l) => l.amount != null);
  const left = d.daysLeft ?? (d.protectedUntil ? daysLeft(d.protectedUntil) : null);
  return (
    <div className="wrap">
      <div className="row"><h3>Registration status</h3><Lozenge tone={TONE[d.status] || ''}>{d.status || 'Received'}</Lozenge></div>
      {d.reason && <p>{d.reason}</p>}
      {left != null && d.protectedUntil && (
        <Msg tone="ok"><strong>Protected for {left} more day{left === 1 ? '' : 's'}</strong>, until {fmtDate(d.protectedUntil).split(',')[0]}.</Msg>
      )}
      {lines.length > 0 && <>
        <h3 className="gap">Your credit</h3>
        <table><thead><tr><th>Period</th><th>Type</th>{amounts && <th className="num">Amount</th>}</tr></thead>
          <tbody>{lines.map((l, i) => <tr key={l.id || i}><td>{l.period}</td><td>{l.kind || l.type}</td>{amounts && <td className="num">{money(l.amount)} {l.currency || ''}</td>}</tr>)}</tbody></table>
      </>}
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
  const submit = async () => {
    setBusy(true); setRes(null);
    try {
      const r = await call('mdf.submit', { activity: f.activity.trim(), amount: Number(f.amount), currency: f.currency.trim().toUpperCase(), proofText: f.proofText.trim() });
      setRes({ tone: 'ok', text: `Claim ${r.claimKey} submitted.` });
      setF({ activity: '', amount: '', currency: f.currency, proofText: '' }); setOpen(false); onSubmitted();
    } catch (e) { setRes({ tone: 'bad', text: e.message }); } finally { setBusy(false); }
  };
  return <>
    <div className="row gap"><h3 className="grow">Marketing funds (MDF)</h3>
      {mdf.budget != null && <span className="sub small">{mdf.period ? `${mdf.period} budget: ` : 'Budget: '}{money(mdf.budget)}</span>}</div>
    {claims.length > 0 && <table><thead><tr><th>Claim</th><th>Activity</th><th className="num">Amount</th><th>Status</th></tr></thead>
      <tbody>{claims.map((c) => <tr key={c.claimKey}><td>{c.claimKey}</td><td>{c.activity}</td><td className="num">{money(c.amount)} {c.currency}</td><td><Lozenge tone={MDF_TONE[c.status] || ''}>{c.status}</Lozenge></td></tr>)}</tbody></table>}
    {!claims.length && <div className="sub">No claims yet.</div>}
    <Msg tone={res?.tone}>{res?.text}</Msg>
    {!open ? <div className="gap"><Btn onClick={() => setOpen(true)}>Submit MDF claim</Btn></div> : <div className="card">
      <Field label="Activity *" id="ma"><input id="ma" value={f.activity} onChange={set('activity')} /></Field>
      <div className="row"><div className="grow"><Field label="Amount *" id="mm"><input id="mm" type="number" min="0" value={f.amount} onChange={set('amount')} /></Field></div>
        <div style={{ width: 90 }}><Field label="Currency" id="mc"><input id="mc" maxLength={3} value={f.currency} onChange={set('currency')} /></Field></div></div>
      <Field label="Proof of spend (invoice or link text) *" id="mp"><textarea id="mp" rows={3} value={f.proofText} onChange={set('proofText')} /></Field>
      <div className="row gap"><Btn kind="primary" disabled={!ok || busy} onClick={submit}>{busy ? 'Submitting…' : 'Submit claim'}</Btn><Btn onClick={() => setOpen(false)}>Cancel</Btn></div>
    </div>}
  </>;
}
