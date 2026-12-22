import test from 'node:test';
import assert from 'node:assert/strict';
import { intake, decideRegistration, extendWindow, expireWindows, snapshotDiff, liveVerdict } from '../src/services/registrations.js';
import { DEFAULT_RULES } from '../src/core/rules.js';

const DAY = 86400000;
const T0 = Date.parse('2026-07-01T09:00:00Z');

// In-memory stand-ins for the SQL repo and the Jira client, with only what the service calls.
function world({ rules = {}, accounts = {} } = {}) {
  const clock = { t: T0 };
  const state = { rules: { ...DEFAULT_RULES, ...rules }, regs: new Map(), audit: [], credits: [], accounts, issues: {}, calls: [], seq: 0 };
  const partners = [
    { id: 'partner-a', name: 'Partner A', orgId: 'org-a' },
    { id: 'partner-b', name: 'Partner B', orgId: 'org-b' },
  ];
  const repo = {
    getRules: async () => state.rules,
    getIndexMeta: async () => ({ refreshedAt: new Date(clock.t - 60000).toISOString() }),
    accountFor: async (d) => state.accounts[d] ?? null,
    listDeals: async () => Object.entries(state.accounts).flatMap(([dom, a]) => (a?.deals ?? []).map((d) => ({ ...d, domain: d.domain ?? dom }))),
    registrationsForDomain: async (d) => [...state.regs.values()].filter((r) => r.domain === d),
    getRegistration: async (k) => state.regs.get(k) ?? null,
    insertRegistration: async (r) => { state.regs.set(r.regKey, { remindedDays: [], extended: false, ...r }); },
    updateRegistration: async (k, patch, o = {}) => { const r = state.regs.get(k); if (!r || (o.onlyIfStatus && r.status !== o.onlyIfStatus)) return false; Object.assign(r, patch); return true; },
    listRegistrations: async ({ status } = {}) => [...state.regs.values()].filter((r) => !status || r.status === status),
    listCredits: async () => state.credits,
    audit: async (row) => { state.audit.push(row); },
    partnersById: async () => Object.fromEntries(partners.map((p) => [p.id, p])),
    partnerByOrgIds: async (ids) => partners.find((p) => ids.includes(p.orgId)) ?? null,
  };
  const staff = new Set(['ae-1', 'mgr']);
  const jira = {
    APP_PROPERTY_KEY: 'app', VERDICT_PROPERTY_KEY: 'verdict', STATUS_PROPERTY_KEY: 'status',
    readPanelFields: (v) => v,
    getIssueProperty: async (k) => state.issues[k]?.panel ?? null,
    getIssue: async (k) => ({ id: `id-${k}`, fields: { reporter: { accountId: state.issues[k].reporter } } }),
    setIssueProperty: async (k, key, value) => { state.calls.push(['prop', k, key, value]); },
    isStaff: async (id) => staff.has(id),
    organizationsOf: async (id) => (id === 'pa-user' ? [{ id: 'org-a' }] : id === 'pb-user' ? [{ id: 'org-b' }] : []),
    addComment: async (k, text, opts) => { state.calls.push(['comment', k, text, opts]); },
    assignIssue: async (k, id) => { state.calls.push(['assign', k, id]); },
    resolveIssue: async (k) => { state.calls.push(['resolve', k]); },
    createIssueLink: async (a, b) => { state.calls.push(['link', a, b]); },
  };
  const deps = { repo, jira, now: () => new Date(clock.t) };
  const submit = (key, reporter, domain = 'globex.com') => {
    state.issues[key] = { reporter, panel: { domain, customerName: 'Globex', amountBand: '10-50k', closeQuarter: '2026-Q4', note: null, actingFor: null } };
    return intake(key, deps);
  };
  const calls = (kind) => state.calls.filter((c) => c[0] === kind);
  const decided = (key) => state.audit.filter((a) => a.regKey === key && a.event === 'decided');
  return { clock, state, deps, submit, calls, decided };
}

const openDeal = (extra = {}) => ({ dealId: 'D1', isClosed: false, ownerAccountIds: ['ae-1'], partnerId: null, ...extra });
const account = (deals, isCustomer = false) => ({ domain: 'globex.com', isCustomer, deals });

