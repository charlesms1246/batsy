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
  dealVideos: {
    env: 'TWG_QUERY_DEAL_VIDEOS',
    cypher: 'MATCH (v:ExternalVideo)-[:external_video_links_external_deal]->(d:ExternalDeal {ari: $dealAri}) RETURN v',
    params: [{ name: 'dealAri', type: 'ARI', required: true }],
  },
  managers: {
    env: 'TWG_QUERY_MANAGERS',
    cypher: 'MATCH (u:AtlassianUser {ari: $userAri})-[:atlassian_user_is_external_worker]->(w:ExternalWorker)-[:external_worker_fills_external_position]->(p:ExternalPosition)<-[:external_position_manages_external_position]-(mp:ExternalPosition)<-[:external_worker_fills_external_position]-(m:ExternalWorker) RETURN m',
    params: [{ name: 'userAri', type: 'ARI', required: true }],
  },
  workItems: {
    env: 'TWG_QUERY_WORK_ITEMS',
    cypher: 'MATCH (w:ExternalWorkItem) RETURN w',
    params: [],
  },
  issueLooms: {
    env: 'TWG_QUERY_ISSUE_LOOMS',
    cypher: 'MATCH (i:JiraWorkItem {ari: $issueAri})-[:content_entity_links_entity]->(v:LoomVideo) RETURN v',
    params: [{ name: 'issueAri', type: 'ARI', required: true }],
  },
  userEvents: {
    env: 'TWG_QUERY_USER_EVENTS',
    cypher: 'MATCH (u:AtlassianUser {ari: $userAri})-[:atlassian_user_attended_calendar_events]->(e:ExternalCalendarEvent) RETURN e',
    params: [{ name: 'userAri', type: 'ARI', required: true }],
  },
  // Diagnostics: what messages and deals are linked to, by node type.
  messagesAll: {
    env: 'TWG_QUERY_MESSAGES_ALL',
    cypher: 'MATCH (m:ExternalMessage) RETURN m',
    params: [],
  },
  messageLinks: {
    env: 'TWG_QUERY_MESSAGE_LINKS',
    cypher: 'MATCH (m:ExternalMessage)--(x) RETURN m, x',
    params: [],
  },
  dealLinks: {
    env: 'TWG_QUERY_DEAL_LINKS',
    cypher: 'MATCH (d:ExternalDeal)--(x) RETURN d, x',
    params: [],
  },
  documents: {
    env: 'TWG_QUERY_DOCUMENTS',
    cypher: 'MATCH (d:ExternalDocument) RETURN d',
    params: [],
  },
};

export const queryKey = (name, env = process.env) => env[QUERIES[name].env] || null;

export const issueAri = (cloudId, issueId) => `ari:cloud:jira:${cloudId}:issue/${issueId}`;

export const userAri = (accountId) => `ari:cloud:identity::user/${accountId}`;
