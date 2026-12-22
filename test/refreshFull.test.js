import test from 'node:test';
import assert from 'node:assert/strict';
import { indexRefreshPage } from '../src/services/admin.js';

const env = { TWG_QUERY_DEALS_SINCE: 'a', TWG_QUERY_ORGS_SINCE: 'b' };

async function sinceFor({ full, deals }) {
  const saved = { ...process.env };
  Object.assign(process.env, env);
  let seen;
  const repo = {
    getIndexMeta: async () => ({ refreshedAt: new Date().toISOString(), deals }),
    getState: async (k) => (k === 'lastFullRefresh' ? new Date().toISOString() : null),
    listAccounts: async () => [],
    startIndexRun: async () => {},
  };
  const jira = { isStaff: async () => true };
  const readPage = async (args) => { seen = args.since; return { error: 'stop' }; };
  try {
    await indexRefreshPage({ cursor: null, full, accountId: 'a' }, { repo, jira, readPage });
  } finally {
    process.env = saved;
  }
  return seen;
}

test('a manual refresh or an empty index reads everything; otherwise incremental', async () => {
  assert.equal(await sinceFor({ full: true, deals: 40 }), null);
  assert.equal(await sinceFor({ full: false, deals: 0 }), null);
  assert.ok(await sinceFor({ full: false, deals: 40 }));
});