test('W1: a CLEAR registration is auto-accepted and protected for windowDays', async () => {
  const w = world();
  const reg = await w.submit('REG-1', 'pa-user');
  assert.equal(reg.verdict, 'CLEAR');
  assert.equal(reg.status, 'accepted');
  assert.equal(reg.protectedUntil, new Date(T0 + 90 * DAY).toISOString());
  assert.equal(w.state.regs.get('REG-1').status, 'accepted');
  assert.equal(w.decided('REG-1').length, 1);
});

test('intake is idempotent', async () => {
  const w = world();
  await w.submit('REG-1', 'pa-user');
  await intake('REG-1', w.deps);
  assert.equal(w.state.audit.filter((a) => a.event === 'submitted').length, 1);
});

test('R6: a second registration by the same partner closes as a duplicate and links the first', async () => {
  const w = world();
  await w.submit('REG-1', 'pa-user');
  const dup = await w.submit('REG-2', 'pa-user');
  assert.equal(dup.verdict, 'DUPLICATE_OWN');
  assert.equal(dup.status, 'duplicate');
  assert.equal(dup.duplicateOf, 'REG-1');
  assert.deepEqual(w.calls('link'), [['link', 'REG-2', 'REG-1']]);
  assert.equal(w.calls('resolve').filter((c) => c[1] === 'REG-2').length, 1);
});

test('V4: a conflict with an open deal is assigned to the deal owner and mentions them', async () => {
  const w = world({ accounts: { 'globex.com': account([openDeal()]) } });
  const reg = await w.submit('REG-1', 'pb-user');
  assert.equal(reg.verdict, 'CONFLICT_DEAL');
  assert.equal(reg.status, 'pending');
  assert.deepEqual(w.calls('assign'), [['assign', 'REG-1', 'ae-1']]);
  const mention = w.calls('comment').find((c) => c[3]?.mentionAccountId === 'ae-1');
  assert.ok(mention, 'owner is mentioned');
  assert.ok(w.state.audit.some((a) => a.event === 'routed'));
  assert.equal(w.decided('REG-1').length, 0);
});

test('V5: a decision without a reason, or by a non-staff user, throws and changes nothing', async () => {
  const w = world({ accounts: { 'globex.com': account([openDeal()]) } });
  await w.submit('REG-1', 'pb-user');
  for (const reason of ['', '   ', undefined]) {
    await assert.rejects(decideRegistration({ issueKey: 'REG-1', decision: 'ACCEPT_INFLUENCED', reason, accountId: 'ae-1' }, w.deps), /reason is required/);
  }
  await assert.rejects(decideRegistration({ issueKey: 'REG-1', decision: 'ACCEPT_INFLUENCED', reason: 'ok', accountId: 'pb-user' }, w.deps), /licensed/);
  await assert.rejects(decideRegistration({ issueKey: 'REG-1', decision: 'NOPE', reason: 'ok', accountId: 'ae-1' }, w.deps), /Unknown decision/);
  assert.equal(w.state.regs.get('REG-1').status, 'pending');
  assert.equal(w.decided('REG-1').length, 0);
});

test('V7: every decision writes exactly one decided audit row, and a second decision is refused', async () => {
  const w = world({ accounts: { 'globex.com': account([openDeal()]) } });
  await w.submit('REG-1', 'pb-user');
  const out = await decideRegistration({ issueKey: 'REG-1', decision: 'ACCEPT_INFLUENCED', reason: 'Co-sell agreed', accountId: 'ae-1' }, w.deps);
  assert.equal(out.status, 'accepted');
  assert.equal(out.decisionType, 'influenced');
  assert.equal(w.decided('REG-1').length, 1);
  assert.equal(w.decided('REG-1')[0].actor, 'ae-1');
  await assert.rejects(decideRegistration({ issueKey: 'REG-1', decision: 'REJECT_EXISTING_DEAL', reason: 'again', accountId: 'ae-1' }, w.deps), /Already decided/);
  assert.equal(w.decided('REG-1').length, 1);
  // Auto-accepted and rejected paths write one row too.
  await w.submit('REG-2', 'pa-user', 'initech.com');
  assert.equal(w.decided('REG-2').length, 1);
  const w2 = world({ accounts: { 'globex.com': account([openDeal()]) } });
  await w2.submit('REG-1', 'pb-user');
  const rej = await decideRegistration({ issueKey: 'REG-1', decision: 'REJECT_EXISTING_DEAL', reason: 'Already worked', accountId: 'ae-1' }, w2.deps);
  assert.equal(rej.status, 'rejected');
  assert.equal(rej.protectedUntil, undefined);
  assert.equal(w2.decided('REG-1').length, 1);
});

