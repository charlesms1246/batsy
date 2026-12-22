import test from 'node:test';
import assert from 'node:assert/strict';
import { indexRefreshPage, verdictTable, handlePush } from '../src/services/admin.js';
import { fakeRepo, fakeJira } from './fakes.js';

const pages = (n) => {
  let i = 0;
  return async () => {
    i += 1;
    return { rows: [{ domain: `d${i}.com`, deals: [{ dealId: `D${i}`, amount: null, currency: 'USD' }] }], nextCursor: i < n ? { after: i } : null, done: i === n, ms: 10 * i, ownerPath: 'owns-deals' };
  };
};

async function drain(repo, readPage, extra = {}) {
  const deps = { repo, jira: fakeJira(), readPage };
  let cursor;
  const results = [];
  for (let i = 0; i < 10; i++) {
    const r = await indexRefreshPage({ cursor, accountId: 'ae-1', displayName: 'Ann' }, deps);
    results.push(r);
    if (r.done) break;
    cursor = r.cursor;
  }
  return results;
}
const callsOf = (repo, name) => repo.s.calls.filter((c) => c[0] === name);

test('a full refresh over 3 pages writes each page, prunes once and finishes once', async () => {
  const repo = fakeRepo();
  const results = await drain(repo, pages(3));
  assert.equal(results.length, 3);
  assert.deepEqual(results.map((r) => r.done), [false, false, true]);
  assert.equal(results.at(-1).incremental, false);
  assert.equal(results.at(-1).pages, 3);
  assert.equal(callsOf(repo, 'start').length, 1);
  assert.equal(callsOf(repo, 'write').length, 3);
  assert.equal(callsOf(repo, 'prune').length, 1);
  assert.equal(callsOf(repo, 'finish').length, 1);
  assert.deepEqual(callsOf(repo, 'finish')[0][1], { accountId: 'ae-1', displayName: 'Ann', ownerPath: 'owns-deals' });
  assert.ok(repo.s.state.lastFullRefresh);
  // all pages share one run id
  assert.equal(new Set(callsOf(repo, 'write').map((c) => c[2])).size, 1);
});

test('an incremental refresh does not prune', async () => {
  const env = { TWG_QUERY_DEALS_SINCE: 'k1', TWG_QUERY_ORGS_SINCE: 'k2' };
  const saved = Object.fromEntries(Object.keys(env).map((k) => [k, process.env[k]]));
  Object.assign(process.env, env);
  try {
    const repo = fakeRepo({ meta: { refreshedAt: new Date(Date.now() - 3600000).toISOString(), deals: 40 } });
    repo.s.state.lastFullRefresh = new Date().toISOString();
    const seen = [];
    const read = async (args) => { seen.push(args.since); return pages(1)(); };
    const results = await drain(repo, read);
    assert.equal(results.at(-1).incremental, true);
    assert.ok(seen[0]);
    assert.equal(callsOf(repo, 'prune').length, 0);
    assert.equal(callsOf(repo, 'finish').length, 1);
  } finally {
    for (const [k, v] of Object.entries(saved)) v === undefined ? delete process.env[k] : (process.env[k] = v);
  }
});

test('a refresh by a non-staff user is refused and an unreadable graph ends the run without throwing', async () => {
  const repo = fakeRepo();
  await assert.rejects(indexRefreshPage({ accountId: 'stranger' }, { repo, jira: fakeJira(), readPage: pages(1) }), /licensed/);
  const failed = await indexRefreshPage({ accountId: 'ae-1' }, { repo, jira: fakeJira(), readPage: async () => ({ error: 'graph read unavailable: QUERY_NOT_FOUND' }) });
  assert.equal(failed.done, true);
  assert.equal(failed.unavailable, 'graph read unavailable: QUERY_NOT_FOUND');
  assert.equal(callsOf(repo, 'finish').length, 0);
});

