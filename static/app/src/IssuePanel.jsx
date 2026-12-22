import { useState } from 'react';
import { call, fmtDate, money } from './api.js';
import { Btn, Field, Freshness, Lozenge, Msg, Progress, Spin, useFreshIndex, useLoad } from './ui.jsx';

const DECISIONS = [
  ['ACCEPT_SOURCED', 'Accept (sourced)', 'primary'],
  ['ACCEPT_INFLUENCED', 'Accept co-sell (influenced)', ''],
  ['REJECT_EXISTING_DEAL', 'Reject: existing deal', 'danger'],
  ['REJECT_DUPLICATE', 'Reject: duplicate', 'danger'],
  ['REJECT_NOT_ELIGIBLE', 'Reject: not eligible', 'danger'],
];
const who = (o) => (o ? (o.isYou || o.you ? 'you' : o.name || o.displayName || '—') : '—');

const Section = ({ title, children }) => <div className="card"><h3>{title}</h3>{children}</div>;

export default function IssuePanel({ ctx }) {
  const issueKey = ctx.extension?.issue?.key;
  const idx = useFreshIndex();
  return (
    <div className="wrap">
      <div className="row"><h3 className="grow">Registration check</h3>
        <Btn small onClick={idx.refresh} disabled={idx.progress != null}>Refresh</Btn></div>
      <Freshness status={idx.status} />
      {idx.progress != null && <div className="gap"><Progress value={idx.progress} /></div>}
      <Msg tone="bad">{idx.error}</Msg>
      {idx.ready && <Check issueKey={issueKey} stamp={idx.status} />}
    </div>
  );
}

function Check({ issueKey, stamp }) {
  const { data: d, error, loading, reload } = useLoad(() => call('issue.check', { issueKey }), [issueKey, stamp?.refreshedAt]);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState('');
  const [result, setResult] = useState(null);
  if (loading && !d) return <div className="gap"><Spin /></div>;
  if (error) return <Msg tone="bad">{error}</Msg>;
  if (!d) return null;
  if (d.isRegistration === false) return <div className="sub gap">Not a partner registration.</div>;

  const decide = async (decision) => {
    setBusy(decision); setResult(null);
    try {
      await call('issue.decide', { issueKey, decision, reason: reason.trim() });
      setResult({ tone: 'ok', text: 'Decision saved. The partner sees the reason on the portal.' });
      setReason(''); reload();
    } catch (e) { setResult({ tone: 'bad', text: e.message }); } finally { setBusy(''); }
  };
  const decided = d.decision && d.status !== 'pending';
  const rd = d.read;
  const deals = d.openDeals || [];
  const others = d.otherRegistrations || d.others || [];
  const teams = d.teams || [];

  return <>
    {rd && <div className={`stamp ${rd.live ? '' : 'stale'}`}>Read: {rd.source}{rd.indexAgeMinutes != null ? ` · index ${rd.indexAgeMinutes} min old` : ''}</div>}
    {rd && !rd.live && <Msg tone="warn">Showing the CRM index snapshot. {rd.note || 'graph read unavailable'}{rd.errors?.length > 1 ? ` (${rd.errors.slice(1).join('; ')})` : ''}</Msg>}
    {d.diff && <Msg tone={d.diff.changed ? 'warn' : 'ok'}>{d.diff.text || (d.diff.changed ? 'The graph differs from what the partner saw.' : 'Live read matches what the partner saw.')}</Msg>}
    {decided && <Msg tone="info">Decided: <strong>{String(d.decision).replaceAll('_', ' ')}</strong>{d.decisionReason ? ` — ${d.decisionReason}` : ''}</Msg>}
    <Section title="Account">
      {d.account?.name ? <div><strong>{d.account.name}</strong> <span className="sub">{d.account.domain}</span>{d.account.isCustomer && <> <Lozenge tone="info">customer</Lozenge></>}</div>
        : <div className="sub">No account for this domain in the CRM.</div>}
    </Section>
    <Section title={`Open deals (${deals.length})`}>
      {deals.length ? <table><thead><tr><th>Deal</th><th>Stage</th><th className="num">Amount</th><th>Owner</th></tr></thead>
        <tbody>{deals.map((x) => <tr key={x.id}><td>{x.name}</td><td>{x.stage}</td><td className="num">{money(x.amount)}</td><td>{who(x.owner)}</td></tr>)}</tbody></table>
        : <div className="sub">None.</div>}
      {d.owner && <div className="gap small">Route conflicts to: <strong>{who(d.owner)}</strong></div>}
    </Section>
    <Section title={`Other registrations (${others.length})`}>
      {others.length ? <table><tbody>{others.map((o) => <tr key={o.key}><td>{o.key}</td><td>{o.partner}</td><td><Lozenge>{o.status}</Lozenge></td><td className="sub">{fmtDate(o.at)}</td></tr>)}</tbody></table> : <div className="sub">None.</div>}
    </Section>
    <Section title={`Teams messages (${teams.length})`}>
      {teams.length ? teams.map((m, i) => <div key={i} className="small" style={{ marginBottom: 6 }}><strong>{m.author}</strong> <span className="sub">{fmtDate(m.at)}{m.matchedBy ? ` · matched by ${m.matchedBy}` : ''}</span><div>{m.text}</div></div>) : <div className="sub">No threads mention this request.</div>}
    </Section>
    {(d.possibleMatches?.length > 0 || d.overlaps?.length > 0) && <Section title="Internal possible matches">
      {d.possibleMatches?.map((m) => <div key={m.domain} className="row small"><strong>{m.name}</strong><span className="sub">{m.domain}</span><Lozenge tone={m.score >= 0.8 ? 'warn' : ''}>{Math.round(m.score * 100)}% match</Lozenge></div>)}
      {d.overlaps?.map((o, i) => <div key={i} className="small gap">Account list of <strong>{o.partnerName}</strong> contains this domain: <Lozenge>{o.status}</Lozenge></div>)}
    </Section>}
    <Section title="Agreement">
      {d.agreement ? <div>{d.agreement.url ? <a href={d.agreement.url} target="_blank" rel="noreferrer">Agreement on file</a> : 'Agreement on file'}{d.agreement.signedAt ? `, signed ${String(d.agreement.signedAt).slice(0, 10)}` : ''}{d.agreement.label ? ` (${d.agreement.label})` : ''}.</div> : <div className="sub">No agreement on file.</div>}
    </Section>
    <Evidence ev={d.evidence} />
    {d.status === 'accepted' && d.protectedUntil && <Extend issueKey={issueKey} protectedUntil={d.protectedUntil} extended={d.extended} onDone={reload} />}
    <Audit audit={d.audit} />
    {d.status === 'pending' && <Section title="Decision">
      <Field label="Reason (required, shown to the partner)" id="rs"><textarea id="rs" rows={3} value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
      <div className="row gap">
        {DECISIONS.map(([k, label, kind]) => <Btn key={k} kind={kind} disabled={!reason.trim() || !!busy} onClick={() => decide(k)}>{busy === k ? 'Saving…' : label}</Btn>)}
      </div>
      <Msg tone={result?.tone}>{result?.text}</Msg>
    </Section>}
    {d.status !== 'pending' && <Msg tone={result?.tone}>{result?.text}</Msg>}
  </>;
}

