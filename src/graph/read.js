import { normaliseDomain } from '../core/domain.js';
import { runPage } from './gql.js';
import { PARTNER_TOKEN, ACCOUNT_TOKEN, OWNER_TOKEN } from './objects.js';
import { isBenchDomain, isBenchDeal } from './bench.js';

const CRM_HOST = /salesforce|force\.com|hubspot|pipedrive|zoho|crm\./i;
const MAX_SCAN_PAGES = 8;

// ari:cloud:identity::user/712020:abc -> "712020:abc"
const userAccountId = (node) => node?.accountId ?? (node?.id ? String(node.id).split('user/')[1] ?? null : null);

function domainFrom(candidate) {
  if (!candidate) return null;
  const n = normaliseDomain(candidate);
  return n.ok ? n.domain : null;
}

// Customer org node -> plain account. The API does not expose websiteUrl, so the
// domain comes from the first source that yields one.
export function mapOrg(node) {
  if (!node) return null;
  const url = node.url ? safeHost(node.url) : null;
  const ext = node.externalId?.startsWith('acct:') ? node.externalId.slice(5) : null;
  const domain =
    domainFrom(node.websiteUrl) ||
    (url && !CRM_HOST.test(url) ? domainFrom(url) : null) ||
    domainFrom(ext) ||
    domainFrom(node.displayName);
  return {
    domain,
    accountId: node.externalId ?? null,
    accountName: node.displayName,
    accountType: node.accountType ?? null,
    status: null,
    isCustomer: /customer/i.test(node.accountType ?? ''),
    deals: [],
  };
}

function safeHost(u) {
  try { return new URL(u).hostname; } catch { return null; }
}

export function partnerOf(node) {
  const ext = node.entityExtendedValues?.find((v) => /partner/i.test(v.fieldId ?? ''));
  if (ext?.fieldValue) return ext.fieldValue;
  return node.description?.match(PARTNER_TOKEN)?.[1]?.toLowerCase() ?? null;
}

export function mapDeal(node, ownerNode) {
  // A row can come back without the deal column (for example, a row the graph withheld).
  if (!node) return null;
  const stage = node.stage ?? null;
  const isClosed = node.isClosed ?? /^closed|won|lost/i.test(`${stage} ${node.status}`);
  const isWon = isClosed && (/^won$/i.test(node.status ?? '') || /won/i.test(stage ?? ''));
  const owner = userAccountId(ownerNode) ?? node.description?.match(OWNER_TOKEN)?.[1] ?? null;
  return {
    dealId: node.externalId || node.id,
    graphId: node.id ?? null,
    name: node.displayName ?? null,
    url: node.url ?? null,
    accountName: node.accountName ?? null,
    domain: domainFrom(node.description?.match(ACCOUNT_TOKEN)?.[1]),
    stage,
    isClosed: !!isClosed,
    isWon: !!isWon,
    closedAt: node.dealClosedAt ?? null,
    amount: node.opportunityAmount?.value ?? null,
    currency: node.opportunityAmount?.currencyCode ?? null,
    ownerAccountIds: owner ? [owner] : [],
    partnerId: partnerOf(node),
    lastUpdatedAt: node.lastUpdatedAt ?? null,
  };
}

// A deal's account: the acct:<domain> token, else its account name when the graph exposes it.
const dealDomain = (d, nameToDomain) => d.domain ?? nameToDomain[d.accountName?.toLowerCase()] ?? null;

// Folds the deal rows (one per deal-owner pair) into one entry per deal.
export function mergeDeals(deals) {
  const byId = new Map();
  for (const d of deals) {
    const prev = byId.get(d.dealId);
    if (!prev) byId.set(d.dealId, d);
    else prev.ownerAccountIds = [...new Set([...prev.ownerAccountIds, ...d.ownerAccountIds])];
  }
  return [...byId.values()];
}

export function groupByDomain(deals, nameToDomain) {
  const rows = new Map();
  let unmapped = 0;
  for (const d of mergeDeals(deals)) {
    const domain = dealDomain(d, nameToDomain);
    if (!domain) { unmapped++; continue; }
    if (!rows.has(domain)) rows.set(domain, { domain, accountId: null, accountName: d.accountName, accountType: null, status: null, isCustomer: null, deals: [] });
    const { accountName: _drop, domain: _d, ...deal } = d;
    rows.get(domain).deals.push(deal);
  }
  return { rows: [...rows.values()], unmapped };
}

