import { useEffect, useState } from 'react';
import { call } from './api.js';
import { Btn, Field, Lozenge, Msg, Spin, useLoad } from './ui.jsx';

const TABS = [['rules', 'Rules'], ['partners', 'Partners'], ['sources', 'Sources & demo'], ['health', 'Graph status'], ['mdf', 'MDF'], ['overlaps', 'Account lists'], ['verdicts', 'Verdicts'], ['partnerView', 'What partners can see']];

export default function Admin() {
  const [tab, setTab] = useState('rules');
  return (
    <div className="page">
      <h1>Programme</h1>
      <div className="tabs" role="tablist">{TABS.map(([k, l]) => <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{l}</button>)}</div>
      {tab === 'rules' && <Rules />}{tab === 'partners' && <Partners />}{tab === 'sources' && <Sources />}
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

function Rules() {
  const { data, error, loading } = useLoad(() => call('admin.getRules'));
  const [r, setR] = useState(null);
  useEffect(() => { if (data) setR(data); }, [data]);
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
    <Saver onSave={() => call('admin.saveRules', r)} />
  </div>;
}

function Partners() {
  const { data, error, loading } = useLoad(() => call('admin.partners.list'));
  const [rows, setRows] = useState(null);
  useEffect(() => { if (data) setRows(data.partners || data); }, [data]);
  if (loading) return <Spin />;
  if (error) return <Msg tone="bad">{error}</Msg>;
  if (!rows) return null;
  const upd = (i, k, v) => setRows((p) => p.map((x, j) => (j === i ? { ...x, [k]: v } : x)));
  return <div>
    <p className="sub">One JSM organisation per partner. Customers in an organisation register as that partner.</p>
    <table><thead><tr><th>Partner id</th><th>Name</th><th>JSM organisation id</th><th>Agreement label</th><th /></tr></thead>
      <tbody>{rows.map((p, i) => <tr key={i}>
        {['id', 'name', 'orgId', 'agreementLabel'].map((k) => <td key={k}><input aria-label={k} value={p[k] ?? ''} onChange={(e) => upd(i, k, e.target.value)} /></td>)}
        <td><Btn small onClick={() => setRows(rows.filter((_, j) => j !== i))}>Remove</Btn></td></tr>)}</tbody></table>
    <div className="gap"><Btn onClick={() => setRows([...rows, { id: '', name: '', orgId: '', agreementLabel: '' }])}>Add partner</Btn></div>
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
    try { const r = await call(fn, payload); setOut({ tone: 'ok', text: r?.message || 'Done.' }); conn.reload(); } catch (e) { setOut({ tone: 'bad', text: e.message }); } finally { setBusy(''); }
  };
  const c = conn.data;
  return <div style={{ maxWidth: 640 }}>
    <h2 style={{ marginTop: 0 }}>Salesforce connector</h2>
    {conn.loading && <Spin />}<Msg tone="bad">{conn.error}</Msg>
    {c && (c.connected
      ? <Msg tone={c.dealsReadable ? 'ok' : 'warn'}>Connected. {c.dealsReadable ? 'Deals are readable from the Teamwork Graph.' : 'No deals are readable yet.'}</Msg>
      : <Msg tone="warn"><strong>Not connected.</strong> In Atlassian Administration open Connected apps, choose Salesforce and select Connect. No credentials are stored by this app.</Msg>)}
    {c?.salesforceModeBanner && <Msg tone="warn">{typeof c.salesforceModeBanner === 'string' ? c.salesforceModeBanner : 'Switch the Salesforce connector to "Index in Teamwork Graph".'}</Msg>}
    <h2>Demo data</h2>
    <p className="sub">Seeds 25 accounts, 40 deals, two partner organisations, an earlier registration, five Teams-shaped messages and two agreements. Safe to click twice.</p>
    <Btn onClick={act('demo', 'admin.loadDemo')} disabled={!!busy}>{busy === 'demo' ? 'Loading…' : 'Load demo sources'}</Btn>
    <h2>Simulate CRM close</h2>
    <div className="row"><input style={{ width: 220 }} aria-label="Deal id" placeholder="Deal id" value={deal} onChange={(e) => setDeal(e.target.value)} />
      <Btn disabled={!deal || !!busy} onClick={act('won', 'admin.simulateClose', { dealId: deal, won: true })}>Closed won</Btn>
      <Btn disabled={!deal || !!busy} onClick={act('lost', 'admin.simulateClose', { dealId: deal, won: false })}>Closed lost</Btn></div>
    <Msg tone={out?.tone}>{out?.text}</Msg>
  </div>;
}

function Health() {
  const { data, error, loading, reload } = useLoad(() => call('admin.graphStatus'));
  return <div>
    <div className="row"><p className="sub grow">Which Teamwork Graph queries work on this site.</p><Btn onClick={reload} disabled={loading}>Run probes</Btn></div>
    {loading && <Spin />}<Msg tone="bad">{error}</Msg>
    {data && <table><thead><tr><th>Query</th><th>Status</th><th className="num">Rows</th><th className="num">ms</th><th>Detail</th></tr></thead>
      <tbody>{(data.probes || []).map((p) => <tr key={p.name}><td>{p.name}</td><td><span className={`dot ${p.ok ? 'ok' : 'bad'}`} />{p.ok ? 'OK' : 'Failing'}</td><td className="num">{p.rows}</td><td className="num">{p.ms}</td><td className="sub small">{p.detail}</td></tr>)}</tbody></table>}
  </div>;
}

function Verdicts() {
  const { data, error, loading } = useLoad(() => call('admin.verdictTable'));
  if (loading) return <Spin />;
  if (error) return <Msg tone="bad">{error}</Msg>;
  const rows = data?.rows || [];
  const cols = rows[0] ? Object.keys(rows[0]) : [];
  return <div><p className="sub">The decision table, in rule order.</p>
    <table><thead><tr>{cols.map((c) => <th key={c}>{c}</th>)}</tr></thead>
      <tbody>{rows.map((r, i) => <tr key={i}>{cols.map((c) => <td key={c}>{String(r[c])}</td>)}</tr>)}</tbody></table></div>;
}

function PartnerView() {
  const { data, error, loading } = useLoad(() => call('admin.partnerView'));
  if (loading) return <Spin />;
  if (error) return <Msg tone="bad">{error}</Msg>;
  return <div><p className="sub">These four answers are everything a partner can learn while registering. No stage, amount, owner, date or other partner is ever shown.</p>
    {(data?.answers || []).map((a, i) => <div className="card" key={a.code || i}><div className="small sub">{a.code || a.answerCode}</div><div>{a.message}</div></div>)}</div>;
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
