import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normaliseDomain } from '../src/core/domain.js';

const valid = [
  ['https://Shop.ACME.co.uk:443/contact', 'acme.co.uk'],
  ['Shop.ACME.co.uk/x', 'acme.co.uk'],
  ['acme.co.uk', 'acme.co.uk'],
  ['shop.acme.co.uk', 'acme.co.uk'],
  ['www.globex.com', 'globex.com'],
  ['HTTP://WWW.GLOBEX.COM', 'globex.com'],
  ['globex.com.', 'globex.com'],
  ['  globex.com  ', 'globex.com'],
  ['globex.com?ref=1#top', 'globex.com'],
  ['jane@initech.com', 'initech.com'],
  ['example.com.au', 'example.com.au'],
  ['sub.example.com.au', 'example.com.au'],
  ['foo.github.io', 'foo.github.io'],
  ['bar.foo.github.io', 'foo.github.io'],
  ['münchen.de', 'xn--mnchen-3ya.de'],
  ['xn--mnchen-3ya.de', 'xn--mnchen-3ya.de'],
  ['https://bücher.example.com/x', 'example.com'],
  ['acme.co.jp', 'acme.co.jp'],
  ['deep.a.b.acme.io', 'acme.io'],
];

const invalid = [
  ['', 'EMPTY'],
  ['   ', 'EMPTY'],
  [null, 'EMPTY'],
  ['co.uk', 'NO_REGISTRABLE_DOMAIN'],
  ['com', 'NO_REGISTRABLE_DOMAIN'],
  ['localhost', 'NO_REGISTRABLE_DOMAIN'],
  ['acme.unknowntld', 'NO_REGISTRABLE_DOMAIN'],
  ['127.0.0.1', 'IP_ADDRESS'],
  ['a b.com', 'UNPARSEABLE'],
];

for (const [input, domain] of valid) {
  test(`normalises ${JSON.stringify(input)}`, () => {
    assert.deepEqual(normaliseDomain(input), { ok: true, domain });
  });
}

for (const [input, reason] of invalid) {
  test(`rejects ${JSON.stringify(input)}`, () => {
    assert.deepEqual(normaliseDomain(input), { ok: false, reason });
  });
}
