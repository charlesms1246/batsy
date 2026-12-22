import api from '@forge/api';
import { queryKey, QUERIES } from './queries.js';

const FRAGMENTS = {
  ExternalCustomerOrg: 'id externalId displayName url accountType lastUpdatedAt',
  ExternalDeal: 'id externalId displayName description url accountName stage status isClosed dealClosedAt lastUpdatedAt',
  ExternalMessage: 'id externalId description createdAt',
  ExternalDocument: 'id externalId displayName title url lastUpdatedAt content { text }',
  AtlassianUser: 'id accountId',
  ExternalVideo: 'id displayName url durationInSeconds',
  ExternalWorkItem: 'id displayName description status',
  ExternalCalendarEvent: 'id startedAt attendees { user { ... on AtlassianUser { email } } }',
  LoomVideo: 'id name url',
  ExternalWorker: 'id displayName workerUser { ... on AtlassianUser { accountId name } }',
};

// Fields the graph refused for this client (PII-classified); learned per runtime and left out.
const refused = new Set();
const fieldsOf = (t) => FRAGMENTS[t].split(' ').filter((f) => !refused.has(`${t}.${f}`)).join(' ');
const selection = (types) => types.map((t) => `... on ${t} { ${fieldsOf(t)} }`).join('\n');
const PII = /Field\s+'?(\w+)\.(\w+)'?\s+is classified as PII/i;

const buildQuery = (types) => `query batsy_page($queryKey: String!, $queryParams: CypherRequestParams, $after: String) {
  customQuery(queryKey: $queryKey, queryParams: $queryParams, first: 25, after: $after) {
    edges { node { columns { key value { __typename ... on CypherQueryResultNode { id data { __typename
      ${selection(types)}
    } } } } } }
    pageInfo { hasNextPage endCursor }
  }
}`;

export const UNAVAILABLE = 'graph read unavailable';
const failed = (reason) => ({ rows: [], hasNextPage: false, endCursor: null, error: `${UNAVAILABLE}: ${reason}` });

// Runs one page of a persisted query as the current user. Returns
// { rows: [{column: node}], hasNextPage, endCursor, error? } and never throws: a missing
// query key, a transport failure and a GraphQL error all come back as `error`.
export async function runPage(name, types, { params, after, env, asUser } = {}) {
  const key = queryKey(name, env);
  if (!key) return failed(`query ${name} is not registered (${QUERIES[name]?.env ?? name} not set)`);
  const call = asUser ?? ((q, v) => api.asUser().requestTeamworkGraph(q, v));
  let body;
  for (let attempt = 0; ; attempt++) {
    // Each attempt notes what it selected, so a field refused meanwhile by a concurrent call still retries.
    const sent = new Set(types.flatMap((t) => fieldsOf(t).split(' ').map((f) => `${t}.${f}`)));
    try {
      const res = await call(buildQuery(types), { queryKey: key, queryParams: params, after: after ?? null });
      body = typeof res?.json === 'function' ? await res.json() : res;
    } catch (e) {
      return failed(e?.message ?? String(e));
    }
    const pii = (body?.errors ?? []).map((e) => PII.exec(e?.message ?? '')).find(Boolean);
    if (!pii || attempt >= 5 || !sent.has(`${pii[1]}.${pii[2]}`)) break;
    console.log(`[graph] ${pii[1]}.${pii[2]} is PII-classified; retrying without it`);
    refused.add(`${pii[1]}.${pii[2]}`);
  }
  const conn = body?.data?.customQuery;
  if (body?.errors?.length || !conn) {
    const e = body?.errors?.[0];
    return failed(e?.extensions?.code || e?.message || 'no data');
  }
  const rows = conn.edges.map((edge) => {
    const row = {};
    // _nodeId is the graph node's own id, kept so diagnostics can show what a column matched.
    for (const c of edge.node.columns) if (c.value?.data) row[c.key] = { _nodeId: c.value.id ?? null, ...c.value.data };
    return row;
  });
  const cols = conn.edges.flatMap((e) => e.node.columns).filter((c) => /activation\//.test(c.value?.id ?? ''));
  const byAct = {};
  for (const c of cols) { const a = c.value.id.match(/activation\/([\w-]{8})/)[1]; const k = c.value.data ? 'data' : 'null'; byAct[a] = { ...byAct[a], [k]: (byAct[a]?.[k] ?? 0) + 1 }; }
  if (cols.some((c) => !c.value.data)) console.log(`[graph] ${name}: nodes by activation`, JSON.stringify(byAct), `hasNext=${!!conn.pageInfo?.hasNextPage}`);
  if (cols.some((c) => !c.value.data) && !after && !globalThis.__batsyExp?.[name]) {
    globalThis.__batsyExp = { ...globalThis.__batsyExp, [name]: true };
    for (const t of types) {
      for (const drop of [null, ...FRAGMENTS[t].split(' ').filter((f) => /^\w+$/.test(f) && f !== 'id')]) {
        const frag = drop === null ? 'id externalId' : FRAGMENTS[t].split(' ').filter((f) => f !== drop && !refused.has(`${t}.${f}`)).join(' ');
        const q = buildQuery(types).replace(`... on ${t} { ${fieldsOf(t)} }`, `... on ${t} { ${frag} }`);
        try {
          const r = await call(q, { queryKey: key, queryParams: params, after: null });
          const b = typeof r?.json === 'function' ? await r.json() : r;
          const cs = (b?.data?.customQuery?.edges ?? []).flatMap((e) => e.node.columns).filter((c) => /activation\//.test(c.value?.id ?? ''));
          console.log(`[graph-exp] ${name} ${t} ${drop === null ? 'minimal' : `without ${drop}`}: data=${cs.filter((c) => c.value.data).length} null=${cs.filter((c) => !c.value.data).length} err=${JSON.stringify(b?.errors?.[0]?.message ?? null).slice(0, 120)}`);
        } catch (e) { console.log(`[graph-exp] ${name} ${t} failed`, e?.message); }
      }
    }
  }
  return { rows, hasNextPage: !!conn.pageInfo?.hasNextPage, endCursor: conn.pageInfo?.endCursor ?? null };
}
