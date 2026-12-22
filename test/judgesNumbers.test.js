import { test } from 'node:test';
import assert from 'node:assert/strict';
import { demoSeed, dealId } from '../src/graph/demoSources.js';
import { loadDemo } from '../src/services/admin.js';
import { simulateClose } from '../src/graph/push.js';
import { DEFAULT_RULES } from '../src/core/rules.js';
import { portalCheck } from '../src/services/portal.js';
import { intake, decideRegistration } from '../src/services/registrations.js';
import { recomputeCredits, ledgerGet, exportPayout, exportAttribution, scorecard } from '../src/services/ledger.js';
import { readPanelFields } from '../src/services/jira.js';
import { querySourced, queryExpiring, queryWhyRejected, queryWaitingOnAe } from '../src/rovo/actions.js';

// The judge walkthrough, run through the real services on the demo data set.
// Every expected value here is quoted in the walkthrough, so a code change that moves one fails this test.

const ME = 'judge-1';
const LOAD = new Date('2027-01-11T10:00:00Z');
const HOUR = 3600000;
const DAY = 86400000;

function world(load = LOAD) {
  const seed = demoSeed({ installerAccountId: ME });
  const feed = Object.fromEntries(seed.deals.map((d) => [d.dealId, { amount: d.amount, currency: d.currency }]));
  // The CRM index as a refresh writes it: the graph read has no amounts, so they come from the feed record.
  const accounts = {};
  for (const a of seed.accounts) accounts[a.domain] = { domain: a.domain, name: a.name, isCustomer: a.accountType === 'Customer', deals: [] };
  for (const d of seed.deals) accounts[d.domain].deals.push({ ...d, amountSource: 'feed' });
  const s = { regs: new Map(), credits: [], issues: new Map(), props: new Map(), clock: load, n: 0, state: { connector: { connectionId: 'c1' } } };
  const partners = [];
  const repo = {
    getRules: async () => ({ ...DEFAULT_RULES }),
    getIndexMeta: async () => ({ refreshedAt: load.toISOString() }),
    accountFor: async (d) => accounts[d] ?? null,
    listDeals: async () => Object.entries(accounts).flatMap(([dom, a]) => (a?.deals ?? []).map((d) => ({ ...d, domain: d.domain ?? dom }))),
    registrationsForDomain: async (d) => [...s.regs.values()].filter((r) => r.domain === d),
    insertRegistration: async (r) => { s.regs.set(r.regKey, { remindedDays: [], ...r }); },
    getRegistration: async (k) => s.regs.get(k) ?? null,
    updateRegistration: async (k, p, o = {}) => { const r = s.regs.get(k); if (!r || (o.onlyIfStatus && r.status !== o.onlyIfStatus)) return false; Object.assign(r, p); return true; },
    listRegistrations: async ({ status } = {}) => [...s.regs.values()].filter((r) => status == null || [].concat(status).includes(r.status)),
    partnersById: async () => Object.fromEntries(partners.map((p) => [p.id, p])),
    listPartners: async () => partners,
    partnerByOrgIds: async (ids) => partners.find((p) => ids.includes(p.orgId)) ?? null,
    feedAmounts: async (ids) => Object.fromEntries(ids.filter((id) => feed[id]).map((id) => [id, feed[id]])),
    // Same unique key as the credits table: (reg_key, deal_id, reversal_of, generation), reversal_of 0 for originals.
    insertCredit: async (l, dealRead) => {
      const key = (c) => [c.regKey, c.dealId, c.reversalOf ?? 0, c.generation ?? 0].join('|');
      if (s.credits.some((c) => key(c) === key(l))) return false;
      s.credits.push({ ...l, id: s.credits.length + 1, reversalOf: l.reversalOf ?? null, dealRead });
      return true;
    },
    listCredits: async ({ period, partnerId } = {}) => s.credits.filter((c) => (!period || c.period === period) && (!partnerId || c.partnerId === partnerId)),
    audit: async () => {},
    upsertPartner: async (p) => { const i = partners.findIndex((x) => x.id === p.id); if (i < 0) partners.push(p); else partners[i] = p; },
    recordFeedDeals: async () => {},
    startIndexRun: async () => {},
    writeIndexPage: async (rows) => { s.indexRows = rows; },
    finishIndexRun: async () => {},
    getState: async (k) => s.state[k] ?? null,
    setState: async (k, v) => { s.state[k] = v; },
  };
  const jira = {
    APP_PROPERTY_KEY: 'app', VERDICT_PROPERTY_KEY: 'v', STATUS_PROPERTY_KEY: 'st',
    isStaff: async (id) => id === ME,
    organizationsOf: async () => [],
    getIssueProperty: async (k, key) => s.props.get(`${k}|${key}`) ?? null,
    setIssueProperty: async (k, key, v) => { s.props.set(`${k}|${key}`, v); },
    readPanelFields,
    getIssue: async (k) => s.issues.get(k),
    listServiceDesks: async () => [{ id: '1', projectKey: 'REG', projectName: 'Partner Deals' }],
    createOrganization: async (name) => ({ id: `org-${name}` }),
    addOrganizationToServiceDesk: async () => {},
    listRequestTypes: async () => [{ name: 'Register a deal', issueTypeId: '10' }],
    createIssue: async () => {
      const key = `REG-${++s.n}`;
      s.issues.set(key, { key, id: String(10000 + s.n), fields: { reporter: { accountId: ME } } });
      return s.issues.get(key);
    },
    addComment: async () => {}, assignIssue: async () => {}, resolveIssue: async () => {}, createIssueLink: async () => {},
  };
  const now = () => s.clock;
  const deps = { repo, jira, now };
  // A portal request as the create panel stores it: one field per key.
  const submit = async (domain, actingFor) => {
    const { key } = await jira.createIssue();
    s.props.set(`${key}|app`, { fields: Object.entries({ domain, customerName: domain, amountBand: '50k–250k', closeQuarter: '2027-Q1', actingFor }).map(([k, value]) => ({ key: k, value })) });
    return intake(key, deps);
  };
  return { seed, accounts, s, repo, deps, submit, partners };
}

