import test from 'node:test';
import assert from 'node:assert/strict';
import { handlePush, MAX_PUSH_BYTES } from '../src/services/admin.js';
import { staffFromUser } from '../src/services/jira.js';
import { importCsv, MAX_CSV_ROWS } from '../src/graph/hubspot.js';
import { mdfProofObject } from '../src/graph/objects.js';
import { fakeRepo, fakeJira } from './fakes.js';

test('a portal customer with an Atlassian account but no product licence is not staff', () => {
  assert.equal(staffFromUser({ accountType: 'customer' }), false);
  assert.equal(staffFromUser({ accountType: 'atlassian', applicationRoles: { size: 0, items: [] } }), false);
  assert.equal(staffFromUser({ accountType: 'atlassian', applicationRoles: { size: 1, items: [{ key: 'jira-servicedesk' }] } }), true);
  assert.equal(staffFromUser(null), false);
});

test('the web trigger refuses an oversized body before parsing it', async () => {
  const repo = fakeRepo();
  repo.s.state.pushSecret = 's';
  repo.s.state.connector = { connectionId: 'c' };
  let called = 0;
  const csv = async () => { called += 1; return { ok: true }; };
  const body = 'x'.repeat(MAX_PUSH_BYTES + 1);
  const out = await handlePush({ headers: { 'x-batsy-secret': 's', 'content-type': 'text/csv' }, body }, { repo, jira: fakeJira(), csv });
  assert.equal(out, 'bad-request');
  assert.equal(called, 0);
});

const HEAD = 'Account Name,Domain,Account Type,Deal Id,Deal Name,Stage,Amount,Currency,Partner Id,Close Date';

test('CSV import is capped and returns index rows for SQL', async () => {
  const write = async (_c, objs) => ({ accepted: objs.length, rejected: [] });
  const big = [HEAD, ...Array.from({ length: MAX_CSV_ROWS + 1 }, (_, i) => `A,a${i}.com,,D${i},N,Open,1,USD,,`)].join('\n');
  const capped = await importCsv(big, { connectionId: 'c', write });
  assert.equal(capped.ok, false);
  const ok = await importCsv(`${HEAD}\nAcme,acme.com,Customer,D1,Acme renewal,Closed Won,500,USD,partner-a,2026-12-01`, { connectionId: 'c', write, now: () => 0 });
  assert.equal(ok.ok, true);
  assert.equal(ok.rows.length, 1);
  assert.equal(ok.rows[0].domain, 'acme.com');
  assert.equal(ok.rows[0].isWon, true);
  assert.equal(ok.rows[0].partnerId, 'partner-a');
});

test('MDF proof never carries an email address into the graph', () => {
  const o = mdfProofObject({ claimKey: 'MDF-1', partnerId: 'p', activity: 'Event with bob@acme.com', proofText: 'Contact jane.doe@globex.co.uk for the invoice', at: '2026-12-01T00:00:00Z' });
  assert.doesNotMatch(JSON.stringify(o), /@/);
});
