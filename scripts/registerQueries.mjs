// Registers the persisted Cypher queries once, as a contributor on the app, and prints the
// `forge variables set` commands that store each key.
// Usage: SITE=acme.atlassian.net APP_ID=ari:cloud:ecosystem::app/<id> EMAIL=you@x API_TOKEN=... node scripts/registerQueries.mjs
import { QUERIES } from '../src/graph/queries.js';

const { SITE, APP_ID, EMAIL, API_TOKEN } = process.env;
if (!SITE || !APP_ID || !EMAIL || !API_TOKEN) {
  console.error('Set SITE, APP_ID, EMAIL and API_TOKEN');
  process.exit(1);
}
const auth = Buffer.from(`${EMAIL}:${API_TOKEN}`).toString('base64');

for (const [name, q] of Object.entries(QUERIES)) {
  const res = await fetch(`https://${SITE}/gateway/api/twg/cypher-queries`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Basic ${auth}` },
    body: JSON.stringify({ appId: APP_ID, name: `batsy-${name}`, cypher: q.cypher, paramsSchema: q.params }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) console.error(`# ${name}: ${res.status} ${JSON.stringify(body)}`);
  else console.log(`forge variables set ${q.env} ${body.queryKey}`);
}