test('judge walkthrough numbers', async () => {
  const w = world();
  const { seed, s, deps } = w;

  // Step: Load demo sources
  const written = [];
  const write = async (_id, objs) => { written.push(...objs); return { accepted: objs.length, rejected: [] }; };
  const loaded = await loadDemo({ accountId: ME }, { ...deps, write });
  assert.equal(loaded.message, "Loaded 25 accounts, 40 deals, 2 partner organisations, 5 Teams-style messages mentioning REG-1 and 2 agreements. Partner A's registration is REG-1. Graph read unavailable (queries not registered), so the CRM index was seeded from the same demo data.");
  // No query keys in tests, so the demo also seeded the SQL index: 25 accounts carrying all 40 deals.
  assert.deepEqual([s.indexRows.length, s.indexRows.reduce((n, r) => n + r.deals.length, 0)], [25, 40]);
  assert.deepEqual([loaded.accepted, loaded.rejected, loaded.earlierKey], [73, 0, 'REG-1']);
  assert.deepEqual(written.filter((o) => o['atlassian:message']).map((o) => o.associations.set[0].values), Array(5).fill(['REG-1']));
  assert.deepEqual(w.partners.map((p) => [p.id, p.name]), [['partner-a', 'Partner A (demo)'], ['partner-b', 'Partner B (demo)']]);
  assert.equal(seed.accounts.filter((a) => a.accountType === 'Customer').length, 5);
  assert.equal(seed.deals.filter((d) => !d.isClosed).length, 25);
  assert.equal(seed.deals.filter((d) => d.isWon).length, 10);
  assert.deepEqual(seed.registrations, [{ partnerId: 'partner-a', domain: 'globex.com', registeredAt: '2026-05-20T10:00:00Z' }]);
  assert.deepEqual(seed.partners.map((p) => p.name), ['Partner A (demo)', 'Partner B (demo)']);
  assert.ok(!w.accounts['initrode.com']);
  const globex = seed.deals.filter((d) => d.domain === 'globex.com');
  assert.deepEqual(globex.map((d) => [d.dealId, d.stage, d.amount, d.partnerId, d.name]), [['DL-0002', 'Proposal', 72000, null, 'Globex Corporation expansion']]);
  assert.equal(dealId(1), 'DL-0002');

  // The seeded earlier registration: Partner A, accepted as sourced 10 days before the load, 90-day window.
  const r1 = s.regs.get('REG-1');
  assert.deepEqual([r1.partnerId, r1.domain, r1.status, r1.decision, r1.decisionType, r1.createdAt.toISOString(), r1.protectedUntil],
    ['partner-a', 'globex.com', 'accepted', 'ACCEPT_SOURCED', 'sourced', new Date(LOAD.getTime() - 10 * DAY).toISOString(), '2027-04-01T10:00:00.000Z']);
  // A second click reuses the same registration.
  assert.equal((await loadDemo({ accountId: ME }, { ...deps, write })).earlierKey, 'REG-1');

  // Step: as Partner B on the portal (staff acting for Partner B)
  s.clock = new Date(LOAD.getTime() + HOUR);
  const b1 = await portalCheck({ domain: 'globex.com', accountId: ME, actingFor: 'partner-b' }, deps);
  assert.equal(b1.answerCode, 'NEEDS_REVIEW');
  assert.equal(b1.message, 'Needs review: this account is already in an active sales process. You will hear within 3 business days.');
  assert.deepEqual(Object.keys(b1).sort(), ['answerCode', 'checkToken', 'domain', 'message', 'valid']);
  const b2 = await portalCheck({ domain: 'https://www.Initrode.com/about', accountId: ME, actingFor: 'partner-b' }, deps);
  assert.equal(b2.answerCode, 'NO_CONFLICT');
  assert.equal(b2.domain, 'initrode.com');
  assert.equal(b2.message, 'No conflict found. Decision within 3 business days.');
  const bad = await portalCheck({ domain: 'not a domain', accountId: ME, actingFor: 'partner-b' }, deps);
  assert.equal(bad.message, 'Enter the customer’s web domain, for example acme.com.');

  const r2 = await w.submit('globex.com', 'partner-b');
  assert.deepEqual([r2.regKey, r2.verdict, r2.status, r2.dealId, r2.ownerAccountId], ['REG-2', 'CONFLICT_PARTNER', 'pending', 'DL-0002', ME]);
  assert.deepEqual(r2.snapshot.rivalKeys, ['REG-1']);
  assert.deepEqual(r2.snapshot.openDealIds, ['DL-0002']);
  const r3 = await w.submit('initrode.com', 'partner-b');
  assert.deepEqual([r3.regKey, r3.verdict, r3.status, r3.decision, r3.dealId], ['REG-3', 'CLEAR', 'accepted', 'ACCEPT_SOURCED', null]);
  assert.equal(r3.protectedUntil, '2027-04-11T11:00:00.000Z');
  // Same domain again by Partner B: already registered, with its own key.
  const again = await portalCheck({ domain: 'initrode.com', accountId: ME, actingFor: 'partner-b' }, deps);
  assert.equal(again.message, 'You already registered this account (REG-3).');

  assert.deepEqual((await ledgerGet({}, deps)).queue, { pending: 1, waitingOnAe: 0, partnerConflicts: 1, protected: 2, expiringIn14Days: 0, creditLines: 0 });

  // Step: the agent decides REG-2 as co-sell; Partner A stays sourced.
  const d = await decideRegistration({ issueKey: 'REG-2', decision: 'ACCEPT_INFLUENCED', reason: 'Co-sell: Partner A sourced', accountId: ME }, deps);
  assert.deepEqual([d.status, d.decisionType, d.protectedUntil], ['accepted', 'influenced', '2027-04-11T11:00:00.000Z']);

  let ledger = await ledgerGet({}, deps);
  assert.deepEqual(ledger.queue, { pending: 0, waitingOnAe: 0, partnerConflicts: 0, protected: 3, expiringIn14Days: 0, creditLines: 0 });

  // Step: Simulate CRM close of DL-0002 (won)
  s.clock = new Date(LOAD.getTime() + 2 * HOUR);
  const closed = await simulateClose({ dealId: 'DL-0002', won: true }, { installerAccountId: ME, connectionId: 'c1', now: () => s.clock.getTime(), write: async (_id, o) => ({ accepted: o.length, rejected: [] }) });
  assert.equal(closed.ok, true);
  assert.deepEqual([closed.row.stage, closed.row.amount, closed.row.closedAt], ['Closed Won', 72000, '2027-01-11T12:00:00.000Z']);
  w.accounts['globex.com'].deals = [{ ...closed.row, amountSource: 'feed' }];
  const rc = await recomputeCredits({ accountId: ME }, deps);
  assert.deepEqual(rc, { created: 2, reversed: 0, checked: 3 });
  const lines = s.credits.map((l) => [l.regKey, l.partnerId, l.creditType, l.amount, l.rate, l.credit, l.period, l.closeDate, l.amountSource]);
  assert.deepEqual(lines, [
    ['REG-1', 'partner-a', 'sourced', 72000, 0.1, 7200, '2027-Q1', '2027-01-11', 'feed'],
    ['REG-2', 'partner-b', 'influenced', 72000, 0.05, 3600, '2027-Q1', '2027-01-11', 'feed'],
  ]);
  // A second recompute writes nothing new.
  assert.deepEqual(await recomputeCredits({ accountId: ME }, deps), { created: 0, reversed: 0, checked: 3 });

  ledger = await ledgerGet({ period: '2027-Q1' }, deps);
  assert.deepEqual(ledger.queue, { pending: 0, waitingOnAe: 0, partnerConflicts: 0, protected: 3, expiringIn14Days: 0, creditLines: 2 });
  assert.deepEqual(ledger.credits.map((r) => [r.partnerName, r.sourced, r.influenced, r.total, r.lines]), [['Partner A (demo)', 7200, 0, 7200, 1], ['Partner B (demo)', 0, 3600, 3600, 1]]);
  assert.equal(ledger.totals.total, 10800);

  const payout = await exportPayout({ period: '2027-Q1' }, deps);
  assert.equal(payout.filename, 'batsy-payout-2027-Q1.csv');
  assert.equal(payout.csv, [
    'Period,Partner Id,Partner,Registration,Opportunity Id,Close Date,Type,Deal Amount,Currency,Rate,Credit,Note',
    '2027-Q1,partner-a,Partner A (demo),REG-1,DL-0002,2027-01-11,sourced,72000,USD,0.1,7200,',
    '2027-Q1,partner-b,Partner B (demo),REG-2,DL-0002,2027-01-11,influenced,72000,USD,0.05,3600,',
  ].join('\r\n') + '\r\n');
  const attribution = await exportAttribution({ period: '2027-Q1' }, deps);
  assert.equal(attribution.filename, 'batsy-attribution-2027-Q1.csv');
  assert.equal(attribution.csv, [
    'Opportunity Id,Partner Id,Partner Attribution,Registration Key',
    'DL-0002,partner-a,Sourced,REG-1',
    'DL-0002,partner-b,Influenced,REG-2',
  ].join('\r\n') + '\r\n');

  const sc = await scorecard({}, deps);
  assert.deepEqual(sc.partners.map((p) => [p.name, p.registrations, p.accepted, p.won, p.winRate, p.sourced, p.influenced, p.avgCycleDays]), [
    ['Partner A (demo)', 1, 1, 1, 100, 7200, 0, 10],
    ['Partner B (demo)', 2, 2, 1, 50, 0, 3600, 0],
  ]);

  // Optional step: Partner B registers acme.com, which has an open deal and no partner: routed to its owner.
  const r4 = await w.submit('acme.com', 'partner-b');
  assert.deepEqual([r4.regKey, r4.verdict, r4.status, r4.dealId, r4.ownerAccountId], ['REG-4', 'CONFLICT_DEAL', 'pending', 'DL-0001', ME]);
  assert.equal((await portalCheck({ domain: 'acme.com', accountId: ME, actingFor: 'partner-a' }, deps)).answerCode, 'NEEDS_REVIEW');
  assert.equal((await portalCheck({ domain: 'hooli.com', accountId: ME, actingFor: 'partner-a' }, deps)).message, "Existing customer: reviewed under the programme's expansion rule.");
  assert.deepEqual((await ledgerGet({}, deps)).queue, { pending: 1, waitingOnAe: 1, partnerConflicts: 0, protected: 3, expiringIn14Days: 0, creditLines: 2 });

  // Step: Rovo, asked on the same day
  const rovo = { repo: w.repo, now: s.clock, baseUrl: 'https://site.atlassian.net' };
  const src = await querySourced({}, rovo);
  assert.deepEqual([src.period, src.total], ['2027-Q1', 10800]);
  assert.deepEqual(src.partners.map((p) => [p.partner, p.sourced, p.influenced, p.total, p.credits.map((c) => c.requestKey).join()]), [
    ['Partner A (demo)', 7200, 0, 7200, 'REG-1'],
    ['Partner B (demo)', 0, 3600, 3600, 'REG-2'],
  ]);
  const onlyA = await querySourced({ partnerName: 'partner a' }, rovo);
  assert.deepEqual([onlyA.total, onlyA.partners[0].credits[0].link], [7200, 'https://site.atlassian.net/browse/REG-1']);
  const exp = await queryExpiring({}, rovo);
  assert.deepEqual([exp.count, exp.note], [0, 'No accepted registration expires in the next 7 days.']);
  const why = await queryWhyRejected({ issueKey: 'REG-2' }, rovo);
  assert.deepEqual([why.status, why.decision, why.reason, why.decidedBy, why.verdict], ['accepted', 'ACCEPT_INFLUENCED', 'Co-sell: Partner A sourced', ME, 'CONFLICT_PARTNER']);
  const why3 = await queryWhyRejected({ issueKey: 'reg-3' }, rovo);
  assert.deepEqual([why3.decision, why3.reason, why3.decidedBy, why3.verdict], ['ACCEPT_SOURCED', 'No conflict', 'batsy', 'CLEAR']);
  const ae = await queryWaitingOnAe({}, rovo);
  assert.deepEqual(ae.registrations.map((r) => [r.requestKey, r.partner, r.customerDomain, r.ownerMention, r.waitingDays]), [['REG-4', 'Partner B (demo)', 'acme.com', `[~accountid:${ME}]`, 0]]);
});

