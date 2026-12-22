import { useState } from 'react';
import { call, fmtDate, money } from './api.js';
import { Btn, Dot, Field, Freshness, Lozenge, Meter, Msg, Progress, Spin, useFreshIndex, useLoad } from './ui.jsx';

const REJECTS = [
  ['REJECT_EXISTING_DEAL', 'Existing deal'],
  ['REJECT_DUPLICATE', 'Duplicate'],
  ['REJECT_NOT_ELIGIBLE', 'Not eligible'],
];
// What the decision table found, in words and colour.
const VERDICT = {
  CLEAR: ['No conflict', 'ok'],
  CLEAR_ATTACHED: ['Deal names this partner', 'ok'],
  CONFLICT_DEAL: ['Open deal on account', 'warn'],
  CONFLICT_PARTNER: ['Rival partner protected', 'bad'],
  EXISTING_CUSTOMER: ['Existing customer', 'info'],
  DUPLICATE_OWN: ['Duplicate', 'bad'],
  INVALID: ['Invalid domain', 'bad'],
};
const STATUS = { pending: ['Pending', 'warn'], accepted: ['Accepted', 'ok'], rejected: ['Rejected', 'bad'], duplicate: ['Duplicate', 'bad'], expired: ['Expired', ''] };
const DAY = 864e5;
const day = (v) => (v ? String(v).slice(0, 10) : '');
const who = (o) => (o ? (o.isYou ? 'You' : o.name || '—') : '—');

const Card = ({ title, children }) => <div className="card">{title && <h3>{title}</h3>}{children}</div>;
// Context below the decision is flat: a rule and a quiet heading, not another box.
const Section = ({ title, children }) => <section className="sect">{title && <h3>{title}</h3>}{children}</section>;

export default function IssuePanel({ ctx }) {
  const issueKey = ctx.extension?.issue?.key;
  const idx = useFreshIndex();
  return (
    <div className="wrap">
      <div className="row"><div className="grow"><Freshness status={idx.status} /></div>
        <Btn small onClick={idx.refresh} disabled={idx.progress != null}>Refresh</Btn></div>
      {idx.progress != null && <div className="gap"><Progress value={idx.progress} thin /></div>}
      <Msg tone="warn">{idx.error}</Msg>
      {idx.ready && <Check issueKey={issueKey} stamp={idx.status} />}
    </div>
  );
}

