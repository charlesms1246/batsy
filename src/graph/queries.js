// Persisted Cypher the app executes by key. A contributor registers each one once
// (scripts/registerQueries.mjs); the keys come from Forge environment variables.
export const QUERIES = {
  orgs: {
    env: 'TWG_QUERY_ORGS',
    cypher: 'MATCH (o:ExternalCustomerOrg) RETURN o',
    params: [],
  },
  deals: {
    env: 'TWG_QUERY_DEALS',
    cypher: 'MATCH (d:ExternalDeal) RETURN d',
    params: [],
  },
  dealsWithOwners: {
    env: 'TWG_QUERY_DEALS_OWNERS',
    cypher: 'MATCH (d:ExternalDeal) OPTIONAL MATCH (u:AtlassianUser)-[:atlassian_user_owns_deals]->(d) RETURN d, u',
    params: [],
  },
  orgsSince: {
    env: 'TWG_QUERY_ORGS_SINCE',
    cypher: 'MATCH (o:ExternalCustomerOrg) WHERE o.lastUpdated > $since RETURN o',
    params: [{ name: 'since', type: 'INTEGER', required: true }],
  },
  dealsSince: {
    env: 'TWG_QUERY_DEALS_SINCE',
    cypher: 'MATCH (d:ExternalDeal) WHERE d.lastUpdated > $since RETURN d',
    params: [{ name: 'since', type: 'INTEGER', required: true }],
  },
  dealsWithOwnersSince: {
    env: 'TWG_QUERY_DEALS_OWNERS_SINCE',
    cypher: 'MATCH (d:ExternalDeal) WHERE d.lastUpdated > $since OPTIONAL MATCH (u:AtlassianUser)-[:atlassian_user_owns_deals]->(d) RETURN d, u',
    params: [{ name: 'since', type: 'INTEGER', required: true }],
  },
  messages: {
    env: 'TWG_QUERY_MESSAGES',
    cypher: 'MATCH (m:ExternalMessage)-[:external_message_mentions_jira_work_item]->(i:JiraWorkItem {ari: $issueAri}) RETURN m',
    params: [{ name: 'issueAri', type: 'ARI', required: true }],
  },
  documents: {
    env: 'TWG_QUERY_DOCUMENTS',
    cypher: 'MATCH (d:ExternalDocument) RETURN d',
    params: [],
  },
};

export const queryKey = (name, env = process.env) => env[QUERIES[name].env] || null;

export const issueAri = (cloudId, issueId) => `ari:cloud:jira:${cloudId}:issue/${issueId}`;
