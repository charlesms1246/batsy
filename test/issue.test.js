import test from 'node:test';
import assert from 'node:assert/strict';
import { issueCheck } from '../src/services/issue.js';
import { fakeRepo, fakeJira } from './fakes.js';

const reg = { regKey: 'REG-1', issueId: '1001', partnerId: 'partner-a', domain: 'globex.com', status: 'pending', verdict: 'CONFLICT_DEAL', ownerAccountId: 'ae-1', customerName: 'Globex', snapshot: { verdict: 'CONFLICT_DEAL', openDealIds: ['DL-1'] } };

function world(live) {
  const repo = fakeRepo({ partners: [{ id: 'partner-a', name: 'Partner A', domain: 'a.example' }] });
  repo.s.regs.set('REG-1', reg);
  repo.s.accounts['globex.com'] = { domain: 'globex.com', name: 'Globex', isCustomer: false, deals: [{ dealId: 'DL-1', name: 'Globex deal', stage: 'Proposal', isClosed: false, amount: 72000, currency: 'USD', ownerAccountIds: ['ae-1'] }] };
  Object.assign(repo, { registrationsForDomain: async () => [reg], overlapsFor: async () => [], auditFor: async () => [] });
  const jira = { ...fakeJira(), getUser: async () => ({ displayName: 'Ann AE' }) };
  return { repo, jira, now: () => new Date('2026-07-10T00:00:00Z'), live: async () => live };
}

const liveDeal = { dealId: 'DL-1', graphId: 'ari:cloud:graph::deal/1', name: 'Globex deal', accountName: 'Globex', stage: 'Proposal', isClosed: false, isWon: false, amount: null, ownerAccountIds: [], partnerId: null, url: 'u' };
const liveRead = (extra = {}) => ({
  account: { domain: 'globex.com', accountName: 'Globex', accountType: 'Prospect' }, deals: [liveDeal], owners: [],
  messages: [{ id: 'm1', text: 'see REG-1', url: 'mu', createdAt: '2026-07-02T00:00:00Z' }],
  agreements: [{ partnerId: 'partner-a', title: 'Partner Agreement', url: 'au', signedAt: '2026-03-04T12:00:00Z' }],
  errors: [], dealsError: null, readAt: '2026-07-10T00:00:00Z', ...extra,
});

test('the panel maps the live read: deals keep amount and owner from the index, messages and agreement show', async () => {
  const out = await issueCheck({ issueKey: 'REG-1', accountId: 'ae-1', cloudId: 'c1' }, world(liveRead()));
  assert.equal(out.read.live, true);
  assert.equal(out.openDeals[0].amount, 72000);
  assert.equal(out.openDeals[0].owner.name, 'Ann AE');
  assert.equal(out.openDeals[0].owner.isYou, true);
  assert.deepEqual(out.teams, [{ author: 'Teams', at: '2026-07-02T00:00:00Z', text: 'see REG-1', url: 'mu', matchedBy: null }]);
  assert.deepEqual(out.agreement, { signedAt: '2026-03-04T12:00:00Z', label: 'Partner Agreement', url: 'au' });
  assert.equal(out.liveVerdict, 'CONFLICT_DEAL');
  assert.equal(out.diff.changed, false);
});

test('a failed messages read keeps the live deals and reports the error', async () => {
  const out = await issueCheck({ issueKey: 'REG-1', accountId: 'ae-1', cloudId: 'c1' }, world(liveRead({ errors: ['QUERY_NOT_FOUND'], messages: [] })));
  assert.equal(out.read.live, true);
  assert.deepEqual(out.read.errors, ['QUERY_NOT_FOUND']);
});

test('a failed deals read falls back to the index and says so', async () => {
  const out = await issueCheck({ issueKey: 'REG-1', accountId: 'ae-1', cloudId: 'c1' }, world(liveRead({ deals: [], dealsError: 'QUERY_NOT_FOUND', errors: ['QUERY_NOT_FOUND'] })));
  assert.equal(out.read.live, false);
  assert.equal(out.read.source, 'CRM index snapshot');
  assert.equal(out.openDeals.length, 1);
});
