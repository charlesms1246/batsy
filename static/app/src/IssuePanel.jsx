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

  const decide = async (decision) => {
    setBusy(decision); setResult(null);
    try {
      await call('issue.decide', { issueKey, decision, reason: reason.trim() });
      setResult({ tone: 'ok', text: 'Decision saved. The partner sees the reason on the portal.' });
      setReason(''); reload();
    } catch (e) { setResult({ tone: 'bad', text: e.message }); } finally { setBusy(''); }
  };
  const decided = d.decision && d.decision !== 'PENDING';
  const deals = d.openDeals || [];
  const others = d.otherRegistrations || d.others || [];
  const teams = d.teams || [];

  return <>
    {d.diff && <Msg tone={d.diff.changed ? 'warn' : 'ok'}>{d.diff.text || (d.diff.changed ? 'The graph differs from what the partner saw.' : 'Live read matches what the partner saw.')}</Msg>}
    {decided && <Msg tone="info">Decided: <strong>{String(d.decision).replaceAll('_', ' ')}</strong>{d.decisionReason ? ` — ${d.decisionReason}` : ''}</Msg>}
    <Section title="Account">
      {d.account ? <div><strong>{d.account.name}</strong> <span className="sub">{d.account.domain}</span></div>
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
      {teams.length ? teams.map((m, i) => <div key={i} className="small" style={{ marginBottom: 6 }}><strong>{m.author}</strong> <span className="sub">{fmtDate(m.at)}</span><div>{m.text}</div></div>) : <div className="sub">No threads mention this request.</div>}
    </Section>
    <Section title="Agreement">
      {d.agreement ? <div>Agreement on file{d.agreement.signedAt ? `, signed ${d.agreement.signedAt}` : ''}{d.agreement.label ? ` (${d.agreement.label})` : ''}.</div> : <div className="sub">No agreement on file.</div>}
    </Section>
    <Section title="Decision">
      <Field label="Reason (required, shown to the partner)" id="rs"><textarea id="rs" rows={3} value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
      <div className="row gap">
        {DECISIONS.map(([k, label, kind]) => <Btn key={k} kind={kind} disabled={!reason.trim() || !!busy} onClick={() => decide(k)}>{busy === k ? 'Saving…' : label}</Btn>)}
      </div>
      <Msg tone={result?.tone}>{result?.text}</Msg>
    </Section>
  </>;
}
