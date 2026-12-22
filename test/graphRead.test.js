import test from 'node:test';
import assert from 'node:assert/strict';
import { mapOrg, mapDeal, mergeDeals, groupByDomain, partnerOf, mapMessage, mapAgreement, readIndexPage } from '../src/graph/read.js';

test('mapOrg takes the domain from externalId when url is a CRM link', () => {
  const o = mapOrg({ displayName: 'Globex Corporation', externalId: 'acct:globex.com', url: 'https://crm.example.com/accounts/globex.com', accountType: 'Prospect' });
  assert.deepEqual(o, { domain: 'globex.com', accountId: 'acct:globex.com', status: null, accountName: 'Globex Corporation', accountType: 'Prospect', isCustomer: false, deals: [] });
});

test('mapOrg prefers websiteUrl and normalises it', () => {
  assert.equal(mapOrg({ displayName: 'X', websiteUrl: 'https://www.Shop.Acme.co.uk/about', accountType: 'Customer' }).domain, 'acme.co.uk');
  assert.equal(mapOrg({ displayName: 'X', accountType: 'Customer' }).isCustomer, true);
});

test('mapOrg uses a non-CRM url host and rejects salesforce hosts', () => {
  assert.equal(mapOrg({ displayName: 'N', url: 'https://acme.com/' }).domain, 'acme.com');
  assert.equal(mapOrg({ displayName: 'N', url: 'https://acme.my.salesforce.com/001' }).domain, null);
});

test('mapDeal reads stage, close state, owner and partner', () => {
  const d = mapDeal(
    { externalId: 'DL-1', accountName: 'Globex', stage: 'Closed Won', status: 'WON', isClosed: true, dealClosedAt: '2026-07-01T00:00:00Z', description: 'x acct:globex.com partner:partner-a', lastUpdatedAt: '2026-07-01T00:00:00Z' },
    { id: 'ari:cloud:identity::user/712020:abc' },
  );
  assert.deepEqual(d, { dealId: 'DL-1', graphId: null, name: null, url: null, accountName: 'Globex', domain: 'globex.com', stage: 'Closed Won', isClosed: true, isWon: true, closedAt: '2026-07-01T00:00:00Z', amount: null, currency: null, ownerAccountIds: ['712020:abc'], partnerId: 'partner-a', lastUpdatedAt: '2026-07-01T00:00:00Z' });
});

test('mapDeal infers closed and lost from stage and status when isClosed is absent', () => {
  const d = mapDeal({ externalId: 'D', stage: 'Closed Lost', status: 'LOST' });
  assert.equal(d.isClosed, true);
  assert.equal(d.isWon, false);
  assert.equal(mapDeal({ externalId: 'D', stage: 'Proposal', status: 'OPEN' }).isClosed, false);
});

test('partnerOf prefers the extended value over the description token', () => {
  assert.equal(partnerOf({ entityExtendedValues: [{ fieldId: 'partner', fieldValue: 'partner-b' }], description: 'partner:partner-a' }), 'partner-b');
  assert.equal(partnerOf({ description: 'nothing' }), null);
});

test('mergeDeals unions owners of the same deal', () => {
  const m = mergeDeals([
    { dealId: 'D', ownerAccountIds: ['a'] },
    { dealId: 'D', ownerAccountIds: ['b', 'a'] },
    { dealId: 'E', ownerAccountIds: [] },
  ]);
  assert.equal(m.length, 2);
  assert.deepEqual(m[0].ownerAccountIds, ['a', 'b']);
});

test('groupByDomain groups by resolved domain and counts unmapped', () => {
  const g = groupByDomain(
    [{ dealId: '1', accountName: 'Globex', ownerAccountIds: [] }, { dealId: '2', accountName: 'globex', ownerAccountIds: [] }, { dealId: '3', accountName: 'Ghost', ownerAccountIds: [] }],
    { globex: 'globex.com' },
  );
  assert.equal(g.unmapped, 1);
  assert.equal(g.rows.length, 1);
  assert.equal(g.rows[0].domain, 'globex.com');
  assert.equal(g.rows[0].deals.length, 2);
  assert.equal(g.rows[0].deals[0].accountName, undefined);
});

test('mapMessage and mapAgreement', () => {
  assert.deepEqual(mapMessage({ externalId: 'm1', description: 'hi REG-1', url: 'u', createdAt: 't' }), { id: 'm1', text: 'hi REG-1', url: 'u', createdAt: 't' });
  assert.deepEqual(mapAgreement({ displayName: 'Partner Agreement partner:partner-a', url: 'u', lastUpdatedAt: '2026-03-04T12:00:00Z' }), { partnerId: 'partner-a', title: 'Partner Agreement', url: 'u', signedAt: '2026-03-04T12:00:00Z' });
  assert.equal(mapAgreement({ displayName: 'Random doc' }), null);
});

// A fake graph: three pages of orgs would be overkill, so use one page each.
const edge = (cols) => ({ node: { columns: Object.entries(cols).map(([key, data]) => ({ key, value: { __typename: 'CypherQueryResultNode', id: 'x', data } })) } });
const fakeGraph = (responses) => async (_q, vars) => {
  const r = responses[vars.queryKey];
  return r ? { data: { customQuery: { edges: r.map(edge), pageInfo: { hasNextPage: false, endCursor: null } } } } : { errors: [{ extensions: { code: 'QUERY_NOT_FOUND' } }] };
};
const env = { TWG_QUERY_ORGS: 'orgs', TWG_QUERY_DEALS: 'deals', TWG_QUERY_DEALS_OWNERS: 'owners' };

test('readIndexPage scans orgs, then deals with the owns-deals path', async () => {
  const asUser = fakeGraph({
    orgs: [{ o: { displayName: 'Globex', externalId: 'acct:globex.com', accountType: 'Prospect' } }],
    owners: [{ d: { externalId: 'DL-2', accountName: 'Globex', stage: 'Proposal', status: 'OPEN', isClosed: false }, u: { id: 'ari:cloud:identity::user/u1' } }],
  });
  const p1 = await readIndexPage({}, { env, asUser });
  assert.equal(p1.rows[0].domain, 'globex.com');
  assert.equal(p1.done, false);
  const p2 = await readIndexPage({ cursor: p1.nextCursor }, { env, asUser });
  assert.equal(p2.done, true);
  assert.equal(p2.ownerPath, 'owns-deals');
  assert.deepEqual(p2.rows[0].deals[0].ownerAccountIds, ['u1']);
});

test('readIndexPage falls back to the deals-only path when the owners query fails', async () => {
  const asUser = fakeGraph({ orgs: [], deals: [{ d: { externalId: 'DL-2', accountName: 'Globex', stage: 'Proposal' } }] });
  const p = await readIndexPage({ cursor: { phase: 'deals', after: null, names: { globex: 'globex.com' }, ownerPath: null } }, { env, asUser });
  assert.equal(p.ownerPath, 'owners-property');
  assert.equal(p.rows[0].deals.length, 1);
});

test('readIndexPage reports an error when no query is registered', async () => {
  const p = await readIndexPage({}, { env: {}, asUser: async () => ({}) });
  assert.match(p.error, /not registered/);
});