test('the verdict table covers all 192 input combinations', () => {
  const t = verdictTable();
  assert.equal(t.combinations, 192);
  assert.equal(t.rows.reduce((s, r) => s + r.combinations, 0), 192);
  assert.equal(t.rows.length, 7);
});

function pushWorld(secret = 's3cret') {
  const repo = fakeRepo();
  repo.s.state.pushSecret = secret;
  repo.s.state.connector = { connectionId: 'conn-1' };
  const pushed = [];
  const push = async (body, opts) => { pushed.push([body, opts]); return body.dealId === 'bad' ? { ok: false } : { ok: true, row: { dealId: body.dealId, accountName: 'Acme' } }; };
  return { repo, pushed, deps: { repo, jira: fakeJira(), push } };
}
const req = (secret, body, type = 'application/json') => ({ headers: { 'x-batsy-secret': secret, 'content-type': type }, body: typeof body === 'string' ? body : JSON.stringify(body) });

test('handlePush rejects a bad or missing secret and accepts the right one', async () => {
  const { repo, pushed, deps } = pushWorld();
  assert.equal(await handlePush(req('wrong', { dealId: 'D1' }), deps), 'forbidden');
  assert.equal(await handlePush({ headers: {}, body: '{}' }, deps), 'forbidden');
  assert.equal(pushed.length, 0);
  assert.equal(await handlePush(req('s3cret', { dealId: 'D1', name: 'x' }), deps), 'accepted');
  assert.equal(pushed.length, 1);
  assert.equal(pushed[0][1].connectionId, 'conn-1');
  assert.deepEqual(callsOf(repo, 'upsertDeal'), [['upsertDeal', 'D1']]);
  // Array-valued headers, as the web trigger delivers them.
  assert.equal(await handlePush({ headers: { 'x-batsy-secret': ['s3cret'], 'content-type': ['application/json'] }, body: '{"dealId":"D2"}' }, deps), 'accepted');
});

test('handlePush with no secret configured refuses everything', async () => {
  const { repo, deps } = pushWorld();
  delete repo.s.state.pushSecret;
  assert.equal(await handlePush(req('', { dealId: 'D1' }), deps), 'forbidden');
  assert.equal(await handlePush(req('undefined', { dealId: 'D1' }), deps), 'forbidden');
});

test('handlePush answers bad-request for a rejected change, bad JSON or no connection', async () => {
  const { repo, deps } = pushWorld();
  assert.equal(await handlePush(req('s3cret', { dealId: 'bad' }), deps), 'bad-request');
  assert.equal(await handlePush(req('s3cret', '{not json'), deps), 'bad-request');
  repo.s.state.connector = null;
  assert.equal(await handlePush(req('s3cret', { dealId: 'D1' }), deps), 'bad-request');
});

test('handlePush routes CSV bodies to the CSV importer', async () => {
  const { deps } = pushWorld();
  const seen = [];
  const csv = async (text, o) => { seen.push([text, o.connectionId]); return { ok: true, accepted: 2, rejected: [] }; };
  assert.equal(await handlePush(req('s3cret', 'a,b\n1,2', 'text/csv'), { ...deps, csv }), 'accepted');
  assert.deepEqual(seen, [['a,b\n1,2', 'conn-1']]);
});

test('a refresh overtaken by a newer run does not prune the newer run rows', async () => {
  const repo = fakeRepo();
  const deps = { repo, jira: fakeJira(), readPage: pages(1) };
  const a = await indexRefreshPage({ cursor: null, accountId: 'ae-1' }, { ...deps, readPage: pages(2) });
  // Run B starts while A is still paging, then A finishes.
  await indexRefreshPage({ cursor: null, accountId: 'ae-1' }, { ...deps, readPage: async () => ({ rows: [], nextCursor: { after: 1 }, done: false, ms: 1 }) });
  const readA = pages(2); await readA();
  const doneA = await indexRefreshPage({ cursor: a.cursor, accountId: 'ae-1' }, { ...deps, readPage: readA });
  assert.equal(doneA.done, true);
  assert.equal(callsOf(repo, 'prune').length, 0);
});
