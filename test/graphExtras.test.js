import test from 'node:test';
import assert from 'node:assert/strict';
import { possibleMatches, nameTokens } from '../src/graph/match.js';
import { writeMdfProof } from '../src/graph/mdf.js';
import { benchData, loadBenchmark, clearBenchmark, timePages, isBenchDomain } from '../src/graph/bench.js';
import { dealCalls, managerOf, ticketCount, issueLooms, calendarEvidence } from '../src/graph/extras.js';
import { readIndexPage } from '../src/graph/read.js';

test('name tokens drop legal suffixes, punctuation and case', () => {
  assert.deepEqual([...nameTokens('The Acme, Inc.')], ['acme']);
  assert.deepEqual([...nameTokens('Müller & Söhne GmbH')].sort(), ['müller', 'söhne']);
});

test('possibleMatches finds near names, never the exact domain, top 3', () => {
  const accounts = [
    { domain: 'acme.com', name: 'Acme Corporation' },
    { domain: 'acme.io', name: 'ACME Inc.' },
    { domain: 'acme-labs.com', name: 'Acme Labs' },
    { domain: 'globex.com', name: 'Globex' },
    { domain: 'acme.de', name: 'Acme GmbH' },
    { domain: 'acme.fr', name: 'The Acme Ltd' },
  ];
  const m = possibleMatches({ customerName: 'Acme Ltd', domain: 'acme.com' }, accounts);
  assert.equal(m.length, 3);
  assert.ok(m.every((x) => x.domain !== 'acme.com' && x.score === 1));
  assert.deepEqual(possibleMatches({ customerName: 'Initech', domain: 'initech.com' }, accounts), []);
  assert.equal(possibleMatches({ customerName: 'Acme Labs', domain: 'x.com' }, accounts)[0].domain, 'acme-labs.com');
});

test('mdf proof is a document titled and labelled with the claim key', async () => {
  const calls = [];
  const write = async (c, o) => { calls.push(o); return { accepted: 1, rejected: [] }; };
  const r = await writeMdfProof({ claimKey: 'MDF-7', partnerId: 'partner-a', activity: 'Webinar', proofText: 'x'.repeat(5000) }, { connectionId: 'c', write });
  assert.equal(r.documentId, 'mdf-MDF-7');
  const d = calls[0][0];
  assert.match(d.displayName, /mdf:MDF-7/);
  assert.deepEqual(d['atlassian:document'].labels, ['mdf:MDF-7', 'partner:partner-a']);
  assert.equal(d['atlassian:document'].content.text.length, 2000);
  assert.equal((await writeMdfProof({}, { connectionId: 'c', write })).ok, false);
});

test('benchmark data is deterministic, marked and sized', () => {
  const a = benchData(1000, 'u');
  assert.equal(a.deals.length, 1000);
  assert.equal(a.accounts.length, 400);
  assert.deepEqual(a, benchData(1000, 'u'));
  assert.ok(a.deals.every((d) => d.dealId.startsWith('bench-deal-') && isBenchDomain(d.domain)));
  assert.ok(a.deals.every((d) => a.accounts.some((x) => x.domain === d.domain)));
});

test('loadBenchmark writes everything and clearBenchmark deletes the same ids', async () => {
  const written = [];
  await loadBenchmark({ count: 100, connectionId: 'c' }, { write: async (_c, o) => { written.push(...o); return { accepted: o.length, rejected: [] }; } });
  assert.equal(written.length, 140);
  const deleted = [];
  const client = { deleteObjectsByExternalId: async (r) => { deleted.push(...r.externalIds); return { success: true }; } };
  const r = await clearBenchmark({ count: 100, connectionId: 'c' }, { client });
  assert.deepEqual(new Set(deleted), new Set(written.map((o) => o.id)));
  assert.equal(r.failures.length, 0);
});

test('timePages records every page', async () => {
  let n = 0;
  const t = await timePages(async () => (++n < 3 ? { rows: [1, 2], nextCursor: n, done: false } : { rows: [1], done: true }));
  assert.equal(t.pages.length, 3);
  assert.equal(t.rows, 5);
  assert.ok(t.totalMs >= t.maxMs);
});

