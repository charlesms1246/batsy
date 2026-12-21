import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RULES, VERDICTS, INPUT_SPACE, allInputs, decide, inputsFor } from '../src/core/verdict.js';

// Independent restatement of the policy, written as nested conditions rather than a table.
function oracle(i) {
  if (!i.domainValid) return 'INVALID';
  if (i.ownRegistration) return 'DUPLICATE_OWN';
  if (i.otherWindow === 'active') return 'CONFLICT_PARTNER';
  if (i.openDeal) return i.dealPartner === 'this' ? 'CLEAR_ATTACHED' : 'CONFLICT_DEAL';
  return i.isCustomer ? 'EXISTING_CUSTOMER' : 'CLEAR';
}

const combos = [...allInputs()];
const expectedCount = Object.values(INPUT_SPACE).reduce((n, values) => n * values.length, 1);

test('enumerates the whole input space', () => {
  assert.equal(combos.length, expectedCount);
  assert.equal(new Set(combos.map((c) => JSON.stringify(c))).size, expectedCount);
});

test('rules are in fixed order 1..7 and end with a catch-all', () => {
  assert.deepEqual(RULES.map((r) => r.order), [1, 2, 3, 4, 5, 6, 7]);
  assert.deepEqual(RULES.map((r) => r.verdict), VERDICTS);
  assert.ok(combos.every((c) => RULES.at(-1).when(c)));
});

test('every combination gets exactly one verdict, matching the oracle', () => {
  for (const c of combos) {
    const { verdict, rule } = decide(c);
    const firstMatch = RULES.find((r) => r.when(c));
    assert.equal(rule, firstMatch.order);
    assert.equal(verdict, oracle(c), JSON.stringify(c));
  }
});

test('every verdict is reachable', () => {
  const seen = new Set(combos.map((c) => decide(c).verdict));
  assert.deepEqual([...seen].sort(), [...VERDICTS].sort());
});

const now = new Date('2026-12-22T00:00:00Z');
const future = '2027-03-01T00:00:00Z';
const past = '2026-01-01T00:00:00Z';

test('inputsFor: rival in-window registration is active, expired drops out', () => {
  const active = inputsFor({ domainValid: true, partnerId: 'B', registrations: [{ partnerId: 'A', status: 'accepted', protectedUntil: future }], now });
  assert.equal(active.otherWindow, 'active');
  assert.equal(decide(active).verdict, 'CONFLICT_PARTNER');
  const lapsed = inputsFor({ domainValid: true, partnerId: 'B', registrations: [{ partnerId: 'A', status: 'accepted', protectedUntil: past }], now });
  assert.equal(lapsed.otherWindow, 'expired');
  assert.equal(decide(lapsed).verdict, 'CLEAR');
});

test('inputsFor: own pending or in-window registration is a duplicate; own expired is not', () => {
  const pending = inputsFor({ domainValid: true, partnerId: 'B', registrations: [{ partnerId: 'B', status: 'pending' }], now });
  assert.equal(decide(pending).verdict, 'DUPLICATE_OWN');
  const expired = inputsFor({ domainValid: true, partnerId: 'B', registrations: [{ partnerId: 'B', status: 'expired', protectedUntil: past }], now });
  assert.equal(decide(expired).verdict, 'CLEAR');
});

test('inputsFor: open deal attached to this partner beats an unattached one', () => {
  const account = { isCustomer: true, deals: [{ isClosed: false, partnerId: null }, { isClosed: false, partnerId: 'B' }] };
  assert.equal(decide(inputsFor({ domainValid: true, partnerId: 'B', account, now })).verdict, 'CLEAR_ATTACHED');
  assert.equal(decide(inputsFor({ domainValid: true, partnerId: 'A', account, now })).verdict, 'CONFLICT_DEAL');
});

test('inputsFor: customer with only closed deals is an existing customer', () => {
  const account = { isCustomer: true, deals: [{ isClosed: true, partnerId: null }] };
  assert.equal(decide(inputsFor({ domainValid: true, partnerId: 'A', account, now })).verdict, 'EXISTING_CUSTOMER');
});
