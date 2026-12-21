import { useState } from 'react';
import { call, download, money } from './api.js';
import { Btn, Freshness, Msg, Progress, Spin, useFreshIndex, useLoad } from './ui.jsx';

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
  const { data, error, loading } = useLoad(() => call('ledger.get'), [stamp?.refreshedAt]);
  const [busy, setBusy] = useState('');
  const [replay, setReplay] = useState(null);
  const [period, setPeriod] = useState('');
  const [err, setErr] = useState('');
  if (loading && !data) return <div className="gap"><Spin /></div>;
  if (error) return <Msg tone="bad">{error}</Msg>;
  const d = data || {};
  const rows = d.credits || [];
  const periods = [...new Set(rows.map((r) => r.period))].sort().reverse();
  const cur = period || periods[0] || '';
  const shown = rows.filter((r) => r.period === cur);
  const sum = (k) => shown.reduce((a, r) => a + (r[k] || 0), 0);

  const run = (name, fn, after) => async () => {
    setBusy(name); setErr('');
    try { after(await call(fn, { period: cur })); } catch (e) { setErr(e.message); } finally { setBusy(''); }
  };

  return <>
    {d.queue && <div className="grid gap">
      {Object.entries(d.queue).map(([k, v]) => <div className="card" key={k}><div className="stat">{v}</div><div className="sub small">{k.replace(/([A-Z])/g, ' $1').toLowerCase()}</div></div>)}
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
        {shown.map((r) => <tr key={r.partner}><td>{r.partnerName || r.partner}</td><td className="num">{money(r.sourced)}</td><td className="num">{money(r.influenced)}</td><td className="num">{money((r.sourced || 0) + (r.influenced || 0))}</td></tr>)}
        {!shown.length && <tr><td colSpan="4" className="sub">No credit lines in this period yet. They appear when a protected deal closes won.</td></tr>}
      </tbody>
      {shown.length > 0 && <tfoot><tr><td>Total</td><td className="num">{money(sum('sourced'))}</td><td className="num">{money(sum('influenced'))}</td><td className="num">{money(sum('sourced') + sum('influenced'))}</td></tr></tfoot>}
    </table>
    <Freshness status={stamp} />
    <h2>Exports</h2>
    <div className="row">
      <Btn disabled={!!busy || !cur} onClick={run('pay', 'export.payout', download)}>{busy === 'pay' ? 'Preparing…' : 'Payout CSV'}</Btn>
      <Btn disabled={!!busy || !cur} onClick={run('att', 'export.attribution', download)}>{busy === 'att' ? 'Preparing…' : 'Attribution CSV'}</Btn>
      <Btn disabled={!!busy || !cur} onClick={run('rep', 'ledger.replay', setReplay)}>{busy === 'rep' ? 'Replaying…' : 'Replay period'}</Btn>
    </div>
    {replay && <Msg tone={replay.differences ? 'bad' : 'ok'}>
      Replay of {cur}: <strong>{replay.differences ?? replay.differenceCount ?? 0} difference{(replay.differences ?? replay.differenceCount) === 1 ? '' : 's'}</strong>.
    </Msg>}
    <Msg tone="bad">{err}</Msg>
  </>;
}

const pct = (v) => (v == null ? '—' : `${Math.round(v * 100)}%`);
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
