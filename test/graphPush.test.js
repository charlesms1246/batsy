import test from 'node:test';
import assert from 'node:assert/strict';
import { pushCrmChange, simulateClose } from '../src/graph/push.js';
import { buildDemo } from '../src/graph/demoSources.js';
import { onConnectionChange, connectionStatus } from '../src/graph/connector.js';
import { salesforceModeBanner, connectorStatus, runProbes } from '../src/graph/probe.js';

const capture = () => {
  const calls = [];
  return { calls, write: async (c, objs) => { calls.push({ c, objs }); return { accepted: objs.length, rejected: [] }; } };
};
const memStore = () => { const m = new Map(); return { getState: async (k) => m.get(k) ?? null, setState: async (k, v) => { m.set(k, v); } }; };
const now = () => Date.parse('2026-12-01T00:00:00Z');

test('button and trigger produce identical deal objects', async () => {
  const deal = buildDemo({ ownerAccountId: 'u' }).deals[1];
  const a = capture();
  const b = capture();
  await simulateClose({ dealId: deal.dealId, won: true }, { installerAccountId: 'u', connectionId: 'c', write: a.write, now });
  await pushCrmChange({ ...deal, stage: 'Closed Won', isClosed: true, isWon: true }, { connectionId: 'c', write: b.write, now });
  assert.deepEqual(a.calls[0].objs, b.calls[0].objs);
  const obj = a.calls[0].objs[0];
  assert.equal(obj['atlassian:deal'].isClosed, true);
  assert.equal(obj['atlassian:deal'].status, 'WON');
  assert.equal(obj['atlassian:deal'].dealClosedAt, '2026-12-01T00:00:00.000Z');
  assert.equal(obj.updateSequenceNumber, now());
  assert.equal(obj.owners[0].accountId, 'u');
});

test('a lost close and an unknown deal', async () => {
  const w = capture();
  const r = await simulateClose({ dealId: 'DL-0002', won: false }, { installerAccountId: 'u', connectionId: 'c', write: w.write, now });
  assert.equal(w.calls[0].objs[0]['atlassian:deal'].status, 'LOST');
  assert.equal(r.ok, true);
  assert.equal((await simulateClose({ dealId: 'nope', won: true }, { installerAccountId: 'u', connectionId: 'c', write: w.write })).ok, false);
});

test('a non-closing stage change keeps the deal open', async () => {
  const w = capture();
  const deal = buildDemo({ ownerAccountId: 'u' }).deals[0];
  await pushCrmChange({ ...deal, stage: 'Proposal', isClosed: false }, { connectionId: 'c', write: w.write, now });
  assert.equal(w.calls[0].objs[0]['atlassian:deal'].status, 'OPEN');
  assert.equal(w.calls[0].objs[0]['atlassian:deal'].dealClosedAt, undefined);
});

test('a payload missing fields is refused without writing', async () => {
  const w = capture();
  const r = await pushCrmChange({ dealId: 'x' }, { connectionId: 'c', write: w.write });
  assert.equal(r.ok, false);
  assert.equal(w.calls.length, 0);
});

test('connection state follows the platform callbacks', async () => {
  const s = memStore();
  assert.deepEqual(await connectionStatus(s), { connected: false, connectionId: null });
  await onConnectionChange({ action: 'CREATED', connectionId: 'c1' }, s);
  assert.deepEqual(await connectionStatus(s), { connected: true, connectionId: 'c1' });
  await onConnectionChange({ action: 'DELETED', connectionId: 'c1' }, s);
  assert.equal((await connectionStatus(s)).connected, false);
});

test('salesforce banner shows only when connected with zero deals', async () => {
  assert.equal(salesforceModeBanner({ connected: true, dealsReadable: 0 }), true);
  assert.equal(salesforceModeBanner({ connected: true, dealsReadable: 3 }), false);
  assert.equal(salesforceModeBanner({ connected: false, dealsReadable: 0 }), false);
  const s = memStore();
  assert.equal((await connectorStatus({}, s)).salesforceModeBanner, false);
  await onConnectionChange({ action: 'CREATED', connectionId: 'c1' }, s);
  const empty = { env: { TWG_QUERY_DEALS: 'd' }, asUser: async () => ({ data: { customQuery: { edges: [], pageInfo: {} } } }) };
  assert.equal((await connectorStatus(empty, s)).salesforceModeBanner, true);
});

test('probes return one entry per check and mark unregistered queries red', async () => {
  const out = await runProbes({}, { env: {}, asUser: async () => ({}) });
  assert.equal(out.length, 11);
  assert.ok(out.every((p) => p.ok === false && 'ms' in p && 'rows' in p && p.name));
});

test('a close that omits the amount, owner and partner keeps the stored ones', async () => {
  const w = capture();
  const stored = { dealId: 'D7', name: 'Globex renewal', accountName: 'Globex', domain: 'globex.com', stage: 'Negotiation', createdAt: '2026-10-01T00:00:00Z', amount: 72000, currency: 'EUR', ownerAccountIds: ['ae-1'], partnerId: 'partner-a' };
  const res = await pushCrmChange({ dealId: 'D7', stage: 'Closed Won' }, { connectionId: 'c', write: w.write, now, lookup: async () => stored });
  assert.equal(res.ok, true);
  assert.equal(res.row.amount, 72000);
  assert.equal(res.row.currency, 'EUR');
  assert.deepEqual(res.row.ownerAccountIds, ['ae-1']);
  assert.equal(res.row.partnerId, 'partner-a');
  assert.equal(res.row.isWon, true);
});

test('a new deal pushed without an amount has an unknown amount, not 0', async () => {
  const w = capture();
  const res = await pushCrmChange({ dealId: 'N1', name: 'n', accountName: 'a', stage: 'Closed Won', createdAt: '2026-10-01T00:00:00Z' }, { connectionId: 'c', write: w.write, now, lookup: async () => null });
  assert.equal(res.row.amount, null);
});
