import { test } from 'node:test';
import assert from 'node:assert/strict';
import { portalCheck, portalContext, portalDetail } from '../src/services/portal.js';
import { DECISION_MESSAGES } from '../src/core/partnerSafe.js';
import { DEFAULT_RULES } from '../src/core/rules.js';

// Everything a portal user must never see: rival names, owners, stages, amounts, dates, internal reasons.
const SECRETS = [
  'ZZ-RIVAL-NAME', 'ZZ-RIVAL-PARTNER', 'ZZ-RIVAL-NOTE', 'RIVAL-777', 'AE-SECRET-OWNER', 'ZZ-STAGE-SECRET', 'ZZ-ACCOUNT-SECRET',
  '987654.32', '987654', '2031-07-19', '2030-03-03', 'ZZ-REASON-SECRET', 'ZZ-A-ACTIVITY', '55555.55', 'ZZ-DEAL-NAME', 'ZZ-DEAL-ID-9',
];

const NOW = new Date('2027-02-10T12:00:00Z');
const D = {
  // open deal, owner and amount are internal; partnerId empty
  deal: { domain: 'deal.com', name: 'ZZ-ACCOUNT-SECRET', isCustomer: false, deals: [{ dealId: 'ZZ-DEAL-ID-9', name: 'ZZ-DEAL-NAME', isClosed: false, partnerId: null, ownerAccountIds: ['AE-SECRET-OWNER'], amount: 987654.32, stage: 'ZZ-STAGE-SECRET', closedAt: '2031-07-19' }] },
  cust: { domain: 'cust.com', name: 'ZZ-ACCOUNT-SECRET', isCustomer: true, deals: [{ dealId: 'ZZ-DEAL-ID-9', isClosed: true, isWon: true, ownerAccountIds: ['AE-SECRET-OWNER'], amount: 987654.32, closedAt: '2031-07-19' }] },
  both: { domain: 'both.com', name: 'ZZ-ACCOUNT-SECRET', isCustomer: true, deals: [{ dealId: 'ZZ-DEAL-ID-9', isClosed: false, partnerId: 'B', ownerAccountIds: ['AE-SECRET-OWNER'], amount: 987654.32, stage: 'ZZ-STAGE-SECRET' }] },
};
const reg = (o) => ({ issueId: '1', reporterAccountId: 'x', customerName: 'ZZ-RIVAL-NAME', note: 'ZZ-RIVAL-NOTE', decisionReason: 'ZZ-REASON-SECRET', ownerAccountId: 'AE-SECRET-OWNER', createdAt: '2027-01-01T00:00:00Z', ...o });
const REGS = [
  reg({ regKey: 'RIVAL-777', partnerId: 'A', domain: 'rival.com', status: 'accepted', decision: 'ACCEPT_SOURCED', decisionType: 'sourced', protectedUntil: '2030-03-03T00:00:00Z' }),
  reg({ regKey: 'RIVAL-778', partnerId: 'A', domain: 'pending.com', status: 'pending' }),
  reg({ regKey: 'RIVAL-779', partnerId: 'A', domain: 'expired.com', status: 'accepted', protectedUntil: '2026-01-01T00:00:00Z', decision: 'ACCEPT_SOURCED', decisionType: 'sourced' }),
  reg({ regKey: 'REG-B1', partnerId: 'B', domain: 'own-b.com', status: 'accepted', decision: 'ACCEPT_INFLUENCED', decisionType: 'influenced', protectedUntil: '2027-05-01T00:00:00Z' }),
  reg({ regKey: 'REG-B2', partnerId: 'B', domain: 'own-b2.com', status: 'rejected', decision: 'REJECT_EXISTING_DEAL' }),
];
const PARTNERS = { A: { id: 'A', name: 'ZZ-RIVAL-PARTNER', orgId: 'orgA' }, B: { id: 'B', name: 'Contoso', orgId: 'orgB' } };
const CREDITS = [
  { id: 1, regKey: 'RIVAL-777', partnerId: 'A', creditType: 'sourced', credit: 55555.55, amount: 987654.32, currency: 'USD', period: '2027-Q1', closeDate: '2030-03-03', reversalOf: null },
  { id: 2, regKey: 'REG-B1', partnerId: 'B', creditType: 'influenced', credit: 120, amount: 3000, currency: 'USD', period: '2027-Q1', closeDate: '2027-01-20', reversalOf: null },
];
const MDF = { A: { claims: [{ claimKey: 'MDF-1', activity: 'ZZ-A-ACTIVITY', amount: 55555.55, currency: 'USD', status: 'approved' }], budgets: [{ period: '2027-Q1', budget: 777000 }] }, B: { claims: [], budgets: [{ period: '2027-Q1', budget: 5000 }] } };

