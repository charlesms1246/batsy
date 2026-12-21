import test from 'node:test';
import assert from 'node:assert/strict';
import { recomputeCredits, ledgerGet, ledgerReplay, exportPayout, exportAttribution, scorecard } from '../src/services/ledger.js';
import { netLines } from '../src/core/credit.js';
import { fakeRepo, fakeJira } from './fakes.js';

const DAY = 86400000;
const T0 = Date.parse('2026-07-01T09:00:00Z');
const iso = (d) => new Date(d).toISOString();
const NOW = new Date(T0 + 40 * DAY);

const reg = (o = {}) => ({
  regKey: 'REG-1', partnerId: 'partner-a', domain: 'globex.com', status: 'accepted', decisionType: 'sourced', decision: 'ACCEPT_SOURCED',
  dealId: 'D1', amountBand: '10k–50k', createdAt: iso(T0), acceptedAt: iso(T0), protectedUntil: iso(T0 + 90 * DAY), ...o,
});
const deal = (o = {}) => ({ dealId: 'D1', name: 'Globex', stage: 'Closed Won', isClosed: true, isWon: true, closedAt: iso(T0 + 30 * DAY), amount: 100000, currency: 'USD', ...o });
const setup = (regs = [reg()], deals = [deal()], extra = {}) => {
  const repo = fakeRepo({ partners: [{ id: 'partner-a', name: 'Partner A' }, { id: 'partner-b', name: 'Partner B' }], ...extra });
  for (const r of regs) repo.s.regs.set(r.regKey, r);
  repo.s.accounts['globex.com'] = { domain: 'globex.com', name: 'Globex', deals };
  return { repo, deps: { repo, jira: fakeJira(), now: () => NOW } };
};
const setDeal = (repo, patch) => { Object.assign(repo.s.accounts['globex.com'].deals[0], patch); };
const net = (repo) => netLines(repo.s.credits);

test('C1: a won close creates exactly one credit line', async () => {
  const { repo, deps } = setup([reg()], [deal({ isClosed: false, isWon: false, stage: 'Proposal', closedAt: null })]);
  assert.equal((await recomputeCredits({}, deps)).created, 0);
  setDeal(repo, { isClosed: true, isWon: true, stage: 'Closed Won', closedAt: iso(T0 + 30 * DAY) });
  const r = await recomputeCredits({ accountId: 'ae-1' }, deps);
  assert.equal(r.created, 1);
  const [line] = repo.s.credits;
  assert.deepEqual([line.regKey, line.creditType, line.amount, line.rate, line.credit, line.period, line.closeDate, line.amountSource], ['REG-1', 'sourced', 100000, 0.1, 10000, '2026-Q3', '2026-07-31', 'graph']);
  assert.ok(repo.s.audit.some((a) => a.event === 'credited'));
});

test('recomputeCredits is idempotent', async () => {
  const { repo, deps } = setup();
  await recomputeCredits({}, deps);
  const again = await recomputeCredits({}, deps);
  assert.equal(again.created, 0);
  assert.equal(again.reversed, 0);
  assert.equal(repo.s.credits.length, 1);
});

test('C7: a reopened or lost deal reverses the line, net zero, and re-winning credits again', async () => {
  const { repo, deps } = setup();
  await recomputeCredits({}, deps);
  setDeal(repo, { isClosed: false, isWon: false, stage: 'Negotiation', closedAt: null });
  assert.equal((await recomputeCredits({}, deps)).reversed, 1);
  assert.equal(repo.s.credits.length, 2);
  assert.equal(repo.s.credits[1].credit, -10000);
  assert.equal(repo.s.credits[1].reason, 'Deal reopened in the CRM');
  assert.equal(net(repo).length, 0);
  assert.equal((await recomputeCredits({}, deps)).reversed, 0);

  setDeal(repo, { isClosed: true, isWon: true, stage: 'Closed Won', closedAt: iso(T0 + 31 * DAY) });
  assert.equal((await recomputeCredits({}, deps)).created, 1);
  assert.equal(net(repo).length, 1);
  setDeal(repo, { isClosed: true, isWon: false, stage: 'Closed Lost' });
  const lost = await recomputeCredits({}, deps);
  assert.equal(lost.reversed, 1);
  assert.equal(repo.s.credits.at(-1).reason, 'Deal marked lost in the CRM');
  assert.equal(net(repo).length, 0);
  assert.equal(repo.s.credits.reduce((s, c) => s + c.credit, 0), 0);
});

