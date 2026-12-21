import api from '@forge/api';
import { queryKey } from './queries.js';

const FRAGMENTS = {
  ExternalCustomerOrg: 'id externalId displayName url accountType industry country lastUpdatedAt',
  ExternalDeal: 'id externalId displayName description url accountName stage status isClosed dealClosedAt lastUpdatedAt',
  ExternalMessage: 'id externalId description url createdAt',
  ExternalDocument: 'id externalId displayName title url lastUpdatedAt content { text }',
  AtlassianUser: 'id',
  ExternalVideo: 'id displayName url durationInSeconds',
  ExternalWorkItem: 'id displayName description status',
  ExternalCalendarEvent: 'id startedAt attendees { user { ... on AtlassianUser { email } } }',
  LoomVideo: 'id name url',
  ExternalWorker: 'id displayName workerUser { ... on AtlassianUser { accountId name } }',
};

const selection = (types) => types.map((t) => `... on ${t} { ${FRAGMENTS[t]} }`).join('\n');

const buildQuery = (types) => `query batsy_page($queryKey: String!, $queryParams: CypherRequestParams, $after: String) {
  customQuery(queryKey: $queryKey, queryParams: $queryParams, first: 25, after: $after) {
    edges { node { columns { key value { __typename ... on CypherQueryResultNode { id data { __typename
      ${selection(types)}
    } } } } } }
    pageInfo { hasNextPage endCursor }
  }
}`;

// Runs one page of a persisted query as the current user. Returns
// { rows: [{column: node}], hasNextPage, endCursor, error? } and never throws on GraphQL errors.
export async function runPage(name, types, { params, after, env, asUser } = {}) {
  const key = queryKey(name, env);
  if (!key) return { rows: [], hasNextPage: false, endCursor: null, error: `query ${name} is not registered` };
  const call = asUser ?? ((q, v) => api.asUser().requestTeamworkGraph(q, v));
  const res = await call(buildQuery(types), { queryKey: key, queryParams: params, after: after ?? null });
  const body = typeof res?.json === 'function' ? await res.json() : res;
  const conn = body?.data?.customQuery;
  if (body?.errors?.length || !conn) {
    const e = body?.errors?.[0];
    return { rows: [], hasNextPage: false, endCursor: null, error: e?.extensions?.code || e?.message || 'no data' };
  }
  const rows = conn.edges.map((edge) => {
    const row = {};
    for (const c of edge.node.columns) if (c.value?.data) row[c.key] = c.value.data;
    return row;
  });
  return { rows, hasNextPage: !!conn.pageInfo?.hasNextPage, endCursor: conn.pageInfo?.endCursor ?? null };
}
