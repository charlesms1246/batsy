import test from 'node:test';
import assert from 'node:assert/strict';
import { buildDemo, demoObjects, loadDemoSources, demoSeed, dealId } from '../src/graph/demoSources.js';
import { normaliseDomain } from '../src/core/domain.js';

const demo = () => buildDemo({ ownerAccountId: 'acc-judge', issueKey: 'REG-31' });

test('demo counts', () => {
  const d = demo();
  assert.equal(d.accounts.length, 25);
  assert.equal(d.deals.length, 40);
  assert.equal(d.partners.length, 2);
  assert.equal(d.messages.length, 5);
  assert.equal(d.agreements.length, 2);
  assert.deepEqual(d.partners.map((p) => p.name), ['Partner A (demo)', 'Partner B (demo)']);
});

test('every account domain is already normalised and unique', () => {
  const domains = demo().accounts.map((a) => a.domain);
  assert.equal(new Set(domains).size, 25);
  for (const x of domains) assert.deepEqual(normaliseDomain(x), { ok: true, domain: x });
});

test('globex has an open deal with no partner, and Partner A registered it first', () => {
  const d = demo();
  const globex = d.deals.filter((x) => x.domain === 'globex.com');
  assert.ok(globex.some((x) => !x.isClosed && !x.partnerId));
  assert.equal(d.earlierRegistration.partnerId, 'partner-a');
  assert.equal(d.earlierRegistration.domain, 'globex.com');
});

test('mix of customer without open deal, partner deals and closed deals', () => {
  const d = demo();
  const openByDomain = (dom) => d.deals.filter((x) => x.domain === dom && !x.isClosed);
  const initech = d.accounts.find((a) => a.domain === 'initech.com');
  assert.equal(initech.accountType, 'Customer');
  assert.equal(openByDomain('initech.com').length, 0);
  assert.ok(d.deals.filter((x) => x.partnerId).length >= 4);
  assert.ok(d.deals.some((x) => x.isClosed && x.isWon));
  assert.ok(d.deals.some((x) => x.isClosed && !x.isWon));
  assert.ok(d.deals.every((x) => d.accounts.some((a) => a.domain === x.domain)));
});

test('every deal is owned by the installing user', () => {
  assert.ok(demo().deals.every((x) => x.ownerAccountIds.join() === 'acc-judge'));
  const objs = demoObjects(demo()).filter((o) => o['atlassian:deal']);
  assert.ok(objs.every((o) => o.owners[0].accountId === 'acc-judge'));
});

test('messages mention the request key and associate to the issue', () => {
  const objs = demoObjects(demo()).filter((o) => o['atlassian:message']);
  assert.equal(objs.length, 5);
  for (const o of objs) {
    assert.match(o.description, /REG-31/);
    assert.equal(o.associations.set[0].associationType, 'issueIdOrKeys');
    assert.deepEqual(o.associations.set[0].values, ['REG-31']);
    assert.equal(o.containerKey.type, 'atlassian:conversation');
    assert.equal(o.displayName, undefined);
  }
});

test('object ids are unique per type and carry required fields', () => {
  const objs = demoObjects(demo());
  assert.equal(objs.length, 25 + 40 + 1 + 5 + 2);
  assert.equal(new Set(objs.map((o) => o.id)).size, objs.length);
  for (const o of objs) {
    for (const k of ['schemaVersion', 'id', 'updateSequenceNumber', 'url', 'createdAt', 'lastUpdatedAt', 'permissions']) assert.ok(o[k] !== undefined, `${o.id} lacks ${k}`);
    assert.equal(o.permissions[0].accessControls[0].principals[0].type, 'ATLASSIAN_WORKSPACE');
  }
});

test('agreements are labelled for their partner', () => {
  const docs = demoObjects(demo()).filter((o) => o['atlassian:document']);
  assert.deepEqual(docs.map((o) => o['atlassian:document'].labels[0]), ['partner:partner-a', 'partner:partner-b']);
});

test('loadDemo is idempotent: same ids and sequence numbers twice', async () => {
  const writes = [];
  const write = async (_c, objs) => { writes.push(objs.map((o) => `${o.id}@${o.updateSequenceNumber}`)); return { accepted: objs.length, rejected: [] }; };
  const a = await loadDemoSources({ connectionId: 'c1', installerAccountId: 'u' }, { write });
  const b = await loadDemoSources({ connectionId: 'c1', installerAccountId: 'u' }, { write });
  assert.deepEqual(writes[0], writes[1]);
  assert.deepEqual(a, b);
  assert.equal(a.deals, 40);
  assert.equal(dealId(0), 'DL-0001');
});

test('demoSeed gives SQL the partners and the earlier registration', () => {
  const s = demoSeed({ installerAccountId: 'u' });
  assert.equal(s.partners.length, 2);
  assert.deepEqual(s.registrations, [{ partnerId: 'partner-a', domain: 'globex.com', registeredAt: '2026-05-20T10:00:00Z' }]);
  assert.equal(s.accounts.length, 25);
});