const ORG_TYPES = ['ExternalCustomerOrg'];
const DEAL_TYPES = ['ExternalDeal', 'AtlassianUser'];

// One page per call. cursor: null at the start, otherwise the previous nextCursor.
// Orgs are scanned first and rows carry accountType/isCustomer; deal pages follow and
// carry accountType null (merge by domain). cursor.names maps account name -> domain.
// Incremental (X7): pass `since` (ISO time of the last refresh) to read only objects
// changed after it, and `knownNames` (name -> domain from the index) so deals of
// unchanged accounts still resolve.
export async function readIndexPage({ cursor, since, knownNames, skipBench } = {}, deps = {}) {
  const t0 = Date.now();
  const sinceMs = since ? Date.parse(since) : null;
  const incremental = Number.isFinite(sinceMs);
  const qn = (base) => (incremental ? `${base}Since` : base);
  const params = incremental ? { since: sinceMs } : undefined;
  const c = cursor ?? { phase: 'orgs', after: null, names: { ...knownNames }, ownerPath: null };
  if (c.phase === 'orgs') {
    const page = await runPage(qn('orgs'), ORG_TYPES, { after: c.after, params, ...deps });
    if (page.error) return { rows: [], nextCursor: null, done: true, error: page.error, ms: Date.now() - t0 };
    const rows = [];
    const names = { ...c.names };
    for (const r of page.rows) {
      const org = mapOrg(r.o);
      if (!org?.domain || (skipBench && isBenchDomain(org.domain))) continue;
      names[org.accountName.toLowerCase()] = org.domain;
      rows.push(org);
    }
    const next = page.hasNextPage ? { ...c, after: page.endCursor, names } : { phase: 'deals', after: null, names, ownerPath: null };
    return { rows, nextCursor: next, done: false, ms: Date.now() - t0 };
  }
  let ownerPath = c.ownerPath;
  let page;
  if (ownerPath !== 'owners-property') {
    page = await runPage(qn('dealsWithOwners'), DEAL_TYPES, { after: c.after, params, ...deps });
    if (!page.error) ownerPath = 'owns-deals';
    // An empty first page on the owner path can mean the OPTIONAL MATCH is unsupported; check plain deals.
    if (!page.error && !c.after && !page.rows.length) {
      const plain = await runPage(qn('deals'), DEAL_TYPES, { params, ...deps });
      if (!plain.error && plain.rows.length) { page = plain; ownerPath = 'owners-property'; }
    }
  }
  if (!page || page.error) {
    if (page?.error) console.log('[graph] owns-deals path failed, using deals only:', page.error);
    page = await runPage(qn('deals'), DEAL_TYPES, { after: c.after, params, ...deps });
    ownerPath = 'owners-property';
  }
  if (page.error) return { rows: [], nextCursor: null, done: true, error: page.error, ms: Date.now() - t0 };
  if (c.ownerPath !== ownerPath) console.log('[graph] owner path used:', ownerPath);
  const deals = page.rows.map((r) => mapDeal(r.d, r.u)).filter((d) => d && !(skipBench && isBenchDeal(d.dealId)));
  const { rows, unmapped } = groupByDomain(deals, c.names);
  if (unmapped || !page.rows.length) console.log(`[graph] deal page: ${page.rows.length} rows, ${unmapped} without a known account`, deals.slice(0, 2).map((d) => ({ id: d.dealId, accountName: d.accountName })));
  const nextCursor = page.hasNextPage ? { ...c, after: page.endCursor, ownerPath } : null;
  return { rows, nextCursor, done: !page.hasNextPage, ownerPath, unmapped, dealsRead: deals.length, ms: Date.now() - t0 };
}

async function scan(name, types, deps, keep) {
  const out = [];
  let after = null;
  let truncated = false;
  for (let i = 0; i < MAX_SCAN_PAGES; i++) {
    const page = await runPage(name, types, { after, ...deps });
    if (page.error) return { items: out, error: page.error, truncated };
    for (const r of page.rows) { const v = keep(r); if (v) out.push(v); }
    if (!page.hasNextPage) return { items: out, truncated };
    after = page.endCursor;
  }
  return { items: out, truncated: true };
}