function Extend({ issueKey, protectedUntil, extended, onDone }) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [res, setRes] = useState(null);
  if (!protectedUntil) return null;
  const go = async () => {
    try {
      const r = await call('issue.extend', { issueKey, reason: reason.trim() });
      if (r.ok === false) throw new Error(r.error || 'Extension refused');
      setRes({ tone: 'ok', text: `Protection extended until ${String(r.protectedUntil).slice(0, 10)}.` }); setOpen(false); setReason(''); onDone();
    } catch (e) { setRes({ tone: 'bad', text: e.message }); }
  };
  return <Section title="Protection window">
    <div>Protected until <strong>{String(protectedUntil).slice(0, 10)}</strong>{extended ? ' (already extended)' : ''}.</div>
    <Msg tone={res?.tone}>{res?.text}</Msg>
    {extended ? null : open ? <>
      <Field label="Reason for extending (required)" id="ex"><textarea id="ex" rows={2} value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
      <div className="row gap"><Btn kind="primary" disabled={!reason.trim()} onClick={go}>Approve extension</Btn><Btn onClick={() => setOpen(false)}>Cancel</Btn></div>
    </> : <div className="gap"><Btn onClick={() => setOpen(true)}>Approve extension…</Btn></div>}
  </Section>;
}

function Audit({ audit }) {
  const [open, setOpen] = useState(false);
  if (!audit) return null;
  return <div className="gap">
    <Btn small onClick={() => setOpen(!open)}>{open ? 'Hide audit' : `View audit (${audit.length})`}</Btn>
    {open && <table className="gap"><thead><tr><th>When</th><th>Event</th><th>Decision</th><th>By</th><th className="num">Index age</th></tr></thead>
      <tbody>{audit.map((a, i) => <tr key={i}><td>{fmtDate(a.at)}</td><td>{a.event}</td><td>{a.decision || a.verdict || '—'}</td><td>{a.actor}</td><td className="num">{a.indexAgeMinutes != null ? `${a.indexAgeMinutes} min` : ''}</td></tr>)}</tbody></table>}
  </div>;
}

const NA = <span className="sub">not available on this site</span>;
function Evidence({ ev }) {
  if (!ev) return null;
  const calls = ev.calls?.available ? ev.calls.calls?.length ?? 0 : null;
  const looms = ev.looms?.available ? ev.looms.videos?.length ?? 0 : null;
  const rows = [
    ['Sales calls on the deal', calls == null ? NA : calls],
    ['Meeting recordings on this request', looms == null ? NA : looms],
    ['Support tickets for the account', ev.tickets?.available ? `${ev.tickets.count}${ev.tickets.truncated ? '+' : ''}` : NA],
    ["Owner's manager", ev.manager?.available ? ev.manager.manager?.name ?? ev.manager.manager?.displayName ?? '—' : NA],
    ['Partner and customer met in the window', ev.calendar?.available ? (ev.calendar.influenced ? 'yes' : 'no') : NA],
  ];
  return <Section title="Evidence"><table><tbody>{rows.map(([k, v]) => <tr key={k}><td>{k}</td><td className="right">{v}</td></tr>)}</tbody></table></Section>;
}
