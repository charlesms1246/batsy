import test from 'node:test';
import assert from 'node:assert/strict';
import { ensureDesk } from '../src/services/admin.js';

const CLSD = { id: '1', projectId: '10', projectKey: 'CLSD', projectName: 'Commercial Legal Service Desk' };
const REG = { id: '2', projectId: '20', projectKey: 'REG', projectName: 'Partner Deals' };

function jira(desks, { failCreate = false } = {}) {
  const created = [];
  return {
    created,
    listServiceDesks: async () => desks,
    createServiceProject: async (p) => {
      if (failCreate) throw new Error('403 no permission');
      created.push(p);
      desks.push(REG);
    },
  };
}

test('an existing REG desk is used even when another desk comes first', async () => {
  const j = jira([CLSD, REG]);
  const r = await ensureDesk(j, 'acc');
  assert.equal(r.desk.projectKey, 'REG');
  assert.equal(j.created.length, 0);
});

test('REG is created when missing, instead of picking another desk', async () => {
  const j = jira([CLSD]);
  const r = await ensureDesk(j, 'acc');
  assert.equal(r.desk.projectKey, 'REG');
  assert.equal(r.projectCreated, true);
  assert.deepEqual(j.created, [{ key: 'REG', name: 'Partner Deals', leadAccountId: 'acc' }]);
});

test('another desk is used only when creation fails, and the note says so', async () => {
  const r = await ensureDesk(jira([CLSD], { failCreate: true }), 'acc');
  assert.equal(r.desk.projectKey, 'CLSD');
  assert.match(r.note, /Could not create "Partner Deals" \(REG\).*Using "Commercial Legal Service Desk" \(CLSD\)/);
  const none = await ensureDesk(jira([], { failCreate: true }), 'acc');
  assert.equal(none.desk, null);
  assert.match(none.error, /could not be created/);
});
