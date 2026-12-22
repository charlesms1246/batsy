import { test } from 'node:test';
import assert from 'node:assert/strict';
import { creditLineFor, replay, reversalFor, netLines, periodOf, summarise } from '../src/core/credit.js';
import { DEFAULT_RULES, validateRules, protectedUntil, freshness } from '../src/core/rules.js';
import { payoutCsv, attributionCsv, toCsv } from '../src/core/csv.js';

const rules = DEFAULT_RULES;
const won = { dealId: 'OPP-1', isClosed: true, isWon: true, closedAt: '2026-11-15T10:00:00Z', amount: 48000, currency: 'USD' };
const reg = { regKey: 'REG-31', partnerId: 'A', decisionType: 'sourced', dealId: 'OPP-1' };

test('won close creates exactly one credit line at the sourced rate', () => {
  const line = creditLineFor(reg, won, rules);
  assert.equal(line.credit, 4800);
  assert.equal(line.period, '2026-Q4');
  assert.equal(line.closeDate, '2026-11-15');
});

test('open, lost or missing deals create no credit', () => {
  assert.equal(creditLineFor(reg, { ...won, isClosed: false }, rules), null);
  assert.equal(creditLineFor(reg, { ...won, isWon: false }, rules), null);
  assert.equal(creditLineFor(reg, undefined, rules), null);
});

test('influenced uses the influenced rate', () => {
  assert.equal(creditLineFor({ ...reg, decisionType: 'influenced' }, won, rules).credit, 2400);
});

test('replay of an unchanged period has 0 differences; a rate change shows as a diff', () => {
  const line = { id: 1, ...creditLineFor(reg, won, rules) };
  const same = replay({ lines: [line], registrations: [reg], dealsById: { 'OPP-1': won }, rules, period: '2026-Q4' });
  assert.equal(same.differences.length, 0);
  assert.equal(same.linesChecked, 1);
  const changed = replay({ lines: [line], registrations: [reg], dealsById: { 'OPP-1': won }, rules: { ...rules, sourcedRate: 0.12 }, period: '2026-Q4' });
  assert.deepEqual(changed.differences[0].fields, ['rate', 'credit']);
});

test('reversal nets the line to zero', () => {
  const line = { id: 7, ...creditLineFor(reg, won, rules) };
  const rev = reversalFor(line, 'Deal reopened');
  assert.equal(line.credit + rev.credit, 0);
  assert.equal(netLines([line, rev]).length, 0);
});

test('summary totals equal the sum of lines', () => {
  const lines = [
    creditLineFor(reg, won, rules),
    creditLineFor({ ...reg, regKey: 'REG-2', partnerId: 'B', decisionType: 'influenced' }, { ...won, amount: 1000.5 }, rules),
  ];
  const s = summarise(lines, { A: { name: 'Partner A' } });
  assert.equal(s.total, lines.reduce((t, l) => t + l.credit, 0));
  assert.equal(s.byPartner[0].name, 'Partner A');
});

test('rules: validation, window and freshness', () => {
  assert.throws(() => validateRules({ windowDays: 0 }));
  assert.throws(() => validateRules({ expansionRule: 'maybe' }));
  assert.equal(validateRules({ windowDays: '60' }).windowDays, 60);
  assert.equal(protectedUntil('2026-01-01T00:00:00.000Z', 90), '2026-04-01T00:00:00.000Z');
  const now = new Date('2026-12-22T12:00:00Z');
  assert.equal(freshness('2026-12-22T11:44:00Z', rules, now).needsRefresh, true);
  assert.equal(freshness('2026-12-22T11:55:00Z', rules, now).needsRefresh, false);
  assert.equal(freshness('2026-12-14T11:00:00Z', rules, now).stale, true);
  assert.equal(freshness(null, rules, now).stale, true);
  assert.equal(periodOf('2026-03-31T23:59:59Z'), '2026-Q1');
});

test('csv escapes quotes, commas and formula prefixes', () => {
  const csv = toCsv([{ key: 'a', label: 'A' }], [{ a: 'x,"y"' }, { a: '=SUM(1)' }, { a: -5 }]);
  assert.equal(csv, 'A\r\n"x,""y"""\r\n\'=SUM(1)\r\n-5\r\n');
  const p = payoutCsv([creditLineFor(reg, won, rules)], { A: { name: 'Partner A' } }, '2026-Q4');
  assert.match(p.csv, /2026-Q4,A,Partner A,REG-31,OPP-1,2026-11-15,sourced,48000,USD,0.1,4800/);
  const at = attributionCsv([reg], '2026-Q4');
  assert.match(at.csv, /OPP-1,A,Sourced,REG-31/);
});

test('totals never add different currencies together', () => {
  const s = summarise([
    { partnerId: 'A', creditType: 'sourced', credit: 100, currency: 'USD' },
    { partnerId: 'A', creditType: 'sourced', credit: 100, currency: 'EUR' },
  ], {});
  assert.equal(s.byPartner.length, 2);
  assert.deepEqual(s.byCurrency, { USD: 100, EUR: 100 });
  assert.equal(s.total, null);
});
