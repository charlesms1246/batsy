import { normaliseDomain } from '../core/domain.js';
import { runPage } from './gql.js';

const MAX_PAGES = 8;
const unavailable = (reason) => ({ available: false, reason });

// Pages through a query and keeps what `pick` returns. Any query failure means the read is
// simply not there on this site (scope, registration or type missing).
async function collect(name, types, params, pick, deps) {
  const items = [];
  let after = null;
  for (let i = 0; i < MAX_PAGES; i++) {
    const page = await runPage(name, types, { params, after, ...deps });
    if (page.error) return unavailable(page.error);
    for (const r of page.rows) {
      // Rows the graph withheld arrive without their column; skip them rather than fail the read.
      if (!Object.keys(r).length) continue;
      let v = null;
      try { v = pick(r); } catch { v = null; }
      if (v) items.push(v);
    }
    if (!page.hasNextPage) return { available: true, items, truncated: false };
    after = page.endCursor;
  }
  return { available: true, items, truncated: true };
}

// J3: calls linked to a deal. Needs the deal's graph id (ARI).
export async function dealCalls({ dealAri }, deps = {}) {
  if (!dealAri) return unavailable('no deal id');
  const r = await collect('dealVideos', ['ExternalVideo'], { dealAri }, (x) => ({ title: x.v.displayName, url: x.v.url, seconds: x.v.durationInSeconds ?? null }), deps);
  return r.available ? { available: true, calls: r.items } : r;
}

// N1: the account executive's manager from the directory. Read only, nothing stored.
export async function managerOf({ userAri }, deps = {}) {
  if (!userAri) return unavailable('no user');
  const r = await collect('managers', ['ExternalWorker'], { userAri }, (x) => ({ name: x.m.displayName ?? x.m.workerUser?.name ?? null, accountId: x.m.workerUser?.accountId ?? null }), deps);
  return r.available ? { available: true, manager: r.items[0] ?? null } : r;
}

// N2: how many support tickets (Zendesk, ServiceNow) mention the account by name.
export async function ticketCount({ accountName }, deps = {}) {
  if (!accountName) return unavailable('no account name');
  const needle = accountName.toLowerCase();
  const r = await collect('workItems', ['ExternalWorkItem'], undefined, (x) => (`${x.w.displayName ?? ''} ${x.w.description ?? ''}`.toLowerCase().includes(needle) ? { id: x.w.id } : null), deps);
  return r.available ? { available: true, count: r.items.length, truncated: r.truncated } : r;
}

// N3: Loom videos linked to the registration's issue.
export async function issueLooms({ issueAri }, deps = {}) {
  if (!issueAri) return unavailable('no issue');
  const r = await collect('issueLooms', ['LoomVideo'], { issueAri }, (x) => ({ title: x.v.name, url: x.v.url }), deps);
  return r.available ? { available: true, videos: r.items } : r;
}

const domainOf = (email) => { const d = normaliseDomain(String(email ?? '')); return d.ok ? d.domain : null; };

// J4: did the AE meet both the partner and the customer inside the window? Only a boolean
// leaves this function; no attendee or event detail is returned or stored.
export async function calendarEvidence({ userAri, partnerDomain, customerDomain, windowStart, windowEnd }, deps = {}) {
  if (!userAri) return unavailable('no user');
  const from = Date.parse(windowStart);
  const to = Date.parse(windowEnd);
  const r = await collect('userEvents', ['ExternalCalendarEvent'], { userAri }, (x) => {
    const t = Date.parse(x.e.startedAt);
    if (!(t >= from && t <= to)) return null;
    const domains = new Set((x.e.attendees ?? []).map((a) => domainOf(a?.user?.email)));
    return domains.has(partnerDomain) && domains.has(customerDomain) ? true : null;
  }, deps);
  return r.available ? { available: true, influenced: r.items.length > 0 } : r;
}