function makeDeps({ regs = REGS, calls = [] } = {}) {
  const count = (name, fn) => async (...a) => { calls.push(name); return fn(...a); };
  const repo = {
    getRules: count('getRules', async () => ({ ...DEFAULT_RULES })),
    getIndexMeta: count('getIndexMeta', async () => ({ refreshedAt: new Date(NOW - 5 * 60000).toISOString() })),
    accountFor: count('accountFor', async (d) => D[Object.keys(D).find((k) => D[k].domain === d)] ?? null),
    listDeals: count('listDeals', async () => Object.values(D).flatMap((a) => (a.deals ?? []).map((d) => ({ ...d, domain: d.domain ?? a.domain })))),
    registrationsForDomain: count('registrationsForDomain', async (d) => regs.filter((r) => r.domain === d)),
    partnersById: count('partnersById', async () => PARTNERS),
    partnerByOrgIds: count('partnerByOrgIds', async (ids) => Object.values(PARTNERS).find((p) => ids.includes(p.orgId)) ?? null),
    listPartners: count('listPartners', async () => Object.values(PARTNERS)),
    getRegistration: count('getRegistration', async (k) => regs.find((r) => r.regKey === k) ?? null),
    listCredits: count('listCredits', async ({ partnerId }) => CREDITS.filter((c) => c.partnerId === partnerId)),
    listMdf: count('listMdf', async (p) => MDF[p]),
  };
  const jira = {
    isStaff: async (id) => String(id).startsWith('staff'),
    organizationsOf: async (id) => (id === 'custA' ? [{ id: 'orgA' }] : id === 'custB' ? [{ id: 'orgB' }] : []),
  };
  return { repo, jira, now: () => NOW };
}

// Partner A's own data may reach A (and staff acting for A) but nobody else.
const A_OWN = ['RIVAL-777', '2030-03-03', 'ZZ-A-ACTIVITY', '55555.55'];
const scan = (label, value, { allowA = false } = {}) => {
  const text = typeof value === 'string' ? value : JSON.stringify(value) ?? '';
  for (const s of SECRETS) {
    if (allowA && A_OWN.includes(s)) continue;
    assert.ok(!text.includes(s), `${label} leaked ${s}: ${text.slice(0, 200)}`);
  }
};
// The partner a caller effectively speaks for, mirroring the documented rule (staff may name one; customers get their own).
const effective = ({ accountId, actingFor }) => (String(accountId).startsWith('staff') ? (PARTNERS[actingFor] ? actingFor : null) : { custA: 'A', custB: 'B' }[accountId] ?? null);

// Deterministic PRNG so failures reproduce.
function rng(seed) { let s = seed; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32); }
const pick = (r, a) => a[Math.floor(r() * a.length)];

const KNOWN = ['deal.com', 'cust.com', 'both.com', 'rival.com', 'pending.com', 'expired.com', 'own-b.com', 'own-b2.com', 'clear.com'];
function randomDomain(r) {
  const base = pick(r, [...KNOWN, ...KNOWN, 'Shop.' + pick(r, KNOWN).toUpperCase() + '/x?y=1', 'https://www.' + pick(r, KNOWN), 'user@' + pick(r, KNOWN),
    r().toString(36).slice(2) + '.io', '', '   ', 'not a domain', 'a'.repeat(300) + '.com', '日本.jp', null, undefined, 42, {}, 'localhost', '1.2.3.4', 'x..com', pick(r, KNOWN) + '.']);
  return base;
}
const CALLERS = [
  { accountId: 'custA' }, { accountId: 'custB' }, { accountId: 'custB', actingFor: 'A' }, { accountId: 'custA', actingFor: 'B' },
  { accountId: 'staff1' }, { accountId: 'staff1', actingFor: 'A' }, { accountId: 'staff1', actingFor: 'B' }, { accountId: 'staff1', actingFor: 'nope' },
  { accountId: 'anon' }, { accountId: null }, { accountId: 'custB', actingFor: 'B' },
];

