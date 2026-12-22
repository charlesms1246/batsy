import { useEffect, useState } from 'react';
import { call } from './api.js';
import { Btn, Field, Lozenge, Msg, Spin, useLoad } from './ui.jsx';

const TABS = [['rules', 'Rules'], ['partners', 'Partners'], ['sources', 'Setup & demo'], ['push', 'CRM push'], ['bench', 'Benchmark'], ['health', 'Graph status'], ['mdf', 'MDF'], ['overlaps', 'Account lists'], ['verdicts', 'Verdicts'], ['partnerView', 'What partners can see']];

export default function Admin() {
  const [tab, setTab] = useState('rules');
  return (
    <div className="page">
      <h1>Programme</h1>
      <div className="tabs" role="tablist">{TABS.map(([k, l]) => <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{l}</button>)}</div>
      {tab === 'rules' && <Rules />}{tab === 'partners' && <Partners />}{tab === 'sources' && <Sources />}{tab === 'push' && <Push />}{tab === 'bench' && <Bench />}
      {tab === 'mdf' && <Mdf />}{tab === 'overlaps' && <Overlaps />}{tab === 'health' && <Health />}{tab === 'verdicts' && <Verdicts />}{tab === 'partnerView' && <PartnerView />}
    </div>
  );
}

function Saver({ onSave, children = 'Save' }) {
  const [s, set] = useState(null);
  const go = async () => { set({ tone: 'info', text: 'Saving…' }); try { await onSave(); set({ tone: 'ok', text: 'Saved.' }); } catch (e) { set({ tone: 'bad', text: e.message }); } };
  return <div className="gap"><Btn kind="primary" onClick={go}>{children}</Btn><Msg tone={s?.tone}>{s?.text}</Msg></div>;
}

const NUM = [
  ['windowDays', 'Protection window (days)', 'Changing it affects new acceptances only'],
  ['sourcedRate', 'Sourced credit rate (%)'], ['influencedRate', 'Influenced credit rate (%)'],
  ['refreshLimitMinutes', 'Refresh the CRM index after (minutes)'], ['staleLimitDays', 'Treat the index as stale after (days)'], ['decisionDays', 'Decision target (days)'],
];

// Rates are fractions in the backend (0.1) and percentages on screen (10).
const RATES = ['sourcedRate', 'influencedRate'];
const round = (n, d) => Math.round(n * 10 ** d) / 10 ** d;
const mapRates = (r, f) => ({ ...r, ...Object.fromEntries(RATES.map((k) => [k, r[k] === '' || r[k] == null ? r[k] : f(Number(r[k]))])) });
export const toPercent = (r) => mapRates(r, (v) => round(v * 100, 4));
export const toFraction = (r) => mapRates(r, (v) => round(v / 100, 6));

function Rules() {
  const { data, error, loading } = useLoad(() => call('admin.getRules'));
  const [r, setR] = useState(null);
  useEffect(() => { if (data) setR(toPercent(data)); }, [data]);
  if (loading) return <Spin />;
  if (error) return <Msg tone="bad">{error}</Msg>;
  if (!r) return null;
  const set = (k, v) => setR((p) => ({ ...p, [k]: v }));
  return <div style={{ maxWidth: 480 }}>
    {NUM.map(([k, l, hint]) => <Field key={k} label={l} id={k}><input id={k} type="number" min="0" value={r[k] ?? ''} onChange={(e) => set(k, e.target.value === '' ? '' : Number(e.target.value))} />{hint && <div className="small sub">{hint}</div>}</Field>)}
    <Field label="Expansion rule (existing customer, new deal)" id="exp">
      <select id="exp" value={r.expansionRule || 'review'} onChange={(e) => set('expansionRule', e.target.value)}><option value="accept">Accept</option><option value="reject">Reject</option><option value="review">Send to review</option></select>
    </Field>
    <label style={{ display: 'flex', gap: 8, alignItems: 'center', textTransform: 'none', fontSize: 14, color: 'var(--text)' }}>
      <input type="checkbox" checked={!!r.autoAccept} onChange={(e) => set('autoAccept', e.target.checked)} /> Auto-accept registrations with no conflict
    </label>
    <Saver onSave={async () => {
      if (RATES.some((k) => !(Number(r[k]) >= 0 && Number(r[k]) <= 100))) throw new Error('Credit rates must be between 0 and 100%.');
      setR(toPercent(await call('admin.saveRules', { rules: toFraction(r) })));
    }} />
  </div>;
}