test('V8: changing the window from 90 to 60 days affects only new acceptances', async () => {
  const w = world();
  const first = await w.submit('REG-1', 'pa-user', 'a.com');
  w.state.rules = { ...w.state.rules, windowDays: 60 };
  const second = await w.submit('REG-2', 'pa-user', 'b.com');
  assert.equal(first.protectedUntil, new Date(T0 + 90 * DAY).toISOString());
  assert.equal(second.protectedUntil, new Date(T0 + 60 * DAY).toISOString());
  assert.equal(w.state.regs.get('REG-1').protectedUntil, first.protectedUntil);
});

test('reminders at 14 and 3 days fire once each', async () => {
  const w = world({ rules: { windowDays: 20 } });
  await w.submit('REG-1', 'pa-user');
  const reminders = () => w.calls('comment').filter((c) => /Reminder/.test(c[2])).length;
  assert.deepEqual(await expireWindows(w.deps), { reminded: 0, expired: 0 });
  w.clock.t = T0 + 6 * DAY; // 14 days left
  assert.equal((await expireWindows(w.deps)).reminded, 1);
  assert.equal((await expireWindows(w.deps)).reminded, 0);
  assert.equal(reminders(), 1);
  w.clock.t = T0 + 17 * DAY; // 3 days left
  assert.equal((await expireWindows(w.deps)).reminded, 1);
  assert.equal((await expireWindows(w.deps)).reminded, 0);
  assert.equal(reminders(), 2);
  assert.deepEqual(w.state.regs.get('REG-1').remindedDays, [14, 3]);
});

test('W2: a registration one minute from expiry closes in a single run once it passes', async () => {
  const w = world();
  await w.submit('REG-1', 'pa-user');
  const end = Date.parse(w.state.regs.get('REG-1').protectedUntil);
  w.clock.t = end - 60000;
  assert.equal((await expireWindows(w.deps)).expired, 0);
  w.clock.t = end;
  const r = await expireWindows(w.deps);
  assert.equal(r.expired, 1);
  assert.equal(w.state.regs.get('REG-1').status, 'expired');
  assert.ok(w.state.audit.some((a) => a.event === 'expired'));
  assert.equal((await expireWindows(w.deps)).expired, 0);
});

test('W4: after expiry a rival on the same domain gets CLEAR and is accepted', async () => {
  const w = world();
  await w.submit('REG-1', 'pa-user');
  const rival = await w.submit('REG-2', 'pb-user');
  assert.equal(rival.verdict, 'CONFLICT_PARTNER');
  assert.equal(rival.status, 'pending');
  w.clock.t = Date.parse(w.state.regs.get('REG-1').protectedUntil) + 1000;
  await expireWindows(w.deps);
  const later = await w.submit('REG-3', 'pb-user', 'globex.com');
  assert.equal(later.verdict, 'DUPLICATE_OWN'); // REG-2 is still pending for the same partner
  const w2 = world();
  await w2.submit('REG-1', 'pa-user');
  w2.clock.t = Date.parse(w2.state.regs.get('REG-1').protectedUntil) + 1000;
  await expireWindows(w2.deps);
  const clear = await w2.submit('REG-2', 'pb-user');
  assert.equal(clear.verdict, 'CLEAR');
  assert.equal(clear.status, 'accepted');
});

test('W3: a window can be extended once, on evidence, by staff', async () => {
  const w = world();
  await w.submit('REG-1', 'pa-user');
  const before = w.state.regs.get('REG-1').protectedUntil;
  assert.equal((await extendWindow({ issueKey: 'REG-1', reason: '', accountId: 'ae-1' }, w.deps)).ok, false);
  assert.equal((await extendWindow({ issueKey: 'REG-1', reason: 'Demo held', accountId: 'pa-user' }, w.deps)).ok, false);
  const first = await extendWindow({ issueKey: 'REG-1', reason: 'Demo held', accountId: 'ae-1' }, w.deps);
  assert.equal(first.ok, true);
  assert.equal(first.protectedUntil, new Date(Date.parse(before) + 30 * DAY).toISOString());
  const second = await extendWindow({ issueKey: 'REG-1', reason: 'More', accountId: 'ae-1' }, w.deps);
  assert.equal(second.ok, false);
  assert.match(second.error, /already been extended/);
  assert.equal(w.state.regs.get('REG-1').protectedUntil, first.protectedUntil);
});