test('B6 fuzz: no portalCheck response or error carries a seeded secret', async () => {
  const r = rng(20261222);
  const deps = makeDeps();
  let ran = 0;
  for (let i = 0; i < 1500; i++) {
    const caller = pick(r, CALLERS);
    const domain = randomDomain(r);
    let res;
    try { res = await portalCheck({ domain, ...caller }, deps); } catch (e) { scan('error message', String(e.message)); scan('error stack', String(e.stack).split('\n')[0]); continue; }
    scan(`check(${JSON.stringify(domain)}, ${JSON.stringify(caller)})`, res, { allowA: effective(caller) === 'A' });
    const keys = Object.keys(res);
    assert.ok(keys.every((k) => ['valid', 'answerCode', 'message', 'domain', 'ownKey', 'checkToken'].includes(k)), `keys ${keys}`);
    if (res.ownKey) assert.equal(REGS.find((x) => x.regKey === res.ownKey)?.partnerId, effective(caller), 'ownKey must belong to the caller');
    ran++;
  }
  assert.ok(ran > 1000);
});

test('B6 fuzz: portalDetail never exposes another partner or an internal reason', async () => {
  const r = rng(7);
  const deps = makeDeps();
  const keys = [...REGS.map((x) => x.regKey), 'REG-404', '', 'x'.repeat(500), null, undefined];
  for (let i = 0; i < 600; i++) {
    const issueKey = pick(r, keys);
    const caller = pick(r, CALLERS);
    let res;
    try { res = await portalDetail({ issueKey, accountId: caller.accountId }, deps); } catch (e) { scan('detail error', String(e.message)); continue; }
    scan(`detail(${issueKey}, ${caller.accountId})`, res, { allowA: caller.accountId === 'custA' || String(caller.accountId).startsWith('staff') });
    const owner = REGS.find((x) => x.regKey === issueKey)?.partnerId;
    const viewer = { custA: 'A', custB: 'B' }[caller.accountId];
    if (viewer && viewer !== owner) assert.deepEqual(res, EMPTY, `other partner's key must look unknown (${issueKey} as ${caller.accountId})`);
    // Partner A's own numbers (credit 55555.55, activity) only ever reach staff or A.
    if (viewer === 'B') assert.ok(!JSON.stringify(res).includes('55555.55') && !JSON.stringify(res).includes('ZZ-A-ACTIVITY'));
  }
});

const EMPTY = { status: 'Received', reason: null, protectedUntil: null, daysLeft: null, creditLines: [], mdf: null };

test("Partner B's customer on Partner A's key gets the empty Received shape, identical to an unknown key", async () => {
  const deps = makeDeps();
  const other = await portalDetail({ issueKey: 'RIVAL-777', accountId: 'custB' }, deps);
  const missing = await portalDetail({ issueKey: 'REG-404', accountId: 'custB' }, deps);
  assert.deepEqual(other, EMPTY);
  assert.deepEqual(other, missing);
  assert.deepEqual(await portalDetail({ issueKey: 'RIVAL-777', accountId: 'anon' }, deps), EMPTY);
  const own = await portalDetail({ issueKey: 'REG-B1', accountId: 'custB' }, deps);
  assert.equal(own.status, 'Accepted and protected');
  assert.deepEqual(own.creditLines, [{ period: '2027-Q1', kind: 'influenced', status: 'Recorded' }]);
  assert.doesNotMatch(JSON.stringify(own.creditLines), /120|3000|2027-01-20|USD/);
  assert.equal(own.mdf.budget, 5000);
});

test('actingFor is honoured only for staff', async () => {
  const deps = makeDeps();
  const strip = ({ checkToken, ...rest }) => rest;
  // Customer B naming A must get exactly what B gets without it, on a domain only A registered.
  for (const domain of ['rival.com', 'pending.com', 'own-b.com', 'clear.com', 'deal.com']) {
    const plain = strip(await portalCheck({ domain, accountId: 'custB' }, deps));
    const spoof = strip(await portalCheck({ domain, accountId: 'custB', actingFor: 'A' }, deps));
    assert.deepEqual(spoof, plain, `${domain}: customer actingFor changed the answer`);
  }
  const asStaff = await portalCheck({ domain: 'own-b.com', accountId: 'staff1', actingFor: 'B' }, deps);
  assert.equal(asStaff.answerCode, 'ALREADY_REGISTERED');
  assert.equal(asStaff.ownKey, 'REG-B1');
  const ctxCustomer = await portalContext({ accountId: 'custB' }, deps);
  assert.deepEqual([ctxCustomer.canActFor, ctxCustomer.partners], [false, []]);
  assert.equal((await portalContext({ accountId: 'staff1' }, deps)).canActFor, true);
  scan('customer context', ctxCustomer);
});

