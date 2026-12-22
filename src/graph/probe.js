import { runPage } from './gql.js';
import { mapDeal, mapOrg, mapMessage, mapAgreement, readMessages, BY_KEY_IN_TEXT } from './read.js';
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

// Readable rows only. Nodes the graph withholds (for example, objects left by an uninstalled
// environment) come back empty and can fill whole pages, so page past them, up to a limit.
export async function readableRows(name, types, col, deps = {}, maxPages = 8) {
  const rows = [];
  let after = null;
  let withheld = 0;
  for (let i = 0; i < maxPages; i++) {
    const p = await runPage(name, types, { ...deps, after });
    if (p.error) return { rows, withheld, error: p.error };
    for (const r of p.rows) (r[col] ? rows.push(r) : withheld++);
    if (rows.length || !p.hasNextPage) break;
    after = p.endCursor;
  }
  return { rows, withheld };
}
const skipped = (p) => (p.withheld ? ` (${p.withheld} withheld rows skipped)` : '');

// B4 probe set, one first page each, so the admin can see which reads work on this site.
export function runProbes({ issueAri, issueKey, userAri, dealAri, accountName } = {}, deps = {}) {
  const extra = (name, fn) => timed(name, async () => {
    const r = await fn();
    return { ok: r.available, rows: r.available ? 1 : 0, detail: r.reason ?? 'readable' };
  });
  return Promise.all([
    timed('A: deals readable', async () => {
      const p = await readableRows('deals', ['ExternalDeal'], 'd', deps);
      return fromPage(p, (x) => x.rows.length > 0, (p.rows[0]?.d ? `first stage: ${mapDeal(p.rows[0].d).stage}` : 'no deals') + skipped(p));
    }),
    timed("A': owner via owns-deals", async () => {
      const p = await readableRows('dealsWithOwners', ['ExternalDeal', 'AtlassianUser'], 'd', deps);
      const viaEdge = p.rows.filter((r) => r.u).length;
      const owned = p.rows.filter((r) => mapDeal(r.d, r.u)?.ownerAccountIds.length).length;
      const u = p.rows.find((r) => r.u)?.u;
      const sample = u ? ` · sample user ${u.__typename} id=${String(u.id ?? u._nodeId).slice(0, 40)} accountId=${u.accountId ?? 'none'}` : '';
      return fromPage(p, () => owned > 0, `${owned} of ${p.rows.length} deals have an owner (${viaEdge} via owns-deals edge, rest via description token)${sample}${skipped(p)}`);
    }),
    timed('Accounts readable', async () => {
      const p = await readableRows('orgs', ['ExternalCustomerOrg'], 'o', deps);
      const withDomain = p.rows.filter((r) => mapOrg(r.o)?.domain).length;
      return fromPage(p, () => withDomain > 0, `${withDomain} of ${p.rows.length} accounts yield a domain${skipped(p)}`);
    }),
    timed('E: partner field readable', async () => {
      const p = await readableRows('deals', ['ExternalDeal'], 'd', deps);
      const n = p.rows.filter((r) => mapDeal(r.d)?.partnerId).length;
      return fromPage(p, () => n > 0, `${n} deals carry a partner${skipped(p)}`);
    }),
    timed('J1: message mentions issue', async () => {
      if (!issueAri) return { ok: false, rows: 0, detail: 'no issue to test against' };
      const p = await runPage('messages', ['ExternalMessage'], { params: { issueAri }, ...deps });
      if (p.error || p.rows.length) return fromPage(p, undefined, p.rows[0]?.m ? mapMessage(p.rows[0].m).text.slice(0, 60) : '');
      // The relationship gave nothing: report what the issue-key text match finds instead.
      const r = issueKey ? await readMessages({ issueAri, issueKey }, deps) : { items: [] };
      return r.items.length
        ? { ok: true, rows: r.items.length, detail: `0 via mention relationship; ${r.items.length} matched by ${BY_KEY_IN_TEXT} (${issueKey})` }
        : { ok: false, rows: 0, detail: `no rows for ${issueAri}${r.error ? `; fallback: ${r.error}` : issueKey ? `; no message text names ${issueKey}` : ''}` };
    }),
    extra('J3: calls on a deal', async () => {
      // The deal's graph id is not stored in SQL, so take one from a live read when none is given.
      const id = dealAri ?? (await readableRows('deals', ['ExternalDeal'], 'd', deps)).rows[0]?.d?.id;
      return dealCalls({ dealAri: id }, deps);
    }),
    extra('N1: AE manager', () => managerOf({ userAri }, deps)),
    extra('N2: support tickets', () => ticketCount({ accountName }, deps)),
    extra('N3: Loom on the issue', () => issueLooms({ issueAri }, deps)),
    extra('J4: calendar evidence', () => calendarEvidence({ userAri, windowStart: '2000-01-01', windowEnd: '2000-01-02' }, deps)),
    timed('J2: agreement document', async () => {
      const p = await readableRows('documents', ['ExternalDocument'], 'd', deps);
      const n = p.rows.filter((r) => mapAgreement(r.d)).length;
      return fromPage(p, () => n > 0, `${n} agreements${skipped(p)}`);
    }),
  ]);
}

// F5: connected, yet nothing readable, usually Salesforce in "Query as needed" mode.
export const salesforceModeBanner = ({ connected, dealsReadable }) => connected && dealsReadable === 0;

export async function connectorStatus(deps = {}, store) {
  const c = await getConnection(store);
  if (!c) return { connected: false, connectionId: null, dealsReadable: 0, salesforceModeBanner: false };
  const p = await readableRows('deals', ['ExternalDeal'], 'd', deps);
  const dealsReadable = p.error ? 0 : p.rows.length;
  return {
    connected: true, connectionId: c.connectionId, dealsReadable,
    readError: p.error ?? null,
    salesforceModeBanner: salesforceModeBanner({ connected: true, dealsReadable }),
  };
}
