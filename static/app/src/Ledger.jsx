import { useState } from 'react';
import { call, download, money } from './api.js';
import { Btn, Freshness, Lozenge, Msg, Progress, Spin, useFreshIndex, useLoad } from './ui.jsx';

export default function Ledger() {
  const idx = useFreshIndex({ recompute: true });
  const [tab, setTab] = useState('ledger');
  return (
    <div className="page">
      <div className="row"><h1 className="grow">Partner ledger</h1><Btn onClick={idx.refresh} disabled={idx.progress != null}>Refresh now</Btn></div>
      <Freshness status={idx.status} />
      {idx.progress != null && <div className="gap"><div className="small sub">Refreshing the CRM index…</div><Progress value={idx.progress} /></div>}
      <Msg tone="bad">{idx.error}</Msg>
      {idx.ready && <>
        <div className="tabs" role="tablist">{[['ledger', 'Ledger'], ['score', 'Scorecard']].map(([k, l]) => <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{l}</button>)}</div>
        {tab === 'ledger' ? <Body stamp={idx.status} /> : <Scorecard stamp={idx.status} />}
      </>}
    </div>
  );
}

function Body({ stamp }) {
  const [period, setPeriod] = useState('');
  const { data, error, loading } = useLoad(() => call('ledger.get', period ? { period } : {}), [stamp?.refreshedAt, period]);
  const [busy, setBusy] = useState('');
  const [replay, setReplay] = useState(null);
  const [err, setErr] = useState('');
  if (loading && !data) return <div className="gap"><Spin /></div>;
  if (error) return <Msg tone="bad">{error}</Msg>;
  const d = data || {};
  const periods = d.periods || [];
  const cur = period || periods[0] || '';
  const shown = (d.credits || []).filter((r) => !cur || r.period === cur);
  const lines = d.lines || [];
  const sum = (k) => shown.reduce((a, r) => a + (r[k] || 0), 0);
  const cur$ = shown[0]?.currency || '';

  const run = (name, fn, after) => async () => {
    setBusy(name); setErr('');
    try { after(await call(fn, { period: cur })); } catch (e) { setErr(e.message); } finally { setBusy(''); }
  };
  const QUEUE = { pending: 'Pending', waitingOnAe: 'Waiting on AE', partnerConflicts: 'Partner conflicts', protected: 'Protected', expiringIn14Days: 'Expiring in 14 days', creditLines: 'Credit lines' };

  return <>
    {d.queue && <div className="grid gap">
      {Object.entries(QUEUE).map(([k, l]) => <div className="card" key={k}><div className="stat">{d.queue[k] ?? 0}</div><div className="sub small">{l}</div></div>)}
    </div>}
    <h2>Credits by partner</h2>
    <div className="row">
      <label htmlFor="per" style={{ margin: 0 }}>Period</label>
      <select id="per" style={{ width: 'auto' }} value={cur} onChange={(e) => { setPeriod(e.target.value); setReplay(null); }}>
        {periods.length ? periods.map((p) => <option key={p}>{p}</option>) : <option>—</option>}
      </select>
    </div>
    <table className="gap"><thead><tr><th>Partner</th><th className="num">Sourced</th><th className="num">Influenced</th><th className="num">Total</th></tr></thead>
      <tbody>
        {shown.map((r) => <tr key={r.partner}><td>{r.partnerName || r.partner}</td><td className="num">{money(r.sourced)}</td><td className="num">{money(r.influenced)}</td><td className="num">{money(r.total)}</td></tr>)}
        {!shown.length && <tr><td colSpan="4" className="sub">No credit lines in this period yet. They appear when a protected deal closes won.</td></tr>}
      </tbody>
      {shown.length > 0 && <tfoot><tr><td>Total {cur$}</td><td className="num">{money(sum('sourced'))}</td><td className="num">{money(sum('influenced'))}</td><td className="num">{money(sum('total'))}</td></tr></tfoot>}
    </table>
    <Freshness status={stamp} />
    {lines.length > 0 && <>
      <h2>Credit lines</h2>
      <table><thead><tr><th>Request</th><th>Partner</th><th>Closed</th><th className="num">Deal amount</th><th>Type</th><th className="num">Rate</th><th className="num">Credit</th></tr></thead>
        <tbody>{lines.map((l, i) => <tr key={l.id ?? i}><td>{l.regKey}{l.reversalOf != null && <> <Lozenge tone="bad">reversal</Lozenge></>}</td><td>{l.partnerName}</td><td>{l.closeDate}</td>
          <td className="num">{money(l.amount)} {l.currency} <Lozenge tone={l.amountSource === 'estimate' ? 'warn' : ''}>{l.amountSource || 'graph'}</Lozenge></td>
          <td>{l.creditType}</td><td className="num">{l.rate != null ? `${Math.round(l.rate * 1000) / 10}%` : ''}</td><td className="num">{money(l.credit)}</td></tr>)}</tbody></table>
      {lines.some((l) => l.amountSource === 'estimate') && <div className="small sub gap">Estimate: the graph read does not expose the amount, so the amount band midpoint is used.</div>}
    </>}
    <h2>Exports</h2>
    <div className="row">
      <Btn disabled={!!busy || !cur} onClick={run('pay', 'export.payout', download)}>{busy === 'pay' ? 'Preparing…' : 'Payout CSV'}</Btn>
      <Btn disabled={!!busy || !cur} onClick={run('att', 'export.attribution', download)}>{busy === 'att' ? 'Preparing…' : 'Attribution CSV'}</Btn>
      <Btn disabled={!!busy || !cur} onClick={run('rep', 'ledger.replay', setReplay)}>{busy === 'rep' ? 'Replaying…' : 'Replay period'}</Btn>
    </div>
    {replay && <Msg tone={replay.differenceCount ? 'bad' : 'ok'}>
      Replay of {cur}: <strong>{replay.differenceCount} difference{replay.differenceCount === 1 ? '' : 's'}</strong> over {replay.linesChecked} line{replay.linesChecked === 1 ? '' : 's'}.
    </Msg>}
    <Msg tone="bad">{err}</Msg>
  </>;
}

const pct = (v) => (v == null ? '—' : `${v}%`);
function Scorecard({ stamp }) {
  const { data, error, loading } = useLoad(() => call('ledger.scorecard'), [stamp?.refreshedAt]);
  if (loading && !data) return <Spin />;
  if (error) return <Msg tone="bad">{error}</Msg>;
  const rows = data?.partners || [];
  return <>
    <table><thead><tr><th>Partner</th><th className="num">Registered</th><th className="num">Accepted</th><th className="num">Rejected</th><th className="num">Won</th><th className="num">Win rate</th><th className="num">Sourced</th><th className="num">Influenced</th><th className="num">Avg cycle (days)</th></tr></thead>
      <tbody>{rows.map((p) => <tr key={p.partnerId}><td>{p.name}</td><td className="num">{p.registrations}</td><td className="num">{p.accepted}</td><td className="num">{p.rejected}</td><td className="num">{p.won}</td><td className="num">{pct(p.winRate)}</td><td className="num">{money(p.sourced)}</td><td className="num">{money(p.influenced)}</td><td className="num">{p.avgCycleDays ?? '—'}</td></tr>)}
        {!rows.length && <tr><td colSpan="9" className="sub">No partner activity yet.</td></tr>}</tbody></table>
    <Freshness status={stamp} />
  </>;
}
