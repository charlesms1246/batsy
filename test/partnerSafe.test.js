import { test } from 'node:test';
import assert from 'node:assert/strict';
import { VERDICTS } from '../src/core/verdict.js';
import { partnerAnswer, assertPartnerSafe, answerCodeFor } from '../src/core/partnerSafe.js';

test('every verdict maps to a schema-safe answer, fresh and stale', () => {
  for (const verdict of VERDICTS) {
    for (const stale of [false, true]) {
      const ownKey = verdict === 'DUPLICATE_OWN' ? 'REG-7' : undefined;
      const res = partnerAnswer({ verdict, stale, decisionDays: 3, ownKey, domain: 'acme.com' });
      assert.doesNotThrow(() => assertPartnerSafe(res, { decisionDays: 3, ownKeys: ['REG-7'] }));
    }
  }
});

test('rival partner and vendor deal are indistinguishable', () => {
  const a = partnerAnswer({ verdict: 'CONFLICT_PARTNER', decisionDays: 3, domain: 'globex.com' });
  const b = partnerAnswer({ verdict: 'CONFLICT_DEAL', decisionDays: 3, domain: 'globex.com' });
  assert.deepEqual(a, b);
});

test('a stale index turns CRM-derived answers into needs review', () => {
  assert.equal(answerCodeFor('CLEAR', { stale: true }), 'NEEDS_REVIEW');
  assert.equal(answerCodeFor('EXISTING_CUSTOMER', { stale: true }), 'NEEDS_REVIEW');
  assert.equal(answerCodeFor('DUPLICATE_OWN', { stale: true }), 'ALREADY_REGISTERED');
  assert.equal(answerCodeFor('INVALID', { stale: true }), 'INVALID');
});

test('guard rejects extra fields, foreign keys and free text', () => {
  const base = partnerAnswer({ verdict: 'CLEAR', decisionDays: 3, domain: 'acme.com' });
  assert.throws(() => assertPartnerSafe({ ...base, owner: 'Dana' }, { decisionDays: 3 }));
  assert.throws(() => assertPartnerSafe({ ...base, message: 'Owned by Dana' }, { decisionDays: 3 }));
  const dup = partnerAnswer({ verdict: 'DUPLICATE_OWN', decisionDays: 3, ownKey: 'REG-9' });
  assert.throws(() => assertPartnerSafe(dup, { decisionDays: 3, ownKeys: ['REG-1'] }));
});
