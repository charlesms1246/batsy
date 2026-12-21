import { domainToASCII } from 'node:url';
import { parse } from 'tldts';

// Reduces whatever a partner types to the registrable domain used as the join key
// against CRM accounts: "https://Shop.ACME.co.uk:443/contact" -> "acme.co.uk".
export function normaliseDomain(input) {
  if (typeof input !== 'string') return { ok: false, reason: 'EMPTY' };
  let s = input.trim().toLowerCase();
  if (!s) return { ok: false, reason: 'EMPTY' };
  if (s.includes('@')) s = s.slice(s.lastIndexOf('@') + 1);
  s = s.replace(/^[a-z][a-z0-9+.-]*:\/\//, '');
  s = s.split(/[/?#]/)[0];
  s = s.replace(/:\d+$/, '').replace(/\.+$/, '');
  if (s.startsWith('www.')) s = s.slice(4);
  if (!s || /\s/.test(s)) return { ok: false, reason: 'UNPARSEABLE' };

  const ascii = domainToASCII(s);
  if (!ascii) return { ok: false, reason: 'UNPARSEABLE' };

  const info = parse(ascii, { allowPrivateDomains: true });
  if (info.isIp) return { ok: false, reason: 'IP_ADDRESS' };
  if (!info.domain || !info.isIcann && !info.isPrivate) return { ok: false, reason: 'NO_REGISTRABLE_DOMAIN' };
  return { ok: true, domain: info.domain };
}
