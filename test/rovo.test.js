import { test } from 'node:test';
import assert from 'node:assert/strict';
import { querySourced, queryExpiring, queryWhyRejected, queryWaitingOnAe, baseUrlFrom } from '../src/rovo/actions.js';
import { netLines, summarise } from '../src/core/credit.js';

const now = new Date('2027-02-10T12:00:00Z');
const partners = [{ id: 'A', name: 'Northwind Partners' }, { id: 'B', name: 'Contoso Channel' }];
const credits = [
  { id: 1, regKey: 'REG-1', partnerId: 'A', creditType: 'sourced', credit: 4800, currency: 'USD', closeDate: '2027-01-15', period: '2027-Q1', reversalOf: null },
  { id: 2, regKey: 'REG-2', partnerId: 'B', creditType: 'influenced', credit: 1200.5, currency: 'USD', closeDate: '2027-02-01', period: '2027-Q1', reversalOf: null },
  { id: 3, regKey: 'REG-3', partnerId: 'A', creditType: 'sourced', credit: 900, currency: 'USD', closeDate: '2027-02-02', period: '2027-Q1', reversalOf: null },
  { id: 4, regKey: 'REG-3', partnerId: 'A', creditType: 'sourced', credit: -900, currency: 'USD', closeDate: '2027-02-02', period: '2027-Q1', reversalOf: 3 },
  { id: 5, regKey: 'REG-9', partnerId: 'A', creditType: 'sourced', credit: 100, currency: 'USD', closeDate: '2026-11-02', period: '2026-Q4', reversalOf: null },
];
const regs = [
  { regKey: 'REG-10', partnerId: 'A', domain: 'a.com', status: 'accepted', protectedUntil: '2027-02-14T00:00:00.000Z', extended: false, createdAt: '2026-11-01T00:00:00.000Z' },
  { regKey: 'REG-11', partnerId: 'B', domain: 'b.com', status: 'accepted', protectedUntil: '2027-04-01T00:00:00.000Z', createdAt: '2026-11-01T00:00:00.000Z' },
  { regKey: 'REG-12', partnerId: 'B', domain: 'c.com', status: 'accepted', protectedUntil: '2027-02-11T00:00:00.000Z', createdAt: '2026-11-01T00:00:00.000Z' },
  { regKey: 'REG-20', partnerId: 'A', domain: 'd.com', status: 'pending', verdict: 'CONFLICT_DEAL', ownerAccountId: 'acc-1', createdAt: '2027-02-05T12:00:00.000Z' },
  { regKey: 'REG-21', partnerId: 'A', domain: 'e.com', status: 'pending', verdict: 'CLEAR', ownerAccountId: null, createdAt: '2027-02-05T12:00:00.000Z' },
  { regKey: 'REG-22', partnerId: 'B', domain: 'f.com', status: 'pending', verdict: 'CONFLICT_DEAL', ownerAccountId: null, createdAt: '2027-02-05T12:00:00.000Z' },
  { regKey: 'REG-30', partnerId: 'A', domain: 'g.com', status: 'rejected', decision: 'REJECT_EXISTING_DEAL', decisionReason: 'Deal OPP-7 is open', decidedBy: 'ava', decidedAt: '2027-02-02T00:00:00.000Z', verdict: 'CONFLICT_DEAL', duplicateOf: 'REG-5' },
];
const repo = {
  listPartners: async () => partners,
  listCredits: async ({ period } = {}) => credits.filter((c) => !period || c.period === period),
  listRegistrations: async ({ status } = {}) => regs.filter((r) => !status || [].concat(status).includes(r.status)),
  getRegistration: async (k) => regs.find((r) => r.regKey === k) ?? null,
};
const BASE = 'https://x.atlassian.net';

test('sourced: current quarter by default, net of reversals, equals summarise over netLines', async () => {
  const r = await querySourced({}, { repo, now, baseUrl: BASE });
  const expected = summarise(netLines(credits.filter((c) => c.period === '2027-Q1')), { A: partners[0], B: partners[1] });
  assert.equal(r.period, '2027-Q1');
  assert.equal(r.total, expected.total);
  assert.equal(r.total, 6000.5);
  assert.deepEqual(r.partners.map((p) => [p.partner, p.sourced, p.influenced, p.total]), expected.byPartner.map((p) => [p.name, p.sourced, p.influenced, p.total]));
  assert.equal(r.partners[0].credits[0].link, `${BASE}/browse/REG-1`);
  assert.ok(!JSON.stringify(r).includes('REG-3'), 'reversed line is netted out');
});

test('sourced: partner and period filters, bad input', async () => {
  const r = await querySourced({ partnerName: 'contoso', period: '2027-q1' }, { repo, now });
  assert.equal(r.partners.length, 1);
  assert.equal(r.total, 1200.5);
  assert.equal(r.partners[0].credits[0].link, '/browse/REG-2');
  assert.match((await querySourced({ period: 'last year' }, { repo, now })).error, /2027-Q1/);
  assert.deepEqual((await querySourced({ partnerName: 'nobody' }, { repo, now })).partners, ['Northwind Partners', 'Contoso Channel']);
  assert.equal((await querySourced({ period: '2025-Q2' }, { repo, now })).note, 'No credit lines in 2025-Q2.');
});

test('expiring: accepted only, within 7 days, soonest first, with days left', async () => {
  const r = await queryExpiring({}, { repo, now, baseUrl: BASE });
  assert.deepEqual(r.registrations.map((x) => [x.requestKey, x.daysLeft, x.protectedUntil, x.partner]), [['REG-12', 1, '2027-02-11', 'Contoso Channel'], ['REG-10', 4, '2027-02-14', 'Northwind Partners']]);
  assert.equal(r.registrations[0].link, `${BASE}/browse/REG-12`);
});

test('whyRejected: decision, reason, decider, verdict; validates the key', async () => {
  const r = await queryWhyRejected({ issueKey: 'reg-30' }, { repo, baseUrl: BASE });
  assert.equal(r.decision, 'REJECT_EXISTING_DEAL');
  assert.equal(r.reason, 'Deal OPP-7 is open');
  assert.equal(r.decidedBy, 'ava');
  assert.equal(r.verdict, 'CONFLICT_DEAL');
  assert.equal(r.duplicateOf.link, `${BASE}/browse/REG-5`);
  assert.match((await queryWhyRejected({ issueKey: 'nope' }, { repo })).error, /not a request key/);
  assert.match((await queryWhyRejected({ issueKey: 'REG-99' }, { repo })).error, /No registration/);
  assert.match((await queryWhyRejected({ issueKey: 'REG-20' }, { repo })).note, /no decision yet/);
});

test('waitingOnAe: pending CONFLICT_DEAL with an owner only', async () => {
  const r = await queryWaitingOnAe({}, { repo, now, baseUrl: BASE });
  assert.equal(r.count, 1);
  assert.deepEqual([r.registrations[0].requestKey, r.registrations[0].waitingDays, r.registrations[0].ownerMention], ['REG-20', 5, '[~accountid:acc-1]']);
});

test('base url comes from the action context, else relative', () => {
  assert.equal(baseUrlFrom({ context: { jira: { url: 'https://s.atlassian.net/browse/FAA-1' } } }), 'https://s.atlassian.net');
  assert.equal(baseUrlFrom({ context: { confluence: { url: 'https://s.atlassian.net/wiki/spaces/X' } } }), 'https://s.atlassian.net');
  assert.equal(baseUrlFrom({}), '');
  assert.equal(baseUrlFrom({ context: { jira: { url: 'not a url' } } }), '');
});