test('readIndexPage can skip benchmark rows', async () => {
  const env = { TWG_QUERY_ORGS: 'o', TWG_QUERY_DEALS_OWNERS: 'd' };
  const node = (data) => ({ node: { columns: [{ key: 'x', value: { data } }] } });
  const asUser = async (_q, v) => ({
    data: { customQuery: { edges: v.queryKey === 'o'
      ? [{ node: { columns: [{ key: 'o', value: { data: { displayName: 'Bench Account 0001', externalId: 'acct:bench-0001.com' } } }, ] } }, { node: { columns: [{ key: 'o', value: { data: { displayName: 'Real', externalId: 'acct:real.com' } } }] } }]
      : [{ node: { columns: [{ key: 'd', value: { data: { externalId: 'bench-deal-0001', accountName: 'Real', stage: 'Proposal' } } }] } }, { node: { columns: [{ key: 'd', value: { data: { externalId: 'DL-1', accountName: 'Real', stage: 'Proposal' } } }] } }], pageInfo: { hasNextPage: false } } },
  });
  const p1 = await readIndexPage({ skipBench: true }, { env, asUser });
  assert.deepEqual(p1.rows.map((r) => r.domain), ['real.com']);
  const p2 = await readIndexPage({ cursor: p1.nextCursor, skipBench: true }, { env, asUser });
  assert.deepEqual(p2.rows[0].deals.map((d) => d.dealId), ['DL-1']);
  void node;
});

const missing = { env: {}, asUser: async () => ({}) };
test('every extra read degrades quietly when its query is missing', async () => {
  for (const r of [
    await dealCalls({ dealAri: 'a' }, missing), await managerOf({ userAri: 'a' }, missing), await ticketCount({ accountName: 'Acme' }, missing),
    await issueLooms({ issueAri: 'a' }, missing), await calendarEvidence({ userAri: 'a', windowStart: '2026-01-01', windowEnd: '2026-02-01' }, missing),
    await dealCalls({}, missing),
  ]) {
    assert.equal(r.available, false);
    assert.ok(r.reason);
  }
});

const graphOf = (rows) => ({ env: new Proxy({}, { get: () => 'k' }), asUser: async () => ({ data: { customQuery: { edges: rows.map((cols) => ({ node: { columns: Object.entries(cols).map(([key, data]) => ({ key, value: { data } })) } })), pageInfo: { hasNextPage: false } } } }) });

test('extras read what the graph returns', async () => {
  assert.deepEqual(await dealCalls({ dealAri: 'a' }, graphOf([{ v: { displayName: 'Intro call', url: 'u', durationInSeconds: 600 } }])), { available: true, calls: [{ title: 'Intro call', url: 'u', seconds: 600 }] });
  assert.deepEqual((await managerOf({ userAri: 'a' }, graphOf([{ m: { displayName: 'Dana', workerUser: { accountId: 'm1' } } }]))).manager, { name: 'Dana', accountId: 'm1' });
  const t = await ticketCount({ accountName: 'Acme' }, graphOf([{ w: { id: '1', displayName: 'Acme login broken' } }, { w: { id: '2', displayName: 'Other', description: 'about globex' } }]));
  assert.equal(t.count, 1);
  assert.deepEqual((await issueLooms({ issueAri: 'a' }, graphOf([{ v: { name: 'Walkthrough', url: 'u' } }]))).videos, [{ title: 'Walkthrough', url: 'u' }]);
});

test('calendar evidence returns only a boolean and respects the window', async () => {
  const ev = (startedAt, emails) => ({ e: { startedAt, attendees: emails.map((email) => ({ user: { email } })) } });
  const base = { userAri: 'a', partnerDomain: 'partner.com', customerDomain: 'globex.com', windowStart: '2026-06-01T00:00:00Z', windowEnd: '2026-06-30T00:00:00Z' };
  const yes = await calendarEvidence(base, graphOf([ev('2026-06-10T10:00:00Z', ['ae@vendor.com', 'p@partner.com', 'c@globex.com'])]));
  assert.deepEqual(yes, { available: true, influenced: true });
  assert.equal((await calendarEvidence(base, graphOf([ev('2026-07-10T10:00:00Z', ['p@partner.com', 'c@globex.com'])]))).influenced, false);
  assert.equal((await calendarEvidence(base, graphOf([ev('2026-06-10T10:00:00Z', ['p@partner.com'])]))).influenced, false);
});

test('probes page past withheld rows to the readable ones', async () => {
  const { readableRows } = await import('../src/graph/probe.js');
  const page = (cols, next) => ({ data: { customQuery: { edges: cols.map((data) => ({ node: { columns: [{ key: 'd', value: { id: 'x', data } }] } })), pageInfo: { hasNextPage: next, endCursor: 'c' } } } });
  let calls = 0;
  const asUser = async () => (++calls === 1 ? page([null, null], true) : page([{ id: 'd1', externalId: 'DL-1' }], false));
  const r = await readableRows('deals', ['ExternalDeal'], 'd', { env: new Proxy({}, { get: () => 'k' }), asUser });
  assert.equal(r.rows.length, 1);
  assert.equal(r.withheld, 2);
  assert.equal(calls, 2);
});
