import test from 'node:test';
import assert from 'node:assert/strict';
import { runPage } from '../src/graph/gql.js';

test('a PII-refused field is dropped and the page is retried', async () => {
  const queries = [];
  const asUser = async (q) => {
    queries.push(q);
    if (q.includes('displayName url accountType')) {
      if (queries.length === 1) return { errors: [{ message: 'Field ExternalCustomerOrg.url is classified as PII and is not available to this client' }] };
    }
    return { data: { customQuery: { edges: [{ node: { columns: [{ key: 'o', value: { data: { id: 'x' } } }] } }], pageInfo: { hasNextPage: false } } } };
  };
  const r = await runPage('orgs', ['ExternalCustomerOrg'], { env: { TWG_QUERY_ORGS: 'k' }, asUser });
  assert.equal(r.error, undefined);
  assert.equal(r.rows.length, 1);
  assert.equal(queries.length, 2);
  assert.ok(!/ExternalCustomerOrg \{[^}]*\burl\b/.test(queries[1]));
});
