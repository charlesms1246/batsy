import test from 'node:test';
import assert from 'node:assert/strict';
import { runPage } from '../src/graph/gql.js';
import { readIndexPage, issueLive } from '../src/graph/read.js';
import { dealObject } from '../src/graph/objects.js';
import { indexRefreshPage } from '../src/services/admin.js';
import { fakeRepo, fakeJira } from './fakes.js';

const page = (key, nodes) => ({ data: { customQuery: { edges: nodes.map((n) => ({ node: { columns: [{ key, value: { data: n } }] } })), pageInfo: { hasNextPage: false } } } });
const ENV = { TWG_QUERY_ORGS: 'o', TWG_QUERY_DEALS_OWNERS: 'do', TWG_QUERY_DEALS: 'd' };

test('deal descriptions carry the account domain and the partner', () => {
  const o = dealObject({ dealId: 'DL-1', name: 'Globex expansion', domain: 'globex.com', partnerId: 'partner-a', accountName: 'Globex', stage: 'Proposal', createdAt: 't' });
  assert.equal(o.description, 'Globex expansion acct:globex.com partner:partner-a');
});

test('two concurrent calls that both hit the same PII field both retry and succeed', async () => {
  // Both first attempts are sent before either learns the field is refused.
  let sent = 0;
  let release;
  const bothSent = new Promise((r) => { release = r; });
  const asUser = async (q) => {
    if (q.includes(' url ') && q.includes('ExternalDeal')) {
      if (++sent === 2) release();
      await bothSent;
      return { errors: [{ message: "Field 'ExternalDeal.url' is classified as PII and is not available to this client" }] };
    }
    return page('d', [{ id: 'g1', externalId: 'DL-1' }]);
  };
  const [a, b] = await Promise.all([runPage('deals', ['ExternalDeal'], { env: ENV, asUser }), runPage('deals', ['ExternalDeal'], { env: ENV, asUser })]);
  assert.equal(a.error, undefined);
  assert.equal(b.error, undefined);
  assert.equal(b.rows.length, 1);
});

test('the index links deals to accounts by the acct token when accountName is withheld', async () => {
  const asUser = async (_q, v) => (v.queryKey === 'o'
    ? page('o', [{ externalId: 'acct:globex.com', displayName: 'Globex Corporation', accountType: 'Prospect' }])
    : page('d', [{ id: 'g1', externalId: 'DL-0002', displayName: 'Globex expansion', description: 'Globex expansion acct:globex.com', stage: 'Proposal', isClosed: false }]));
  const orgs = await readIndexPage({}, { env: ENV, asUser });
  const deals = await readIndexPage({ cursor: orgs.nextCursor }, { env: ENV, asUser });
  assert.equal(deals.unmapped, 0);
  assert.equal(deals.dealsRead, 1);
  assert.deepEqual(deals.rows.map((r) => [r.domain, r.deals.map((d) => d.dealId)]), [['globex.com', ['DL-0002']]]);
  const live = await issueLive({ domain: 'globex.com', issueKey: 'REG-1' }, { env: ENV, asUser });
  assert.deepEqual(live.deals.map((d) => d.dealId), ['DL-0002']);
  assert.equal(live.dealsError, null);
});

test('a full refresh that maps no deals keeps the existing deals and says why', async () => {
  const repo = fakeRepo();
  repo.s.meta = { deals: 40, refreshedAt: '2026-12-01T00:00:00Z' };
  let i = 0;
  const readPage = async () => (++i === 1
    ? { rows: [{ domain: 'globex.com', deals: [] }], nextCursor: { phase: 'deals' }, done: false }
    : { rows: [], unmapped: 40, nextCursor: null, done: true, ownerPath: 'owns-deals' });
  const deps = { repo, jira: fakeJira(), readPage };
  const first = await indexRefreshPage({ accountId: 'ae-1' }, deps);
  const last = await indexRefreshPage({ cursor: first.cursor, accountId: 'ae-1' }, deps);
  assert.equal(last.done, true);
  assert.equal(repo.s.calls.filter((c) => c[0] === 'prune').length, 0);
  assert.match(last.unavailable, /none could be linked to an account/);
});

test('the deal owner comes from the user node accountId, its ARI, or the description token', async () => {
  const { mapDeal } = await import('../src/graph/read.js');
  const o = dealObject({ dealId: 'DL-1', name: 'G', domain: 'globex.com', ownerAccountIds: ['712020:ab-cd'], stage: 'Proposal', createdAt: 't' });
  assert.equal(o.description, 'G acct:globex.com owner:712020:ab-cd');
  assert.deepEqual(mapDeal({ externalId: 'DL-1', description: o.description }).ownerAccountIds, ['712020:ab-cd']);
  assert.deepEqual(mapDeal({ externalId: 'DL-1' }, { id: 'opaque-node-id', accountId: '5b10:x' }).ownerAccountIds, ['5b10:x']);
  assert.deepEqual(mapDeal({ externalId: 'DL-1' }, { id: 'ari:cloud:identity::user/712020:ef' }).ownerAccountIds, ['712020:ef']);
});

test('messages fall back to a whole-word issue-key match when the mention relationship gives nothing', async () => {
  const { readMessages } = await import('../src/graph/read.js');
  const asUser = async (_q, v) => (v.queryKey === 'm'
    ? page('m', [])
    : page('m', [{ externalId: 'msg-1', description: 'Partner A shared the intro, tracking it in REG-1.' }, { externalId: 'msg-2', description: 'see REG-12' }, { externalId: 'msg-3', description: 'nothing' }]));
  const env = { TWG_QUERY_MESSAGES: 'm', TWG_QUERY_MESSAGES_ALL: 'all' };
  const r = await readMessages({ issueAri: 'ari:x', issueKey: 'REG-1' }, { env, asUser });
  assert.deepEqual(r.items.map((m) => [m.id, m.matchedBy]), [['msg-1', 'issue key in text']]);
  // Typed hits win and carry no fallback label.
  const typed = await readMessages({ issueAri: 'ari:x', issueKey: 'REG-1' }, { env, asUser: async () => page('m', [{ externalId: 'msg-9', description: 'x' }]) });
  assert.deepEqual(typed.items.map((m) => [m.id, m.matchedBy]), [['msg-9', undefined]]);
  // Without the fallback query the typed result (empty) stands.
  const none = await readMessages({ issueAri: 'ari:x', issueKey: 'REG-1' }, { env: { TWG_QUERY_MESSAGES: 'm' }, asUser });
  assert.equal(none.items.length, 0);
  assert.match(none.error, /messagesAll is not registered/);
});

test('rows without a deal column are skipped, not fatal', async () => {
  const { mapDeal } = await import('../src/graph/read.js');
  assert.equal(mapDeal(undefined, { id: 'u' }), null);
});

test('every graph mapper tolerates a missing node', async () => {
  const { mapOrg, mapMessage, mapAgreement } = await import('../src/graph/read.js');
  assert.equal(mapOrg(undefined), null);
  assert.equal(mapMessage(undefined), null);
  assert.equal(mapAgreement(undefined), null);
});
