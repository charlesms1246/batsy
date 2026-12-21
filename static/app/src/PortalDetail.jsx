import { call, fmtDate, money } from './api.js';
import { Lozenge, Msg, Spin, useLoad } from './ui.jsx';

const TONE = { ACCEPTED: 'ok', ACCEPTED_SOURCED: 'ok', ACCEPTED_INFLUENCED: 'ok', PENDING: 'info', REJECTED: 'bad' };
const daysLeft = (until) => Math.max(0, Math.ceil((new Date(until) - Date.now()) / 864e5));

export default function PortalDetail({ ctx }) {
  const issueKey = ctx.extension?.request?.key;
  const { data, error, loading } = useLoad(() => call('portal.detail', { issueKey }), [issueKey]);
  if (loading) return <div className="wrap"><Spin /></div>;
  if (error) return <div className="wrap"><Msg tone="bad">{error}</Msg></div>;
  const d = data || {};
  const lines = d.creditLines || [];
  const left = d.protectedUntil ? daysLeft(d.protectedUntil) : d.protection?.daysLeft;
  return (
    <div className="wrap">
      <div className="row"><h3>Registration status</h3><Lozenge tone={TONE[d.status] || ''}>{String(d.status || 'Pending').replaceAll('_', ' ')}</Lozenge></div>
      {d.reason && <p>{d.reason}</p>}
      {left != null && (d.protectedUntil || d.protection?.until) && (
        <Msg tone="ok"><strong>Protected for {left} more day{left === 1 ? '' : 's'}</strong>, until {fmtDate(d.protectedUntil || d.protection.until).split(',')[0]}.</Msg>
      )}
      {lines.length > 0 && <>
        <h3 className="gap">Your credit</h3>
        <table><thead><tr><th>Period</th><th>Type</th><th className="num">Amount</th></tr></thead>
          <tbody>{lines.map((l, i) => <tr key={l.id || i}><td>{l.period}</td><td>{l.kind || l.type}</td><td className="num">{money(l.amount)} {l.currency || ''}</td></tr>)}</tbody></table>
      </>}
    </div>
  );
}
