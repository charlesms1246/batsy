import { useState } from 'react';
import { call, download, money } from './api.js';
import { Btn, Freshness, Lozenge, Msg, Progress, Spin, useFreshIndex, useLoad } from './ui.jsx';

export default function Ledger() {
  const idx = useFreshIndex({ recompute: true });
  const [tab, setTab] = useState('ledger');
  return (
    <div className="page">
      <div className="row"><h1 className="grow">Partner ledger</h1><Btn onClick={idx.refresh} disabled={idx.progress != null}>Refresh</Btn></div>
      <div className="gap"><Freshness status={idx.status} /></div>
      {idx.progress != null && <div className="gap"><Progress value={idx.progress} thin /></div>}
      <Msg tone="warn">{idx.error}</Msg>
      {idx.ready && <>
        <div className="tabs" role="tablist">{[['ledger', 'Ledger'], ['score', 'Scorecard']].map(([k, l]) => <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{l}</button>)}</div>
        {tab === 'ledger' ? <Body stamp={idx.status} /> : <Scorecard stamp={idx.status} />}
      </>}
    </div>
  );
}

const QUEUE = [
  ['pending', 'Pending', 'warn'],
  ['waitingOnAe', 'Waiting on AE', 'warn'],
  ['partnerConflicts', 'Partner conflicts', 'bad'],
  ['protected', 'Protected', 'ok'],
  ['expiringIn14Days', 'Expiring in 14 d', 'warn'],
  ['creditLines', 'Credit lines', ''],
];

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
  const lines = (d.lines || []).filter((l) => !cur || l.period === cur);
  const top = Math.max(1, ...shown.map((r) => r.total));
  const currencies = [...new Set(shown.map((r) => r.currency || 'USD'))];

  const run = (name, fn, after) => async () => {
    setBusy(name); setErr('');
    try { after(await call(fn, { period: cur })); } catch (e) { setErr(e.message); } finally { setBusy(''); }
  };

  return <>
    {d.queue && <div className="grid">
      {QUEUE.map(([k, l, tone]) => {
        const n = d.queue[k] ?? 0;
        return <div className="card" key={k} style={{ marginTop: 0 }}><div className={`stat ${n ? '' : 'zero'}`}>{n}</div><div className="small sub">{tone && n > 0 && <span className={`dot ${tone}`} />}{l}</div></div>;
      })}
    </div>}

    <div className="row" style={{ marginTop: 32, marginBottom: 12 }}>
      <h2 className="grow" style={{ margin: 0 }}>Credits</h2>
      <select aria-label="Period" style={{ width: 'auto' }} value={cur} onChange={(e) => { setPeriod(e.target.value); setReplay(null); }}>
        {periods.length ? periods.map((p) => <option key={p}>{p}</option>) : <option>—</option>}
      </select>
    </div>
    {shown.length ? <table>
      <thead><tr><th>Partner</th><th style={{ width: '35%' }} /><th className="num">Sourced</th><th className="num">Influenced</th><th className="num">Total</th></tr></thead>
      <tbody>{shown.map((r) => <tr key={`${r.partner}|${r.currency}`}><td>{r.partnerName || r.partner}</td><td><Progress value={(r.total / top) * 100} thin /></td>
        <td className="num">{money(r.sourced)}</td><td className="num">{money(r.influenced)}</td><td className="num"><strong>{money(r.total)}</strong> <span className="sub small">{r.currency}</span></td></tr>)}</tbody>
      {currencies.length === 1 && shown.length > 1 && <tfoot><tr><td colSpan="2">Total</td><td className="num">{money(shown.reduce((a, r) => a + r.sourced, 0))}</td><td className="num">{money(shown.reduce((a, r) => a + r.influenced, 0))}</td><td className="num">{money(shown.reduce((a, r) => a + r.total, 0))} <span className="sub small">{currencies[0]}</span></td></tr></tfoot>}
    </table> : <div className="sub">No credits in {cur || 'this period'} yet.</div>}

    {lines.length > 0 && <>
      <h2>Lines</h2>
      <table><thead><tr><th>Request</th><th>Partner</th><th>Closed</th><th>Type</th><th className="num">Deal</th><th className="num">Rate</th><th className="num">Credit</th></tr></thead>
        <tbody>{lines.map((l, i) => <tr key={l.id ?? i}>
          <td>{l.regKey}{l.reversalOf != null && <> <Lozenge tone="bad">Reversal</Lozenge></>}</td><td>{l.partnerName}</td><td className="sub">{l.closeDate}</td>
          <td><Lozenge tone={l.creditType === 'sourced' ? 'info' : ''}>{l.creditType === 'sourced' ? 'Sourced' : 'Co-sell'}</Lozenge></td>
          <td className="num">{money(l.amount)}{l.amountSource === 'estimate' && <> <span title="CRM amount not readable; band midpoint used"><Lozenge tone="warn">est.</Lozenge></span></>}</td>
          <td className="num sub">{l.rate != null ? `${Math.round(l.rate * 1000) / 10}%` : ''}</td><td className="num"><strong>{money(l.credit)}</strong></td></tr>)}</tbody></table>
    </>}

    <div className="row" style={{ marginTop: 24 }}>
      <Btn disabled={!!busy || !cur} onClick={run('pay', 'export.payout', download)}>{busy === 'pay' ? 'Preparing…' : 'Payout CSV'}</Btn>
      <Btn disabled={!!busy || !cur} onClick={run('att', 'export.attribution', download)}>{busy === 'att' ? 'Preparing…' : 'Attribution CSV'}</Btn>
      <Btn disabled={!!busy || !cur} onClick={run('rep', 'ledger.replay', setReplay)} title="Recompute the period from stored deal reads and compare">{busy === 'rep' ? 'Checking…' : 'Verify period'}</Btn>
      {replay && <Lozenge tone={replay.differenceCount ? 'bad' : 'ok'}>{replay.differenceCount ? `${replay.differenceCount} difference${replay.differenceCount === 1 ? '' : 's'}` : `All ${replay.linesChecked} lines match`}</Lozenge>}
    </div>
    <Msg tone="bad">{err}</Msg>
  </>;
}

function Scorecard({ stamp }) {
  const { data, error, loading } = useLoad(() => call('ledger.scorecard'), [stamp?.refreshedAt]);
  if (loading && !data) return <Spin />;
  if (error) return <Msg tone="bad">{error}</Msg>;
  const rows = data?.partners || [];
  if (!rows.length) return <div className="sub">No partner activity yet.</div>;
  return <table><thead><tr><th>Partner</th><th className="num">Registered</th><th className="num">Accepted</th><th className="num">Rejected</th><th className="num">Won</th><th style={{ width: '18%' }}>Win rate</th><th className="num">Credit</th><th className="num">Avg cycle</th></tr></thead>
    <tbody>{rows.map((p) => <tr key={p.partnerId}><td>{p.name}</td><td className="num">{p.registrations}</td><td className="num">{p.accepted}</td><td className="num">{p.rejected}</td><td className="num">{p.won}</td>
      <td><div className="row" style={{ flexWrap: 'nowrap' }}><div className="grow"><Progress value={p.winRate ?? 0} tone="ok" thin /></div><span className="small">{p.winRate ?? 0}%</span></div></td>
      <td className="num">{money((p.sourced || 0) + (p.influenced || 0))}</td><td className="num">{p.avgCycleDays != null ? `${p.avgCycleDays} d` : '—'}</td></tr>)}</tbody></table>;
}
