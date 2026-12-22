// Credit lines are derived only from the CRM's own close data on the linked deal.

export function periodOf(date) {
  const d = new Date(date);
  return `${d.getUTCFullYear()}-Q${Math.floor(d.getUTCMonth() / 3) + 1}`;
}

const round2 = (n) => Math.round(n * 100) / 100;

export function rateFor(creditType, rules) {
  return creditType === 'influenced' ? rules.influencedRate : rules.sourcedRate;
}

// Midpoints of the amount bands partners choose on the portal; used only when the CRM amount is unreadable.
export const BAND_ESTIMATES = { 'Under 10k': 5000, '10k–50k': 30000, '50k–250k': 150000, '250k–1M': 625000, 'Over 1M': 1000000 };

// Picks the deal amount from the graph read, then the app's own feed record, then the partner's band.
export function resolveAmount(deal, feed, amountBand) {
  if (deal?.amount != null) return { amount: deal.amount, currency: deal.currency, amountSource: deal.amountSource ?? 'graph' };
  if (feed?.amount != null) return { amount: feed.amount, currency: feed.currency ?? deal?.currency, amountSource: 'feed' };
  if (BAND_ESTIMATES[amountBand] != null) return { amount: BAND_ESTIMATES[amountBand], currency: deal?.currency ?? 'USD', amountSource: 'estimate' };
  return { amount: null, currency: deal?.currency, amountSource: null };
}

// registration: { regKey, partnerId, decisionType: 'sourced'|'influenced', dealId }
// deal: { dealId, isClosed, isWon, closedAt, amount, currency }
export function creditLineFor(registration, deal, rules) {
  if (!deal || !deal.isClosed || !deal.isWon || !deal.closedAt) return null;
  const creditType = registration.decisionType === 'influenced' ? 'influenced' : 'sourced';
  const rate = rateFor(creditType, rules);
  const amount = Number(deal.amount) || 0;
  return {
    regKey: registration.regKey,
    partnerId: registration.partnerId,
    dealId: deal.dealId,
    closeDate: new Date(deal.closedAt).toISOString().slice(0, 10),
    amount: round2(amount),
    currency: deal.currency || 'USD',
    creditType,
    rate,
    credit: round2(amount * rate),
    period: periodOf(deal.closedAt),
    reversalOf: null,
    reason: null,
    amountSource: deal.amountSource ?? null,
  };
}

// A credited deal that is reopened or lost gets one reversal line, so the net is zero.
export function reversalFor(line, reason) {
  return { ...line, amount: -line.amount, credit: -line.credit, reversalOf: line.id ?? line.regKey, reason };
}

// Net credit per registration after reversals.
export function netLines(lines) {
  const reversed = new Set(lines.filter((l) => l.reversalOf != null).map((l) => String(l.reversalOf)));
  return lines.filter((l) => l.reversalOf == null && !reversed.has(String(l.id ?? l.regKey)));
}

// Recomputes a period from the stored deal reads and rules and lists every difference.
export function replay({ lines, registrations, dealsById, rules, period }) {
  const stored = new Map(netLines(lines).filter((l) => l.period === period).map((l) => [l.regKey, l]));
  const recomputed = new Map();
  for (const reg of registrations) {
    const line = creditLineFor(reg, dealsById[reg.dealId], rules);
    if (line && line.period === period) recomputed.set(reg.regKey, line);
  }
  const fields = ['partnerId', 'dealId', 'closeDate', 'amount', 'currency', 'creditType', 'rate', 'credit'];
  const differences = [];
  for (const key of new Set([...stored.keys(), ...recomputed.keys()])) {
    const a = stored.get(key);
    const b = recomputed.get(key);
    if (!a) differences.push({ regKey: key, kind: 'missing', expected: b });
    else if (!b) differences.push({ regKey: key, kind: 'unexpected', stored: a });
    else {
      const changed = fields.filter((f) => String(a[f]) !== String(b[f]));
      if (changed.length) differences.push({ regKey: key, kind: 'changed', fields: changed, stored: a, expected: b });
    }
  }
  return { period, linesChecked: stored.size, differences };
}

// Totals per partner and currency: amounts in different currencies are never added together.
export function summarise(lines, partnersById = {}) {
  const byPartner = new Map();
  for (const l of lines) {
    const currency = l.currency || 'USD';
    const key = `${l.partnerId}|${currency}`;
    const p = byPartner.get(key) ?? {
      partnerId: l.partnerId,
      name: partnersById[l.partnerId]?.name ?? l.partnerId,
      currency,
      sourced: 0,
      influenced: 0,
      total: 0,
      lines: 0,
    };
    p[l.creditType] = round2(p[l.creditType] + l.credit);
    p.total = round2(p.total + l.credit);
    p.lines += 1;
    byPartner.set(key, p);
  }
  const rows = [...byPartner.values()].sort((a, b) => b.total - a.total);
  const byCurrency = {};
  for (const r of rows) byCurrency[r.currency] = round2((byCurrency[r.currency] ?? 0) + r.total);
  const currencies = Object.keys(byCurrency);
  // A single grand total only makes sense in one currency.
  return { byPartner: rows, byCurrency, total: currencies.length <= 1 ? (byCurrency[currencies[0]] ?? 0) : null };
}