function Check({ issueKey, stamp }) {
  const { data: d, error, loading, reload } = useLoad(() => call('issue.check', { issueKey }), [issueKey, stamp?.refreshedAt]);
  if (loading && !d) return <div className="gap"><Spin /></div>;
  if (error) return <Msg tone="bad">{error}</Msg>;
  if (!d) return null;
  if (d.isRegistration === false) return <div className="sub gap">Not a partner registration.</div>;

  const deals = d.openDeals || [];
  const all = [...deals, ...(d.closedDeals || [])];
  const others = d.otherRegistrations || [];
  const teams = d.teams || [];
  const [statusLabel, statusTone] = STATUS[d.status] ?? [d.status, ''];
  const [verdictLabel, verdictTone] = VERDICT[d.liveVerdict] ?? [d.liveVerdict, ''];

  return <>
    <Summary d={d} statusLabel={statusLabel} statusTone={statusTone} verdictLabel={verdictLabel} verdictTone={verdictTone} />
    {d.status === 'pending' && <Decide issueKey={issueKey} onDone={reload} />}

    <Section title={d.account?.name || d.domain}>
      <div className="row small sub" style={{ marginBottom: 4 }}>{d.domain}{d.account?.isCustomer && <Lozenge tone="info">Customer</Lozenge>}</div>
      {all.length > 0 && <table><thead><tr><th>Deal</th><th>Stage</th><th className="num">Amount</th><th>Owner</th></tr></thead>
        <tbody>{all.map((x) => <tr key={x.id}><td>{x.url ? <a href={x.url} target="_blank" rel="noreferrer">{x.name}</a> : x.name}</td><td>{x.closedAt ? <Lozenge tone={x.isWon ? 'ok' : 'bad'}>{x.stage}</Lozenge> : x.stage}</td><td className="num">{money(x.amount)}</td><td>{who(x.owner)}</td></tr>)}</tbody></table>}
      {!all.length && <div className="small sub">No deal in the CRM.</div>}
    </Section>

    {others.length > 0 && <Section title="Other registrations">
      <table><tbody>{others.map((o) => <tr key={o.key}><td>{o.key}</td><td>{o.partner}</td><td><Lozenge tone={(STATUS[o.status] ?? [])[1]}>{(STATUS[o.status] ?? [o.status])[0]}</Lozenge></td><td className="num sub">{day(o.at)}</td></tr>)}</tbody></table>
    </Section>}

    {(d.possibleMatches?.length > 0 || d.overlaps?.length > 0) && <Section title="Possible matches">
      {d.possibleMatches?.map((m) => <Meter key={m.domain} label={`${m.name} · ${m.domain}`} figure={`${Math.round(m.score * 100)}%`} value={m.score * 100} tone={m.score >= 0.8 ? 'warn' : ''} />)}
      {d.overlaps?.map((o, i) => <div key={i} className="small gap">On <strong>{o.partnerName}</strong>'s account list <Lozenge>{o.status}</Lozenge></div>)}
    </Section>}

    {teams.length > 0 && <Teams teams={teams} />}
    <Evidence ev={d.evidence} agreement={d.agreement} />
    {d.status === 'accepted' && d.protectedUntil && !d.extended && <Extend issueKey={issueKey} onDone={reload} />}
    <Audit audit={d.audit} />
  </>;
}

// The answer at a glance: status, what the live read says, how much protection is left.
function Summary({ d, statusLabel, statusTone, verdictLabel, verdictTone }) {
  const rd = d.read || {};
  const until = d.protectedUntil ? new Date(d.protectedUntil) : null;
  const total = until && d.acceptedAt ? Math.max(1, (until - new Date(d.acceptedAt)) / DAY) : null;
  const left = until ? Math.max(0, Math.ceil((until - Date.now()) / DAY)) : null;
  return <div className="card">
    <div className="head">
      <div><div style={{ fontWeight: 600 }}>{d.partner?.name}</div><div className="small sub">{d.customerName || d.domain}{d.amountBand ? ` · ${d.amountBand}` : ''}{d.closeQuarter ? ` · ${d.closeQuarter}` : ''}</div></div>
      <Lozenge big tone={statusTone}>{statusLabel}{d.decisionType && d.status === 'accepted' ? ` · ${d.decisionType}` : ''}</Lozenge>
    </div>
    <div className="row gap small">
      <span title={rd.live ? 'Read from the Teamwork Graph as you' : rd.note || 'Graph read unavailable; showing the saved CRM index'}><Dot tone={rd.live ? 'ok' : 'warn'} />{rd.live ? 'Live' : 'Saved index'}</span>
      <Lozenge tone={verdictTone}>{verdictLabel}</Lozenge>
      {d.diff?.changed && <span className="sub" title={d.diff.text}>Changed since the partner checked</span>}
    </div>
    {left != null && total && <div className="gap"><Meter label={`Protected until ${day(d.protectedUntil)}${d.extended ? ' · extended' : ''}`} figure={`${left} d left`} value={(left / total) * 100} tone={left <= 14 ? 'warn' : 'ok'} /></div>}
    {d.decisionReason && d.status !== 'pending' && <div className="small sub gap" title="Internal note; partners see a fixed message">{d.decisionReason}</div>}
  </div>;
}

function Decide({ issueKey, onDone }) {
  const [note, setNote] = useState('');
  const [reject, setReject] = useState(REJECTS[0][0]);
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const decide = async (decision) => {
    setBusy(decision); setErr('');
    try { await call('issue.decide', { issueKey, decision, reason: note.trim() }); setNote(''); onDone(); }
    catch (e) { setErr(e.message); } finally { setBusy(''); }
  };
  return <Card title="Decide">
    <Field label="Internal note (required; partners see a fixed message)" id="rs"><textarea id="rs" rows={2} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
    <div className="row gap">
      <Btn kind="primary" disabled={!note.trim() || !!busy} onClick={() => decide('ACCEPT_SOURCED')}>{busy === 'ACCEPT_SOURCED' ? 'Saving…' : 'Accept: sourced'}</Btn>
      <Btn disabled={!note.trim() || !!busy} onClick={() => decide('ACCEPT_INFLUENCED')}>{busy === 'ACCEPT_INFLUENCED' ? 'Saving…' : 'Accept: co-sell'}</Btn>
      <span className="grow" />
      <select aria-label="Rejection reason" style={{ width: 'auto' }} value={reject} onChange={(e) => setReject(e.target.value)}>{REJECTS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
      <Btn kind="danger" disabled={!note.trim() || !!busy} onClick={() => decide(reject)}>{busy === reject ? 'Saving…' : 'Reject'}</Btn>
    </div>
    <Msg tone="bad">{err}</Msg>
  </Card>;
}

function Teams({ teams }) {
  const [all, setAll] = useState(false);
  const shown = all ? teams : teams.slice(0, 3);
  return <Section title={`Teams threads (${teams.length})`}>
    <div className="msgs">{shown.map((m, i) => <div key={i} className="small"><span className="sub">{fmtDate(m.at)}</span><div>{m.text}</div></div>)}</div>
    {teams.length > 3 && <Btn kind="link" small onClick={() => setAll(!all)}>{all ? 'Show fewer' : `Show all ${teams.length}`}</Btn>}
  </Section>;
}

function Extend({ issueKey, onDone }) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [err, setErr] = useState('');
  const go = async () => {
    try {
      const r = await call('issue.extend', { issueKey, reason: reason.trim() });
      if (r.ok === false) throw new Error(r.error || 'Extension refused');
      setOpen(false); setReason(''); onDone();
    } catch (e) { setErr(e.message); }
  };
  if (!open) return <div className="gap"><Btn small onClick={() => setOpen(true)}>Extend protection…</Btn></div>;
  return <Card title="Extend protection">
    <Field label="Evidence of activity (required)" id="ex"><textarea id="ex" rows={2} value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
    <div className="row gap"><Btn kind="primary" disabled={!reason.trim()} onClick={go}>Extend</Btn><Btn onClick={() => setOpen(false)}>Cancel</Btn></div>
    <Msg tone="bad">{err}</Msg>
  </Card>;
}

// Only signals this site can actually read are listed; the rest are left out, not shown as gaps.
function Evidence({ ev, agreement }) {
  if (!ev) return null;
  const rows = [];
  if (agreement) rows.push(['Partner agreement', agreement.url ? <a href={agreement.url} target="_blank" rel="noreferrer">Signed {day(agreement.signedAt)}</a> : `Signed ${day(agreement.signedAt)}`]);
  if (ev.calls?.available) rows.push(['Sales calls', ev.calls.calls?.length ?? 0]);
  if (ev.looms?.available) rows.push(['Recordings', ev.looms.videos?.length ?? 0]);
  if (ev.tickets?.available) rows.push(['Support tickets', `${ev.tickets.count}${ev.tickets.truncated ? '+' : ''}`]);
  if (ev.manager?.available) rows.push(["Owner's manager", ev.manager.manager?.name ?? ev.manager.manager?.displayName ?? '—']);
  if (ev.calendar?.available) rows.push(['Partner met customer', ev.calendar.influenced ? 'Yes' : 'No']);
  if (!rows.length) return null;
  return <Section title="Evidence"><dl className="kv small" style={{ margin: 0 }}>{rows.flatMap(([k, v]) => [<dt key={`k${k}`}>{k}</dt>, <dd key={`v${k}`}>{v}</dd>])}</dl></Section>;
}

function Audit({ audit }) {
  const [open, setOpen] = useState(false);
  if (!audit?.length) return null;
  return <div className="gap">
    <Btn kind="link" small onClick={() => setOpen(!open)}>{open ? 'Hide history' : `History (${audit.length})`}</Btn>
    {open && <table className="gap small"><tbody>{audit.map((a, i) => <tr key={i}><td className="sub">{fmtDate(a.at)}</td><td>{a.event.replaceAll('_', ' ')}</td><td>{(a.decision || '').replaceAll('_', ' ').toLowerCase()}</td></tr>)}</tbody></table>}
  </div>;
}
