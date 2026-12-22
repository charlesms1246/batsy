import { runPage } from './gql.js';
import { mapDeal, mapOrg, mapMessage, mapAgreement } from './read.js';
import { getConnection } from './state.js';
import { dealCalls, managerOf, ticketCount, issueLooms, calendarEvidence } from './extras.js';

async function timed(name, fn) {
  const t0 = Date.now();
  try {
    const r = await fn();
    return { name, ok: r.ok, rows: r.rows, ms: Date.now() - t0, detail: r.detail };
  } catch (e) {
    return { name, ok: false, rows: 0, ms: Date.now() - t0, detail: String(e?.message ?? e) };
  }
}

const fromPage = (page, okWhen = (p) => p.rows.length > 0, detail = '') =>
  page.error
    ? { ok: false, rows: 0, detail: page.error }
    : { ok: okWhen(page), rows: page.rows.length, detail };

// Linked node types with a sample id each, e.g. "JiraIssue ×5 (ari:cloud:jira:…)".
function linkSummary(rows) {
  const by = new Map();
  for (const r of rows) {
    const t = r.x?.__typename ?? 'unknown';
    if (!by.has(t)) by.set(t, { n: 0, id: r.x?.id ?? r.x?._nodeId ?? null });
    by.get(t).n += 1;
  }
  return [...by].map(([t, v]) => `${t} ×${v.n} (${String(v.id).slice(0, 60)})`).join('; ') || 'no links';
}

// Diagnostic probes run only when their query is registered.
const diag = (name, query, types, summary, deps) =>
  timed(name, async () => {
    const p = await runPage(query, types, deps);
    return p.error ? { ok: false, rows: 0, detail: p.error } : { ok: p.rows.length > 0, rows: p.rows.length, detail: summary(p.rows) };
  });

// B4 probe set, one first page each, so the admin can see which reads work on this site.
export function runProbes({ issueAri, userAri, dealAri, accountName } = {}, deps = {}) {
  const extra = (name, fn) => timed(name, async () => {
    const r = await fn();
    return { ok: r.available, rows: r.available ? 1 : 0, detail: r.reason ?? 'readable' };
  });
  return Promise.all([
    timed('A: deals readable', async () => {
      const p = await runPage('deals', ['ExternalDeal'], deps);
      return fromPage(p, (x) => x.rows.length > 0, p.rows[0] ? `first stage: ${mapDeal(p.rows[0].d).stage}` : 'no deals');
    }),
    timed("A': owner via owns-deals", async () => {
      const p = await runPage('dealsWithOwners', ['ExternalDeal', 'AtlassianUser'], deps);
      const viaEdge = p.rows.filter((r) => r.u).length;
      const owned = p.rows.filter((r) => mapDeal(r.d, r.u).ownerAccountIds.length).length;
      const u = p.rows.find((r) => r.u)?.u;
      const sample = u ? ` · sample user ${u.__typename} id=${String(u.id ?? u._nodeId).slice(0, 40)} accountId=${u.accountId ?? 'none'}` : '';
      return fromPage(p, () => owned > 0, `${owned} of ${p.rows.length} deals have an owner (${viaEdge} via owns-deals edge, rest via description token)${sample}`);
    }),
    timed('Accounts readable', async () => {
      const p = await runPage('orgs', ['ExternalCustomerOrg'], deps);
      const withDomain = p.rows.filter((r) => mapOrg(r.o).domain).length;
      return fromPage(p, () => withDomain > 0, `${withDomain} of ${p.rows.length} accounts yield a domain`);
    }),
    timed('E: partner field readable', async () => {
      const p = await runPage('deals', ['ExternalDeal'], deps);
      const n = p.rows.filter((r) => mapDeal(r.d).partnerId).length;
      return fromPage(p, () => n > 0, `${n} deals carry a partner`);
    }),
    timed('J1: message mentions issue', async () => {
      if (!issueAri) return { ok: false, rows: 0, detail: 'no issue to test against' };
      const p = await runPage('messages', ['ExternalMessage'], { params: { issueAri }, ...deps });
      return fromPage(p, undefined, p.rows[0] ? mapMessage(p.rows[0].m).text.slice(0, 60) : `no rows for ${issueAri}`);
    }),
    extra('J3: calls on a deal', async () => {
      // The deal's graph id is not stored in SQL, so take one from a live read when none is given.
      const id = dealAri ?? (await runPage('deals', ['ExternalDeal'], deps)).rows[0]?.d?.id;
      return dealCalls({ dealAri: id }, deps);
    }),
    extra('N1: AE manager', () => managerOf({ userAri }, deps)),
    extra('N2: support tickets', () => ticketCount({ accountName }, deps)),
    extra('N3: Loom on the issue', () => issueLooms({ issueAri }, deps)),
    extra('J4: calendar evidence', () => calendarEvidence({ userAri, windowStart: '2000-01-01', windowEnd: '2000-01-02' }, deps)),
    diag('D1: all messages', 'messagesAll', ['ExternalMessage'], (rows) => `${rows.length} messages; first: ${rows[0]?.m?.description?.slice(0, 50) ?? '-'}`, deps),
    diag('D2: message links', 'messageLinks', ['ExternalMessage'], linkSummary, deps),
    diag('D3: deal links', 'dealLinks', ['ExternalDeal', 'AtlassianUser'], linkSummary, deps),
    timed('J2: agreement document', async () => {
      const p = await runPage('documents', ['ExternalDocument'], deps);
      const n = p.rows.filter((r) => mapAgreement(r.d)).length;
      return fromPage(p, () => n > 0, `${n} agreements`);
    }),
  ]);
}

// F5: connected, yet nothing readable, usually Salesforce in "Query as needed" mode.
export const salesforceModeBanner = ({ connected, dealsReadable }) => connected && dealsReadable === 0;

export async function connectorStatus(deps = {}, store) {
  const c = await getConnection(store);
  if (!c) return { connected: false, connectionId: null, dealsReadable: 0, salesforceModeBanner: false };
  const p = await runPage('deals', ['ExternalDeal'], deps);
  const dealsReadable = p.error ? 0 : p.rows.length;
  return {
    connected: true, connectionId: c.connectionId, dealsReadable,
    readError: p.error ?? null,
    salesforceModeBanner: salesforceModeBanner({ connected: true, dealsReadable }),
  };
}
