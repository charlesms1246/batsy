import test from 'node:test';
import assert from 'node:assert/strict';
import { issueCheck } from '../src/services/issue.js';
import { graphStatus } from '../src/services/admin.js';
import { ledgerGet } from '../src/services/ledger.js';
import { querySourced, queryExpiring, queryWaitingOnAe } from '../src/rovo/actions.js';
import { issueLive } from '../src/graph/read.js';
import { runPage } from '../src/graph/gql.js';
import { demoSeed, demoIndexRows } from '../src/graph/demoSources.js';
import { fakeRepo, fakeJira } from './fakes.js';

// These run with no TWG_QUERY_* variables, as on a site where the queries are not registered yet.
for (const k of Object.keys(process.env)) if (k.startsWith('TWG_QUERY_')) delete process.env[k];

const reg = { regKey: 'REG-1', issueId: '1001', partnerId: 'partner-a', domain: 'globex.com', status: 'accepted', acceptedAt: '2026-07-01T00:00:00Z', protectedUntil: '2026-09-29T00:00:00Z', verdict: 'CONFLICT_DEAL', ownerAccountId: 'ae-1', customerName: 'Globex', snapshot: { verdict: 'CONFLICT_DEAL', openDealIds: ['DL-1'] } };

function world() {
  const repo = fakeRepo({ partners: [{ id: 'partner-a', name: 'Partner A', domain: 'a.example' }] });
  repo.s.regs.set('REG-1', reg);
  repo.s.accounts['globex.com'] = { domain: 'globex.com', name: 'Globex', isCustomer: false, deals: [{ dealId: 'DL-1', name: 'Globex deal', stage: 'Proposal', isClosed: false, amount: 72000, currency: 'USD', ownerAccountIds: ['ae-1'] }] };
  Object.assign(repo, { registrationsForDomain: async () => [reg], overlapsFor: async () => [], auditFor: async () => [], listDeals: async () => [], saveProbes: async () => {} });
  return { repo, jira: { ...fakeJira(), getUser: async () => ({ displayName: 'Ann AE' }) }, now: () => new Date('2026-07-10T00:00:00Z'), live: issueLive };
}

test('a missing query key and a transport failure both come back as "graph read unavailable"', async () => {
  const missing = await runPage('deals', ['ExternalDeal']);
  assert.match(missing.error, /^graph read unavailable: query deals is not registered \(TWG_QUERY_DEALS not set\)/);
  const broken = await runPage('deals', ['ExternalDeal'], { env: { TWG_QUERY_DEALS: 'k' }, asUser: async () => { throw new Error('socket hang up'); } });
  assert.equal(broken.error, 'graph read unavailable: socket hang up');
});

test('the issue panel works from SQL and says why the graph is not read', async () => {
  const out = await issueCheck({ issueKey: 'REG-1', accountId: 'ae-1', cloudId: 'c1' }, world());
  assert.equal(out.read.live, false);
  assert.equal(out.read.source, 'CRM index snapshot');
  assert.match(out.read.note, /^graph read unavailable: /);
  assert.equal(out.openDeals[0].amount, 72000);
  assert.equal(out.owner.name, 'Ann AE');
  for (const e of Object.values(out.evidence)) assert.equal(e.available, false);
  assert.match(out.evidence.looms.reason, /^graph read unavailable: /);
});

test('graph status reports every probe failing with the reason, without throwing', async () => {
  const out = await graphStatus({ accountId: 'ae-1', cloudId: 'c1' }, world());
  assert.equal(out.probes.length, 11);
  assert.ok(out.probes.every((p) => !p.ok));
  assert.match(out.unavailable, /^graph read unavailable: query \w+ is not registered/);
});

test('ledger and Rovo actions read SQL only', async () => {
  const { repo } = world();
  repo.s.credits.push({ id: 1, regKey: 'REG-1', partnerId: 'partner-a', creditType: 'sourced', credit: 7200, amount: 72000, currency: 'USD', period: '2026-Q3', closeDate: '2026-07-05', reversalOf: null });
  const ledger = await ledgerGet({ period: '2026-Q3' }, { repo });
  assert.ok(JSON.stringify(ledger).includes('7200'));
  const sourced = await querySourced({ period: '2026-Q3' }, { repo });
  assert.ok(JSON.stringify(sourced).includes('REG-1'));
  assert.ok(!(await queryExpiring({}, { repo, now: new Date('2026-07-10T00:00:00Z') })).error);
  assert.ok(!(await queryWaitingOnAe({}, { repo, now: new Date('2026-07-10T00:00:00Z') })).error);
});

test('demo index rows mirror the demo data so SQL has the accounts and deals', () => {
  const seed = demoSeed({ installerAccountId: 'inst' });
  const rows = demoIndexRows(seed);
  assert.equal(rows.length, seed.accounts.length);
  assert.equal(rows.reduce((n, r) => n + r.deals.length, 0), seed.deals.length);
  const globex = rows.find((r) => r.domain === 'globex.com');
  assert.ok(globex.deals.some((d) => !d.isClosed && d.partnerId == null && d.ownerAccountIds[0] === 'inst'));
});