test('snapshotDiff reports verdict changes and deals opened or closed', () => {
  const snap = { verdict: 'CLEAR', openDealIds: ['D1'] };
  assert.deepEqual(snapshotDiff(null, 'CLEAR', []), { changed: false, text: null });
  assert.deepEqual(snapshotDiff(snap, 'CLEAR', ['D1']), { changed: false, text: null });
  const d = snapshotDiff(snap, 'CONFLICT_DEAL', ['D1', 'D2']);
  assert.equal(d.changed, true);
  assert.match(d.text, /snapshot said CLEAR; the live read says CONFLICT_DEAL/);
  assert.match(d.text, /1 deal opened since submission/);
  assert.match(snapshotDiff(snap, 'CLEAR', []).text, /1 deal closed or removed/);
});

test('liveVerdict recomputes from live data and ignores its own and dead rivals', () => {
  const now = new Date(T0);
  const reg = { regKey: 'REG-1', partnerId: 'partner-a', verdict: 'CLEAR', status: 'pending' };
  const base = { reg, registrations: [reg], now };
  assert.equal(liveVerdict({ ...base, liveAccount: null }), 'CLEAR');
  assert.equal(liveVerdict({ ...base, liveAccount: account([openDeal({ partnerId: 'partner-b' })]) }), 'CONFLICT_DEAL');
  assert.equal(liveVerdict({ ...base, liveAccount: account([openDeal({ partnerId: 'partner-a' })]) }), 'CLEAR_ATTACHED');
  const active = { regKey: 'REG-9', partnerId: 'partner-b', status: 'accepted', protectedUntil: new Date(T0 + DAY).toISOString() };
  assert.equal(liveVerdict({ ...base, registrations: [reg, active], liveAccount: null }), 'CONFLICT_PARTNER');
  assert.equal(liveVerdict({ ...base, registrations: [reg, { ...active, status: 'rejected' }], liveAccount: null }), 'CLEAR');
  assert.equal(liveVerdict({ ...base, liveAccount: null, reg: { ...reg, verdict: 'INVALID' } }), 'INVALID');
});

test('an expiring window prompts pending rivals once and decides nothing', async () => {
  const w = world();
  await w.submit('REG-1', 'pa-user');
  const rival = await w.submit('REG-2', 'pb-user');
  assert.equal(rival.verdict, 'CONFLICT_PARTNER');
  const other = await w.submit('REG-3', 'pa-user', 'initech.com'); // unrelated domain, accepted
  assert.equal(other.status, 'accepted');
  w.clock.t = Date.parse(w.state.regs.get('REG-1').protectedUntil) + 1000;
  await expireWindows(w.deps);
  const notes = w.calls('comment').filter((c) => c[1] === 'REG-2' && /rival protection window/.test(c[2]));
  assert.equal(notes.length, 1);
  assert.equal(notes[0][3].isPublic, false);
  assert.equal(w.state.audit.filter((a) => a.event === 'rival_expired' && a.regKey === 'REG-2').length, 1);
  assert.equal(w.state.regs.get('REG-2').status, 'pending');
  assert.equal(w.decided('REG-2').length, 0);
  await expireWindows(w.deps);
  assert.equal(w.state.audit.filter((a) => a.event === 'rival_expired').length, 1);
});

test('a request with no known partner stays pending; nothing is protected for nobody', async () => {
  const w = world();
  const reg = await w.submit('REG-90', 'stranger');
  assert.equal(reg.status, 'pending');
  assert.equal(w.decided('REG-90').length, 0);
  // A real partner registering the same domain later is not blocked by it.
  assert.equal((await w.submit('REG-91', 'pa-user')).status, 'accepted');
});

test('two people deciding at once: only the first decision is recorded', async () => {
  const w = world({ accounts: { 'globex.com': account([openDeal()]) } });
  await w.submit('REG-92', 'pa-user');
  const both = await Promise.allSettled([
    decideRegistration({ issueKey: 'REG-92', decision: 'ACCEPT_INFLUENCED', reason: 'co-sell', accountId: 'ae-1' }, w.deps),
    decideRegistration({ issueKey: 'REG-92', decision: 'REJECT_EXISTING_DEAL', reason: 'ours', accountId: 'mgr' }, w.deps),
  ]);
  assert.equal(both.filter((r) => r.status === 'fulfilled').length, 1);
  assert.equal(w.decided('REG-92').length, 1);
});