function Partners() {
  const { data, error, loading } = useLoad(() => call('admin.partners.list'));
  const [rows, setRows] = useState(null);
  useEffect(() => { if (data) setRows(data.partners || []); }, [data]);
  if (loading) return <Spin />;
  if (error) return <Msg tone="bad">{error}</Msg>;
  if (!rows) return null;
  const orgs = data.organizations || [];
  const upd = (i, k, v) => setRows((p) => p.map((x, j) => (j === i ? { ...x, [k]: v } : x)));
  return <div>
    <p className="sub">One JSM organisation per partner. Customers in the organisation register as that partner. Leave the organisation empty and one is created when you save.</p>
    <table><thead><tr><th>Name</th><th>JSM organisation</th><th>Domain</th><th /></tr></thead>
      <tbody>{rows.map((p, i) => <tr key={p.id || i}>
        <td><input aria-label="Name" value={p.name ?? ''} onChange={(e) => upd(i, 'name', e.target.value)} />{p.agreementLabel && <div className="small sub">Agreement label: {p.agreementLabel}</div>}</td>
        <td><select aria-label="Organisation" value={p.orgId ?? ''} onChange={(e) => upd(i, 'orgId', e.target.value)}>
          <option value="">Create a new organisation</option>
          {orgs.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
          {p.orgId && !orgs.some((o) => String(o.id) === String(p.orgId)) && <option value={p.orgId}>{p.orgName || p.orgId}</option>}
        </select></td>
        <td><input aria-label="Domain" value={p.domain ?? ''} placeholder="partner.com" onChange={(e) => upd(i, 'domain', e.target.value)} /></td>
        <td><Btn small onClick={() => setRows(rows.filter((_, j) => j !== i))}>Remove</Btn></td></tr>)}</tbody></table>
    <div className="gap"><Btn onClick={() => setRows([...rows, { name: '', orgId: '', domain: '' }])}>Add partner</Btn></div>
    <Saver onSave={() => call('admin.partners.save', { partners: rows })} />
  </div>;
}

function Sources() {
  const conn = useLoad(() => call('admin.connectorStatus'));
  const [out, setOut] = useState(null);
  const [deal, setDeal] = useState('');
  const [busy, setBusy] = useState('');
  const act = (name, fn, payload) => async () => {
    setBusy(name); setOut(null);
    try {
      const r = await call(fn, payload);
      setOut({ tone: r?.ok === false ? 'warn' : 'ok', text: r?.message || 'Done.' }); conn.reload();
    } catch (e) { setOut({ tone: 'bad', text: e.message }); } finally { setBusy(''); }
  };
  const c = conn.data;
  return <div style={{ maxWidth: 680 }}>
    <h2 style={{ marginTop: 0 }}>1. Set up the portal</h2>
    <p className="sub">Finds or creates the "Register a deal" request type and wires the registration panel into it. Safe to run again.</p>
    <Btn onClick={act('setup', 'admin.setup')} disabled={!!busy}>{busy === 'setup' ? 'Setting up…' : 'Set up the request type'}</Btn>
    <h2>2. CRM connector</h2>
    {conn.loading && <Spin />}<Msg tone="bad">{conn.error}</Msg>
    {c && (c.connected
      ? <Msg tone={c.dealsReadable ? 'ok' : 'warn'}>{c.connectorName || 'Connector'} is connected. {c.dealsReadable ? 'Deals are readable from the Teamwork Graph.' : `No deals are readable yet.${c.readError ? ` (${c.readError})` : ''}`}</Msg>
      : <Msg tone="warn"><strong>{c.connectorName || 'The connector'} is not connected.</strong> {c.connectInstruction}</Msg>)}
    {c?.salesforceModeBanner && <Msg tone="warn">{c.salesforceModeBanner}</Msg>}
    <h2>3. Demo data</h2>
    <p className="sub">Seeds accounts, deals, two partner organisations, an earlier registration, Teams-shaped messages and agreements. Safe to click twice.</p>
    <Btn onClick={act('demo', 'admin.loadDemo')} disabled={!!busy}>{busy === 'demo' ? 'Loading…' : 'Load demo sources'}</Btn>
    <h2>Simulate CRM close</h2>
    <div className="row"><input style={{ width: 220 }} aria-label="Deal id" placeholder="Deal id" value={deal} onChange={(e) => setDeal(e.target.value)} />
      <Btn disabled={!deal || !!busy} onClick={act('won', 'admin.simulateClose', { dealId: deal, won: true })}>Closed won</Btn>
      <Btn disabled={!deal || !!busy} onClick={act('lost', 'admin.simulateClose', { dealId: deal, won: false })}>Closed lost</Btn></div>
    <Msg tone={out?.tone}>{out?.text}</Msg>
  </div>;
}

function Push() {
  const { data, error, loading, reload } = useLoad(() => call('admin.push'));
  const [show, setShow] = useState(false);
  const [csv, setCsv] = useState('');
  const [res, setRes] = useState(null);
  const [busy, setBusy] = useState('');
  if (loading && !data) return <Spin />;
  if (error) return <Msg tone="bad">{error}</Msg>;
  const rotate = async () => { setBusy('rot'); try { await call('admin.push.rotate'); await reload(); } catch (e) { setRes({ tone: 'bad', text: e.message }); } finally { setBusy(''); } };
  const upload = async () => {
    setBusy('csv'); setRes(null);
    try { const r = await call('admin.importCsv', { csv }); setRes({ tone: r.ok === false ? 'warn' : 'ok', text: r.message }); } catch (e) { setRes({ tone: 'bad', text: e.message }); } finally { setBusy(''); }
  };
  const secret = show ? data.secret : '•'.repeat(24);
  const curl = `curl -X POST '${data.url}' \\\n  -H '${data.header}: ${show ? data.secret : '<secret>'}' \\\n  -H 'Content-Type: application/json' \\\n  -d '{"dealId":"OPP-1","name":"Acme renewal","domain":"acme.com","stage":"Closed Won","amount":48000,"currency":"USD","closedAt":"2027-02-10"}'`;
  return <div style={{ maxWidth: 760 }}>
    <p className="sub">Any CRM can push deal changes here. Requests need the secret in the header.</p>
    <Field label="Endpoint URL" id="pu"><input id="pu" readOnly value={data.url || 'Not available until the app is deployed'} onFocus={(e) => e.target.select()} /></Field>
    <Field label={`Secret (header ${data.header})`} id="ps"><div className="row"><input id="ps" readOnly className="grow" style={{ fontFamily: 'monospace' }} value={secret} onFocus={(e) => e.target.select()} />
      <Btn onClick={() => setShow(!show)}>{show ? 'Hide' : 'Reveal'}</Btn><Btn onClick={rotate} disabled={!!busy}>Rotate</Btn></div></Field>
    <div className="small sub gap">Accepts: {(data.formats || []).join(' · ')}</div>
    <h3 className="gap">Example</h3>
    <pre className="card small" style={{ overflow: 'auto', whiteSpace: 'pre-wrap' }}>{curl}</pre>
    <h2>Import a HubSpot deal export (CSV)</h2>
    <Field label="CSV file" id="pc"><input id="pc" type="file" accept=".csv,text/csv" onChange={async (e) => setCsv(e.target.files[0] ? await e.target.files[0].text() : '')} /></Field>
    <div className="gap"><Btn kind="primary" disabled={!csv || !!busy} onClick={upload}>{busy === 'csv' ? 'Importing…' : 'Import deals'}</Btn></div>
    <Msg tone={res?.tone}>{res?.text}</Msg>
  </div>;
}

function Bench() {
  const [st, setSt] = useState(null);
  const [busy, setBusy] = useState('');
  const [msg, setMsg] = useState(null);
  const [count, setCount] = useState(1000);
  const run = async (action) => {
    setBusy(action); setMsg(null);
    try {
      const r = await call('admin.benchmark', { action, count: Number(count) });
      if (r.ok === false) setMsg({ tone: 'warn', text: r.message });
      else { if (r.message) setMsg({ tone: 'ok', text: r.message }); setSt((p) => ({ ...p, ...(action === 'time' ? { last: r } : r) })); }
    } catch (e) { setMsg({ tone: 'bad', text: e.message }); } finally { setBusy(''); }
  };
  useEffect(() => { run('status'); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const l = st?.last;
  return <div style={{ maxWidth: 640 }}>
    <p className="sub">Loads synthetic deals into the graph and times the paged refresh, to show it stays inside the resolver limit at scale.</p>
    <Field label="Deals" id="bc"><input id="bc" type="number" min="1" max="5000" style={{ width: 140 }} value={count} onChange={(e) => setCount(e.target.value)} /></Field>
    <div className="row gap">
      <Btn onClick={() => run('load')} disabled={!!busy}>{busy === 'load' ? 'Loading…' : 'Load benchmark deals'}</Btn>
      <Btn kind="primary" onClick={() => run('time')} disabled={!!busy}>{busy === 'time' ? 'Timing…' : 'Time refresh'}</Btn>
      <Btn onClick={() => run('clear')} disabled={!!busy}>{busy === 'clear' ? 'Clearing…' : 'Clear'}</Btn>
    </div>
    <Msg tone={msg?.tone}>{msg?.text}</Msg>
    {l && <div className="card"><h3>Last timing</h3>
      <table><tbody>
        <tr><td>Rows read</td><td className="num">{l.rows}</td></tr><tr><td>Pages</td><td className="num">{l.pages}</td></tr>
        <tr><td>Total</td><td className="num">{l.totalMs} ms</td></tr><tr><td>Slowest page</td><td className="num">{l.maxMs} ms</td></tr>
        {l.measuredAt && <tr><td>Measured</td><td className="num">{new Date(l.measuredAt).toLocaleString()}</td></tr>}</tbody></table></div>}
    {st && !l && <div className="sub gap">No timing yet.</div>}
  </div>;
}

function Health() {
  const { data, error, loading, reload } = useLoad(() => call('admin.graphStatus'));
  return <div>
    <div className="row"><p className="sub grow">Which Teamwork Graph queries work on this site.</p><Btn onClick={reload} disabled={loading}>Run probes</Btn></div>
    {loading && <Spin />}<Msg tone="bad">{error}</Msg>
    {data?.unavailable && <Msg tone="warn">{data.unavailable}. Every view works from the SQL index until the queries are registered.</Msg>}
    {data?.ownerPath && <Msg tone="info">Deal owner read path: <strong>{data.ownerPath}</strong>{data.ranAt ? ` · probed ${new Date(data.ranAt).toLocaleTimeString()}` : ''}</Msg>}
    {data && <table className="gap"><thead><tr><th>Query</th><th>Status</th><th className="num">Rows</th><th className="num">ms</th><th>Detail</th></tr></thead>
      <tbody>{(data.probes || []).map((p) => <tr key={p.name}><td>{p.name}</td><td><span className={`dot ${p.ok ? 'ok' : 'bad'}`} />{p.ok ? 'OK' : 'Failing'}</td><td className="num">{p.rows}</td><td className="num">{p.ms}</td><td className="sub small">{p.detail}</td></tr>)}</tbody></table>}
  </div>;
}

function Verdicts() {
  const { data, error, loading } = useLoad(() => call('admin.verdictTable'));
  if (loading) return <Spin />;
  if (error) return <Msg tone="bad">{error}</Msg>;
  const rows = data?.rows || [];
  return <div><p className="sub">The decision table in rule order; the first match wins. It covers all {data?.combinations} input combinations, each with exactly one verdict.</p>
    <table><thead><tr><th>#</th><th>Verdict</th><th>When</th><th>Action</th><th>Partner sees</th><th className="num">Cases</th></tr></thead>
      <tbody>{rows.map((r) => <tr key={r.order}><td>{r.order}</td><td><Lozenge>{r.verdict}</Lozenge></td><td>{r.condition}</td><td>{r.action}</td><td className="small">{r.partnerSees}</td><td className="num">{r.combinations}</td></tr>)}</tbody></table></div>;
}

function PartnerView() {
  const { data, error, loading } = useLoad(() => call('admin.partnerView'));
  if (loading) return <Spin />;
  if (error) return <Msg tone="bad">{error}</Msg>;
  return <div><p className="sub">These are the only things a partner can learn while registering and afterwards.</p>
    <h3>Answers while typing</h3>
    {(data?.answers || []).map((a) => <div className="card" key={a.code}><div className="small sub">{a.code}</div><div>{a.message}</div></div>)}
    <h3 className="gap">Decision messages</h3>
    {(data?.decisions || []).map((a) => <div className="card" key={a.code}><div className="small sub">{a.code}</div><div>{a.message}</div></div>)}
    {data?.never?.length > 0 && <><h3 className="gap">Never shown to partners</h3><ul>{data.never.map((n) => <li key={n}>{n}</li>)}</ul></>}</div>;
}

const TONE = { approved: 'ok', rejected: 'bad', pending: 'warn' };
function Mdf() {
  const { data, error, loading, reload } = useLoad(() => call('admin.mdf.list'));
  const [msg, setMsg] = useState(null);
  const [b, setB] = useState({ partnerId: '', period: '', budget: '' });
  const wrap = (fn, payload) => async () => { setMsg(null); try { await call(fn, payload); reload(); } catch (e) { setMsg({ tone: 'bad', text: e.message }); } };
  if (loading && !data) return <Spin />;
  if (error) return <Msg tone="bad">{error}</Msg>;
  const claims = data?.claims || [], budgets = data?.budgets || [];
  return <div>
    <h2 style={{ marginTop: 0 }}>Claims</h2>
    <table><thead><tr><th>Claim</th><th>Partner</th><th>Activity</th><th className="num">Amount</th><th>Proof</th><th>Status</th><th /></tr></thead>
      <tbody>{claims.map((c) => <tr key={c.claimKey}><td>{c.claimKey}</td><td>{c.partnerName || c.partnerId}</td><td>{c.activity}</td><td className="num">{c.amount} {c.currency}</td><td className="small sub">{c.proofText}</td>
        <td><Lozenge tone={TONE[c.status] || ''}>{c.status}</Lozenge></td>
        <td className="right">{c.status === 'pending' && <div className="row"><Btn small kind="primary" onClick={wrap('admin.mdf.decide', { claimKey: c.claimKey, status: 'approved' })}>Approve</Btn><Btn small kind="danger" onClick={wrap('admin.mdf.decide', { claimKey: c.claimKey, status: 'rejected' })}>Reject</Btn></div>}</td></tr>)}
        {!claims.length && <tr><td colSpan="7" className="sub">No claims.</td></tr>}</tbody></table>
    <Msg tone={msg?.tone}>{msg?.text}</Msg>
    <h2>Budgets</h2>
    <table><thead><tr><th>Partner</th><th>Period</th><th className="num">Budget</th><th className="num">Approved</th></tr></thead>
      <tbody>{budgets.map((x, i) => <tr key={i}><td>{x.partnerName || x.partnerId}</td><td>{x.period}</td><td className="num">{x.budget}</td><td className="num">{x.approved ?? ''}</td></tr>)}</tbody></table>
    <div className="row gap" style={{ alignItems: 'flex-end' }}>
      <div><label htmlFor="bp">Partner id</label><input id="bp" value={b.partnerId} onChange={(e) => setB({ ...b, partnerId: e.target.value })} /></div>
      <div><label htmlFor="bq">Period</label><input id="bq" placeholder="2027-Q1" value={b.period} onChange={(e) => setB({ ...b, period: e.target.value })} /></div>
      <div><label htmlFor="bb">Budget</label><input id="bb" type="number" min="0" value={b.budget} onChange={(e) => setB({ ...b, budget: e.target.value })} /></div>
      <Btn disabled={!b.partnerId || !b.period || b.budget === ''} onClick={wrap('admin.mdf.budget', { ...b, budget: Number(b.budget) })}>Set budget</Btn>
    </div>
  </div>;
}

// Lower case, no scheme, path or leading www. (the server normalises again).
export const normDomain = (v) => v.trim().toLowerCase().replace(/^[a-z]+:\/\//, '').split(/[/?#]/)[0].replace(/^www\./, '');
export async function sha256Hex(text) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((x) => x.toString(16).padStart(2, '0')).join('');
}

function Overlaps() {
  const { data } = useLoad(() => call('admin.partners.list'));
  const partners = data?.partners || data || [];
  const [partnerId, setPartnerId] = useState('');
  const [status, setStatus] = useState('customer');
  const [rows, setRows] = useState(null);
  const [res, setRes] = useState(null);
  const pick = async (e) => {
    const file = e.target.files[0]; setRes(null); setRows(null);
    if (!file) return;
    const domains = [...new Set((await file.text()).split(/\r?\n/).map((l) => normDomain(l.split(',')[0])).filter((d) => d.includes('.')))];
    setRows(await Promise.all(domains.map(async (d) => ({ hash: await sha256Hex(d), status }))));
  };
  const send = async () => {
    try { await call('admin.overlaps.upload', { partnerId, rows: rows.map((r) => ({ ...r, status })) }); setRes({ tone: 'ok', text: `Uploaded ${rows.length} hashed domains.` }); setRows(null); }
    catch (e) { setRes({ tone: 'bad', text: e.message }); }
  };
  return <div style={{ maxWidth: 520 }}>
    <p className="sub">Upload a partner's account list (one domain per line). Domains are hashed with SHA-256 in your browser; the plain list never leaves it.</p>
    <Field label="Partner" id="op"><select id="op" value={partnerId} onChange={(e) => setPartnerId(e.target.value)}><option value="">Select…</option>{partners.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></Field>
    <Field label="Status for every row" id="os"><select id="os" value={status} onChange={(e) => setStatus(e.target.value)}><option value="customer">Customer</option><option value="prospect">Prospect</option></select></Field>
    <Field label="CSV file" id="of"><input id="of" type="file" accept=".csv,.txt" onChange={pick} /></Field>
    {rows && <Msg tone="info">{rows.length} unique domains ready.</Msg>}
    <div className="gap"><Btn kind="primary" disabled={!partnerId || !rows?.length} onClick={send}>Upload hashes</Btn></div>
    <Msg tone={res?.tone}>{res?.text}</Msg>
  </div>;
}
