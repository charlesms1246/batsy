import test from 'node:test';
import assert from 'node:assert/strict';
import { hubspotToPayload, pushHubspot, parseCsv, csvToObjects, importCsv } from '../src/graph/hubspot.js';
import { readIndexPage } from '../src/graph/read.js';

const now = () => Date.parse('2026-12-01T00:00:00Z');
const capture = () => { const calls = []; return { calls, write: async (c, o) => { calls.push(o); return { accepted: o.length, rejected: [] }; } }; };

test('hubspot flat and nested bodies map to the same payload', () => {
  const flat = { hs_object_id: '77', dealname: 'Big', dealstage: 'closedwon', amount: '5000', closedate: '2026-11-30T00:00:00Z', company_domain: 'https://www.Acme.com/', company_name: 'Acme', partner: 'partner-a' };
  const nested = { object: { objectId: 77, properties: Object.fromEntries(Object.entries(flat).map(([k, v]) => [k, { value: v }])) } };
  const a = hubspotToPayload(flat, now);
  const b = hubspotToPayload(nested, now);
  assert.deepEqual(a, b);
  assert.equal(a.payload.dealId, 'hs-77');
  assert.equal(a.payload.domain, 'acme.com');
  assert.equal(a.payload.stage, 'Closed Won');
  assert.equal(a.payload.isWon, true);
  assert.equal(a.payload.partnerId, 'partner-a');
});

test('hubspot rejects a body without a usable domain', () => {
  assert.equal(hubspotToPayload({ hs_object_id: '1', dealname: 'x', dealstage: 'contractsent', company_domain: 'localhost' }).ok, false);
});

test('one hubspot push writes the account and the deal', async () => {
  const w = capture();
  const r = await pushHubspot({ hs_object_id: '9', dealname: 'D', dealstage: 'contractsent', company_domain: 'acme.com', company_name: 'Acme' }, { connectionId: 'c', write: w.write, now });
  assert.equal(r.ok, true);
  assert.equal(w.calls.length, 2);
  assert.ok(w.calls[0][0]['atlassian:customer-org']);
  assert.equal(w.calls[1][0]['atlassian:deal'].stage, 'Negotiation');
});

test('parseCsv handles quotes, commas and CRLF', () => {
  assert.deepEqual(parseCsv('a,"b,""c""",d\r\n1,2,3\n'), [['a', 'b,"c"', 'd'], ['1', '2', '3']]);
});

const CSV = 'Account Name,Domain,Account Type,Deal Id,Deal Name,Stage,Amount,Currency,Partner Id,Close Date\n' +
  'Acme,acme.com,Customer,D1,Acme renewal,Closed Won,1000,EUR,partner-a,2026-10-01\n' +
  'Acme,www.acme.com,Customer,D2,Acme add-on,Proposal,500,,,\n' +
  'Bad,,Prospect,D3,No domain,Proposal,1,,,\n';

test('csv import builds one account per domain and reports bad rows', () => {
  const r = csvToObjects(CSV, now);
  assert.equal(r.accounts, 1);
  assert.equal(r.deals, 2);
  assert.deepEqual(r.errors, [{ row: 4, error: 'domain: EMPTY' }]);
  const deal = r.objects.find((o) => o.id === 'D1')['atlassian:deal'];
  assert.equal(deal.status, 'WON');
  assert.equal(deal.opportunityAmount.currencyCode, 'EUR');
});

test('csv with missing columns writes nothing', async () => {
  const w = capture();
  const r = await importCsv('Foo,Bar\n1,2\n', { connectionId: 'c', write: w.write, now });
  assert.equal(w.calls.length, 0);
  assert.match(r.errors[0].error, /missing columns/);
});

test('incremental read uses the since queries and the known names', async () => {
  const seen = [];
  const env = { TWG_QUERY_ORGS_SINCE: 'os', TWG_QUERY_DEALS_OWNERS_SINCE: 'ds' };
  const asUser = async (_q, v) => {
    seen.push([v.queryKey, v.queryParams]);
    const edges = v.queryKey === 'ds' ? [{ node: { columns: [{ key: 'd', value: { data: { externalId: 'D', accountName: 'Globex', stage: 'Proposal' } } }] } }] : [];
    return { data: { customQuery: { edges, pageInfo: { hasNextPage: false } } } };
  };
  const since = '2026-12-01T00:00:00Z';
  const p1 = await readIndexPage({ since, knownNames: { globex: 'globex.com' } }, { env, asUser });
  const p2 = await readIndexPage({ cursor: p1.nextCursor, since }, { env, asUser });
  assert.deepEqual(seen, [['os', { since: Date.parse(since) }], ['ds', { since: Date.parse(since) }]]);
  assert.equal(p2.rows[0].domain, 'globex.com');
});