test('decision text reaching the portal is always a fixed message, even if the stored reason holds secrets', async () => {
  const allowed = new Set(Object.values(DECISION_MESSAGES));
  const decisions = [...Object.keys(DECISION_MESSAGES), 'WEIRD', "ZZ-REASON-SECRET", null, undefined];
  for (const status of ['pending', 'accepted', 'rejected', 'duplicate', 'expired', 'bogus']) {
    for (const decision of decisions) {
      const regs = [reg({ regKey: 'REG-T', partnerId: 'B', domain: 't.com', status, decision, decisionType: 'sourced', decisionReason: 'ZZ-REASON-SECRET 987654.32 AE-SECRET-OWNER', protectedUntil: '2027-05-01T00:00:00Z' })];
      const res = await portalDetail({ issueKey: 'REG-T', accountId: 'custB' }, makeDeps({ regs }));
      scan(`reason ${status}/${decision}`, res);
      assert.ok(res.reason === null || allowed.has(res.reason), `reason "${res.reason}" is not a fixed message`);
      if (status === 'pending') assert.equal(res.reason, null);
    }
  }
});

test('timing class: same answer means same key set and same repository work', async () => {
  const classes = {
    NEEDS_REVIEW: [['rival.com', 'rival partner'], ['deal.com', 'open vendor deal']],
    NO_CONFLICT: [['clear.com', 'no data'], ['expired.com', 'expired rival'], ['pending.com', 'pending rival']],
  };
  for (const [code, domains] of Object.entries(classes)) {
    const seen = [];
    for (const [domain, why] of domains) {
      const calls = [];
      const res = await portalCheck({ domain, accountId: 'custB' }, makeDeps({ calls }));
      assert.equal(res.answerCode, code, `${domain} (${why})`);
      const { checkToken, domain: d, ...rest } = res;
      seen.push({ why, keys: Object.keys(res).sort().join(), body: rest, calls: calls.join() });
    }
    for (const s of seen.slice(1)) {
      assert.equal(s.keys, seen[0].keys, `${code}: key set differs for ${s.why} vs ${seen[0].why}`);
      assert.deepEqual(s.body, seen[0].body);
      assert.equal(s.calls, seen[0].calls, `${code}: repo call sequence differs for ${s.why}`);
    }
  }
});

// Surface gate: every resolver is reachable from every module's iframe, so each must refuse the wrong surface.
test('resolvers refuse calls from the wrong surface', async () => {
  const { readFileSync } = await import('node:fs');
  const { resolver } = await import('../src/index.js');
  const src = readFileSync(new URL('../src/index.js', import.meta.url), 'utf8');
  const calls = [...src.matchAll(/^define\('([^']+)'/gm)].map((m) => m[1]);
  const surfaces = Object.fromEntries([...src.matchAll(/^define\('([^']+)'[\s\S]*?'(portal|agent|admin)'\);$/gm)].map((m) => [m[1], m[2]]));
  assert.ok(calls.length > 20);
  assert.deepEqual(Object.keys(surfaces), calls, 'every resolver declares a surface');
  const PORTAL = ['portal-create', 'portal-detail'];
  const AGENT = ['issue-check', 'ledger-page', 'admin-programme'];
  const OTHER = [undefined, '', 'partner-desk', 'act-sourced', 'unknown'];
  const log = console.log;
  console.log = () => {};
  try {
    for (const [name, surface] of Object.entries(surfaces)) {
      const refused =
        surface === 'portal' ? [...AGENT, ...OTHER] : surface === 'admin' ? [...PORTAL, 'issue-check', 'ledger-page', ...OTHER] : [...PORTAL, ...OTHER];
      for (const moduleKey of refused) {
        await assert.rejects(
          resolver({ call: { functionKey: name, payload: { period: '2027-Q1', domain: 'globex.com' } }, context: { moduleKey } }, { principal: { accountId: 'x' } }),
          /Not available here/, `${name} from ${moduleKey}`);
      }
    }
  } finally {
    console.log = log;
  }
  for (const name of ['ledger.get', 'export.payout', 'issue.check', 'index.status']) assert.equal(surfaces[name], 'agent', name);
  for (const name of ['admin.partners.list', 'admin.partners.save', 'admin.saveRules', 'admin.push', 'admin.loadDemo']) assert.equal(surfaces[name], 'admin', name);
  for (const name of ['portal.check', 'portal.context', 'portal.detail', 'mdf.submit']) assert.equal(surfaces[name], 'portal', name);
});