test('a never-refreshed CRM index turns "No conflict" into "Needs review"', async () => {
  const w = world();
  w.repo.getIndexMeta = async () => null;
  const r = await portalCheck({ domain: 'initrode.com', accountId: ME, actingFor: 'partner-b' }, w.deps);
  assert.equal(r.answerCode, 'NEEDS_REVIEW');
});

// Production as it stands: demo loaded in 2026-Q4, DL-0002 already closed won, so Partner A's
// seeded registration already holds 7,200 in 2026-Q4. A judge then works in 2027-Q1.
test('production walkthrough numbers', async () => {
  const load = new Date('2026-12-21T10:00:00Z');
  const w = world(load);
  const { s, deps } = w;
  const close = (dealId, won = true) => simulateClose({ dealId, won }, { installerAccountId: ME, connectionId: 'c1', now: () => s.clock.getTime(), write: async (_id, o) => ({ accepted: o.length, rejected: [] }) });
  const apply = (row) => {
    const acct = w.accounts[row.domain];
    acct.deals = acct.deals.map((d) => (d.dealId === row.dealId ? { ...row, amountSource: 'feed' } : d));
  };
  const write = async (_id, o) => ({ accepted: o.length, rejected: [] });
  const { earlierKey: seeded } = await loadDemo({ accountId: ME }, { ...deps, write });
  s.clock = new Date(load.getTime() + HOUR);
  apply((await close('DL-0002')).row);
  await recomputeCredits({ accountId: ME }, deps);
  assert.deepEqual(s.credits.map((l) => [l.regKey, l.creditType, l.credit, l.period]), [[seeded, 'sourced', 7200, '2026-Q4']]);
  assert.equal(s.regs.get(seeded).protectedUntil, '2027-03-11T10:00:00.000Z');

  // The judge, in January 2027, opens the Partner ledger (which refreshes the index), then acts as Partner B.
  s.clock = new Date('2027-01-12T09:00:00Z');
  w.repo.getIndexMeta = async () => ({ refreshedAt: s.clock.toISOString() });
  assert.equal((await portalCheck({ domain: 'globex.com', accountId: ME, actingFor: 'partner-b' }, deps)).answerCode, 'NEEDS_REVIEW');
  const g = await w.submit('globex.com', 'partner-b');
  assert.deepEqual([g.verdict, g.status, g.dealId, g.ownerAccountId], ['CONFLICT_PARTNER', 'pending', null, null]);
  assert.deepEqual(g.snapshot.rivalKeys, [seeded]);
  await decideRegistration({ issueKey: g.regKey, decision: 'ACCEPT_INFLUENCED', reason: 'Co-sell: Partner A sourced', accountId: ME }, deps);

  const sc = await portalCheck({ domain: 'stark-industries.com', accountId: ME, actingFor: 'partner-b' }, deps);
  assert.equal(sc.message, 'No conflict found. Decision within 3 business days.');
  const st = await w.submit('stark-industries.com', 'partner-b');
  assert.deepEqual([st.verdict, st.status, st.decision, st.decisionType, st.dealId], ['CLEAR_ATTACHED', 'accepted', 'ACCEPT_SOURCED', 'sourced', 'DL-0007']);
  const i = await w.submit('initrode.com', 'partner-b');
  assert.deepEqual([i.verdict, i.status], ['CLEAR', 'accepted']);

  s.clock = new Date('2027-01-12T10:00:00Z');
  apply((await close('DL-0007')).row);
  assert.deepEqual(await recomputeCredits({ accountId: ME }, deps), { created: 1, reversed: 0, checked: 4 });
  assert.deepEqual(s.credits.slice(1).map((l) => [l.regKey, l.partnerId, l.creditType, l.amount, l.rate, l.credit, l.period, l.closeDate]),
    [[st.regKey, 'partner-b', 'sourced', 120000, 0.1, 12000, '2027-Q1', '2027-01-12']]);
  // The co-sell registration on globex gets nothing: its deal closed before it was registered.
  assert.equal(s.credits.some((l) => l.regKey === g.regKey), false);

  const ledger = await ledgerGet({ period: '2027-Q1' }, deps);
  assert.deepEqual(ledger.queue, { pending: 0, waitingOnAe: 0, partnerConflicts: 0, protected: 4, expiringIn14Days: 0, creditLines: 2 });
  assert.deepEqual(ledger.credits.map((r) => [r.partnerName, r.sourced, r.influenced, r.total]), [['Partner B (demo)', 12000, 0, 12000]]);
  assert.deepEqual(ledger.periods, ['2027-Q1', '2026-Q4']);
  assert.equal((await exportPayout({ period: '2027-Q1' }, deps)).csv.split('\r\n')[1], `2027-Q1,partner-b,Partner B (demo),${st.regKey},DL-0007,2027-01-12,sourced,120000,USD,0.1,12000,`);
  assert.equal((await exportAttribution({ period: '2027-Q1' }, deps)).csv.split('\r\n').slice(1, -1).join('|'), `DL-0007,partner-b,Sourced,${st.regKey}`);
  assert.equal((await exportPayout({ period: '2026-Q4' }, deps)).csv.split('\r\n')[1], `2026-Q4,partner-a,Partner A (demo),${seeded},DL-0002,2026-12-21,sourced,72000,USD,0.1,7200,`);

  assert.deepEqual((await scorecard({}, deps)).partners.map((p) => [p.name, p.registrations, p.accepted, p.won, p.winRate, p.sourced, p.influenced, p.avgCycleDays]), [
    ['Partner A (demo)', 1, 1, 1, 100, 7200, 0, 10],
    ['Partner B (demo)', 3, 3, 1, 33.3, 12000, 0, 0],
  ]);
  const rovo = { repo: w.repo, now: s.clock, baseUrl: '' };
  assert.deepEqual((await querySourced({}, rovo)).partners.map((p) => [p.partner, p.sourced, p.total]), [['Partner B (demo)', 12000, 12000]]);
  assert.equal((await querySourced({ period: '2026-Q4' }, rovo)).total, 7200);

});
