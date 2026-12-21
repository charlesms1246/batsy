// Registers the persisted Cypher queries as a contributor on the app and prints the
// `forge variables set` lines that store each key. Safe to rerun: identical text returns the same key.
//
//   SITE=acme.atlassian.net EMAIL=you@acme.com API_TOKEN=... node scripts/registerQueries.mjs
//   node scripts/registerQueries.mjs --check        lists TWG_QUERY_* variables not yet set
//
// ENV (default development) picks the Forge environment for --check. The app id is read from manifest.yml.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { QUERIES } from '../src/graph/queries.js';

const forgeEnv = process.env.ENV || 'development';
const names = Object.values(QUERIES).map((q) => q.env);

if (process.argv.includes('--check')) {
  const out = execFileSync('forge', ['variables', 'list', '-e', forgeEnv, '--non-interactive'], { encoding: 'utf8' });
  const set = new Set(out.match(/TWG_QUERY_[A-Z_]+/g) ?? []);
  const missing = names.filter((n) => !set.has(n));
  console.log(missing.length ? `Missing in ${forgeEnv}:\n${missing.join('\n')}` : `All ${names.length} query variables are set in ${forgeEnv}.`);
  process.exit(missing.length ? 1 : 0);
}

const { SITE, EMAIL, API_TOKEN } = process.env;
if (!SITE || !EMAIL || !API_TOKEN) {
  console.error('Set SITE, EMAIL and API_TOKEN in the environment.');
  process.exit(1);
}
const appId = readFileSync(new URL('../manifest.yml', import.meta.url), 'utf8').match(/id:\s*(ari:cloud:ecosystem::app\/[\w-]+)/)?.[1];
if (!appId) {
  console.error('No app id in manifest.yml; run forge register first.');
  process.exit(1);
}
const auth = Buffer.from(`${EMAIL}:${API_TOKEN}`).toString('base64');

let failed = 0;
for (const [name, q] of Object.entries(QUERIES)) {
  const res = await fetch(`https://${SITE}/gateway/api/twg/cypher-queries`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Basic ${auth}` },
    body: JSON.stringify({ appId, name: `batsy-${name}`, cypher: q.cypher, paramsSchema: q.params }),
  });
  const body = await res.json().catch(() => ({}));
  if (res.ok && body.queryKey) console.log(`forge variables set -e ${forgeEnv} ${q.env} ${body.queryKey}`);
  else {
    failed++;
    console.error(`# ${name} FAILED ${res.status}: ${JSON.stringify(body).slice(0, 300)}`);
  }
}
console.log(`# Wait about a minute for new queries to propagate. Variables apply after "forge deploy -e ${forgeEnv}".`);
process.exit(failed ? 1 : 0);
