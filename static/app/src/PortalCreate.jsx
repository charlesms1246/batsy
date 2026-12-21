import { useEffect, useRef, useState } from 'react';
import { view } from '@forge/bridge';
import { call } from './api.js';
import { Field, Msg, Spin } from './ui.jsx';

const BANDS = ['Under 10k', '10k–50k', '50k–250k', '250k–1M', 'Over 1M'];
const quarters = () => {
  const d = new Date(); const out = [];
  let y = d.getFullYear(), q = Math.floor(d.getMonth() / 3) + 1;
  for (let i = 0; i < 5; i++) { out.push(`${y}-Q${q}`); if (++q > 4) { q = 1; y++; } }
  return out;
};
const TONE = { NO_CONFLICT: 'ok', NEEDS_REVIEW: 'warn', EXISTING_CUSTOMER: 'warn', ALREADY_REGISTERED: 'warn', INVALID: 'bad' };

export default function PortalCreate() {
  const [f, setF] = useState({ domain: '', customerName: '', amountBand: '', closeQuarter: quarters()[0], note: '', actingFor: '' });
  const [ctx, setCtx] = useState(null);
  const [res, setRes] = useState(null);
  const [checking, setChecking] = useState(false);
  const [err, setErr] = useState('');
  const seq = useRef(0);
  const set = (k) => (e) => setF((p) => ({ ...p, [k]: e.target.value }));

  useEffect(() => { call('portal.context').then(setCtx, () => setCtx({ canActFor: false, partners: [] })); }, []);

  const check = (domain, actingFor) => {
    const my = ++seq.current;
    if (!domain.trim()) { setRes(null); setErr(''); return; }
    setChecking(true);
    call('portal.check', { domain, actingFor: actingFor || undefined }).then((r) => {
      if (my !== seq.current) return;
      setRes(r); setErr('');
    }, (e) => { if (my === seq.current) { setRes(null); setErr(e.message); } })
      .finally(() => { if (my === seq.current) setChecking(false); });
  };

  // Debounced check as the domain (or partner) changes.
  useEffect(() => {
    const t = setTimeout(() => check(f.domain, f.actingFor), 450);
    return () => clearTimeout(t);
  }, [f.domain, f.actingFor]); // eslint-disable-line react-hooks/exhaustive-deps

  const ok = !!res && res.valid && res.answerCode !== 'INVALID' && f.customerName.trim() && f.amountBand && f.closeQuarter && !checking;
  const checkToken = res?.checkToken;

  // Keep the host's form state in step with every change.
  useEffect(() => {
    const { domain, customerName, amountBand, closeQuarter, note, actingFor } = f;
    const vals = { domain, customerName, amountBand, closeQuarter, note, actingFor, checkToken: checkToken || '' };
    view.submit({ fields: Object.entries(vals).map(([key, value]) => ({ key, value })), isValid: !!ok }).catch(() => {});
  }, [f, checkToken, ok]);

  return (
    <div className="wrap">
      {ctx?.canActFor && ctx.partners?.length > 0 && (
        <Field label="Acting for partner" id="af">
          <select id="af" value={f.actingFor} onChange={set('actingFor')}>
            <option value="">My own organisation</option>
            {ctx.partners.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </Field>
      )}
      <Field label="Customer domain *" id="dom">
        <input id="dom" className={res?.answerCode === 'INVALID' || err ? 'err' : ''} value={f.domain} placeholder="acme.com" autoComplete="off"
          onChange={set('domain')} onBlur={() => check(f.domain, f.actingFor)} aria-describedby="ans" />
      </Field>
      <div id="ans" aria-live="polite">
        {checking && <div className="sub small gap"><Spin /> Checking…</div>}
        {!checking && res && <Msg tone={TONE[res.answerCode] || 'info'}>{res.message}</Msg>}
        {!checking && err && <Msg tone="bad">{err}</Msg>}
      </div>
      <Field label="Customer name *" id="cn"><input id="cn" value={f.customerName} onChange={set('customerName')} /></Field>
      <div className="row">
        <div className="grow"><Field label="Amount band *" id="ab">
          <select id="ab" value={f.amountBand} onChange={set('amountBand')}><option value="">Select…</option>{BANDS.map((b) => <option key={b}>{b}</option>)}</select>
        </Field></div>
        <div className="grow"><Field label="Expected close quarter *" id="cq">
          <select id="cq" value={f.closeQuarter} onChange={set('closeQuarter')}>{quarters().map((q) => <option key={q}>{q}</option>)}</select>
        </Field></div>
      </div>
      <Field label="Describe the opportunity in one line" id="nt"><input id="nt" maxLength={140} value={f.note} onChange={set('note')} /></Field>
    </div>
  );
}