test('amount falls back graph, then feed, then band estimate, and is tagged', async () => {
  const run = async (dealPatch, feed, band) => {
    const { repo, deps } = setup([reg({ amountBand: band })], [deal(dealPatch)], { feed });
    const r = await recomputeCredits({}, deps);
    return { r, line: repo.s.credits[0] };
  };
  const g = await run({ amount: 80000 }, { D1: { amount: 1, currency: 'USD' } }, '10k–50k');
  assert.deepEqual([g.line.amount, g.line.amountSource], [80000, 'graph']);
  const f = await run({ amount: null }, { D1: { amount: 60000, currency: 'EUR' } }, '10k–50k');
  assert.deepEqual([f.line.amount, f.line.currency, f.line.amountSource], [60000, 'EUR', 'feed']);
  const e = await run({ amount: null }, {}, '10k–50k');
  assert.deepEqual([e.line.amount, e.line.amountSource, e.line.credit], [30000, 'estimate', 3000]);
  const none = await run({ amount: null }, {}, null);
  assert.equal(none.r.created, 0);
});

test('B5/C6: replaying an unchanged period shows no differences, a rate change shows one', async () => {
  const { repo, deps } = setup();
  await recomputeCredits({}, deps);
  const same = await ledgerReplay({ period: '2026-Q3' }, deps);
  assert.equal(same.differenceCount, 0);
  assert.equal(same.linesChecked, 1);
  repo.s.rules = { ...repo.s.rules, sourcedRate: 0.2 };
  const changed = await ledgerReplay({ period: '2026-Q3' }, deps);
  assert.equal(changed.differenceCount, 1);
  assert.deepEqual(changed.differences[0].fields, ['rate', 'credit']);
});

async function twoPartners() {
  const { repo, deps } = setup([reg(), reg({ regKey: 'REG-2', partnerId: 'partner-b', decisionType: 'influenced', dealId: 'D2', domain: 'acme.com' })]);
  repo.s.accounts['acme.com'] = { domain: 'acme.com', name: 'Acme', deals: [deal({ dealId: 'D2', amount: 40000, closedAt: iso(T0 + 50 * DAY) })] };
  await recomputeCredits({}, deps);
  return { repo, deps };
}

test('C3: ledger totals equal the sum of the lines', async () => {
  const { repo, deps } = await twoPartners();
  const l = await ledgerGet({}, deps);
  const sum = l.lines.reduce((s, x) => s + x.credit, 0);
  assert.equal(l.totals.total, sum);
  assert.equal(sum, 10000 + 2000);
  assert.equal(l.credits.reduce((s, r) => s + r.total, 0), sum);
  assert.deepEqual(l.totals.byPartner.map((p) => [p.name, p.sourced, p.influenced]), [['Partner A', 10000, 0], ['Partner B', 0, 2000]]);
  assert.equal(l.queue.protected, 2);
  assert.equal(l.queue.creditLines, 2);
  assert.ok(l.periods.includes('2026-Q3'));
  // A reversal takes the line out of every total.
  setDeal(repo, { isClosed: false, isWon: false });
  await recomputeCredits({}, deps);
  assert.equal((await ledgerGet({}, deps)).totals.total, 2000);
  assert.equal((await ledgerGet({ period: '2026-Q4' }, deps)).totals.total, 0);
});

test('payout and attribution exports have the documented columns', async () => {
  const { repo, deps } = await twoPartners();
  repo.s.credits[1].amountSource = 'estimate';
  const p = await exportPayout({ period: '2026-Q3' }, deps);
  const lines = p.csv.trim().split('\r\n');
  assert.equal(p.filename, 'batsy-payout-2026-Q3.csv');
  assert.equal(lines[0], 'Period,Partner Id,Partner,Registration,Opportunity Id,Close Date,Type,Deal Amount,Currency,Rate,Credit,Note');
  assert.equal(lines[1], '2026-Q3,partner-a,Partner A,REG-1,D1,2026-07-31,sourced,100000,USD,0.1,10000,');
  assert.match(lines[2], /Amount estimated from the registration band/);
  const a = await exportAttribution({ period: '2026-Q3' }, deps);
  const al = a.csv.trim().split('\r\n');
  assert.equal(a.filename, 'batsy-attribution-2026-Q3.csv');
  assert.equal(al[0], 'Opportunity Id,Partner Id,Partner Attribution,Registration Key');
  assert.deepEqual(al.slice(1).sort(), ['D1,partner-a,Sourced,REG-1', 'D2,partner-b,Influenced,REG-2']);
  assert.equal((await exportAttribution({ period: '2026-Q1' }, deps)).csv.trim().split('\r\n').length, 1);
});

test('scorecard counts registrations, wins, rates and cycle time per partner', async () => {
  const { repo, deps } = await twoPartners();
  repo.s.regs.set('REG-3', reg({ regKey: 'REG-3', status: 'rejected', decisionType: null, decision: 'REJECT_EXISTING_DEAL', dealId: null, domain: 'x.com' }));
  const { partners } = await scorecard({}, deps);
  const a = partners.find((p) => p.partnerId === 'partner-a');
  assert.deepEqual([a.registrations, a.accepted, a.rejected, a.won, a.winRate, a.sourced, a.influenced, a.avgCycleDays], [2, 1, 1, 1, 100, 10000, 0, 30]);
  const b = partners.find((p) => p.partnerId === 'partner-b');
  assert.deepEqual([b.registrations, b.won, b.influenced, b.avgCycleDays], [1, 1, 2000, 50]);
});