export function mapMessage(node) {
  if (!node) return null;
  return { id: node.externalId || node.id, text: node.description ?? '', url: node.url ?? null, createdAt: node.createdAt ?? null };
}

// J1: messages that mention a Jira issue (needs the issue's ARI).
export const BY_KEY_IN_TEXT = 'issue key in text';
const keyPattern = (key) => new RegExp(`\\b${String(key).replace(/[^A-Za-z0-9-]/g, '')}\\b`);

async function pages(name, opts, deps, map) {
  const items = [];
  let after = null;
  for (let i = 0; i < MAX_SCAN_PAGES; i++) {
    const page = await runPage(name, ['ExternalMessage'], { ...opts, after, ...deps });
    if (page.error) return { items, error: page.error };
    items.push(...page.rows.map(map).filter(Boolean));
    if (!page.hasNextPage) break;
    after = page.endCursor;
  }
  return { items };
}

// Messages about one issue: the typed mention relationship first. When that yields nothing,
// every message is scanned for the issue key as a whole word, and each hit says so.
export async function readMessages({ issueAri, issueKey }, deps = {}) {
  const typed = issueAri
    ? await pages('messages', { params: { issueAri } }, deps, (r) => mapMessage(r.m))
    : { items: [], error: 'issueAri missing' };
  if (typed.items.length || !issueKey) return typed;
  const re = keyPattern(issueKey);
  const scanned = await pages('messagesAll', {}, deps, (r) => {
    const m = mapMessage(r.m);
    return m && re.test(m.text) ? { ...m, matchedBy: BY_KEY_IN_TEXT } : null;
  });
  if (scanned.error) return { items: [], error: typed.error ?? scanned.error };
  return scanned;
}

export function mapAgreement(node) {
  if (!node) return null;
  const title = node.title || node.displayName || '';
  const partnerId = title.match(PARTNER_TOKEN)?.[1]?.toLowerCase() ?? null;
  return partnerId ? { partnerId, title: title.replace(PARTNER_TOKEN, '').trim(), url: node.url ?? null, signedAt: node.lastUpdatedAt ?? null } : null;
}

// J2: agreements on file, matched to a partner by the label token in the name.
export async function readAgreements({ partnerId } = {}, deps = {}) {
  const res = await scan('documents', ['ExternalDocument'], deps, (r) => {
    const a = mapAgreement(r.d);
    return a && (!partnerId || a.partnerId === partnerId) ? a : null;
  });
  return res;
}

// Live read for the issue panel: account, its deals with owners, threads, agreements.
export async function issueLive({ domain, issueKey, issueAri, accountName, partnerId }, deps = {}) {
  const d = normaliseDomain(domain);
  if (!d.ok) return { error: d.reason };
  let name = accountName;
  let account = null;
  let orgError = null;
  if (!name) {
    const orgs = await scan('orgs', ORG_TYPES, deps, (r) => { const o = mapOrg(r.o); return o?.domain === d.domain ? o : null; });
    account = orgs.items[0] ?? null;
    name = account?.accountName;
    orgError = orgs.error ?? null;
  }
  const names = name ? { [name.toLowerCase()]: d.domain } : {};
  const dealScan = await scan('dealsWithOwners', DEAL_TYPES, deps, (r) => {
    const x = mapDeal(r.d, r.u);
    return x && dealDomain(x, names) === d.domain ? x : null;
  });
  const deals = mergeDeals(dealScan.items);
  const [messages, agreements] = await Promise.all([readMessages({ issueAri, issueKey }, deps), readAgreements({ partnerId }, deps)]);
  return {
    account: account ?? (name ? { domain: d.domain, accountName: name } : null),
    deals,
    owners: [...new Set(deals.flatMap((x) => x.ownerAccountIds))],
    messages: messages.items,
    agreements: agreements.items,
    issueKey,
    truncated: !!dealScan.truncated,
    dealsError: dealScan.error ?? orgError,
    errors: [orgError, dealScan.error, messages.error, agreements.error].filter(Boolean),
    readAt: new Date().toISOString(),
  };
}
