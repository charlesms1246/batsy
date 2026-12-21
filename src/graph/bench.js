import { graph } from '@forge/teamwork-graph';
import { accountObject, dealObject } from './objects.js';
import { writeObjects } from './ingest.js';
import { getConnection } from './state.js';

const BASE = Date.parse('2026-01-01T00:00:00Z');
const pad = (n) => String(n).padStart(4, '0');
const STAGES = ['Prospecting', 'Qualification', 'Proposal', 'Negotiation', 'Closed Won', 'Closed Lost'];

export const isBenchDomain = (d) => typeof d === 'string' && d.startsWith('bench-');
export const isBenchDeal = (id) => typeof id === 'string' && id.startsWith('bench-');

// Deterministic synthetic set for measuring refresh time: `count` deals over about 40% as many accounts.
export function benchData(count = 1000, ownerAccountId = null) {
  const accountCount = Math.max(1, Math.round(count * 0.4));
  const accounts = Array.from({ length: accountCount }, (_, i) => ({
    domain: `bench-${pad(i + 1)}.com`, name: `Bench Account ${pad(i + 1)}`, createdAt: new Date(BASE + i * 60000).toISOString(),
    accountType: 'Prospect', industry: 'Synthetic',
  }));
  const deals = Array.from({ length: count }, (_, i) => {
    const a = accounts[i % accountCount];
    const stage = STAGES[i % STAGES.length];
    const isClosed = stage.startsWith('Closed');
    const at = new Date(BASE + i * 60000).toISOString();
    return {
      dealId: `bench-deal-${pad(i + 1)}`, name: `Bench deal ${pad(i + 1)}`, domain: a.domain, accountName: a.name, stage, isClosed,
      isWon: stage === 'Closed Won', closedAt: isClosed ? at : null, amount: 1000 + i, currency: 'USD',
      ownerAccountIds: ownerAccountId ? [ownerAccountId] : [], partnerId: null, createdAt: at, lastUpdatedAt: at,
    };
  });
  return { accounts, deals };
}

export async function loadBenchmark({ count = 1000, ownerAccountId, connectionId }, { write = writeObjects, store } = {}) {
  const id = connectionId ?? (await getConnection(store))?.connectionId;
  if (!id) return { error: 'not connected' };
  const { accounts, deals } = benchData(count, ownerAccountId);
  const res = await write(id, [...accounts.map((a) => accountObject(a, 1)), ...deals.map((d) => dealObject(d, 1))]);
  return { accounts: accounts.length, deals: deals.length, accepted: res.accepted, rejected: res.rejected.length };
}

export async function clearBenchmark({ count = 1000, connectionId } = {}, { client = graph, store } = {}) {
  const id = connectionId ?? (await getConnection(store))?.connectionId;
  if (!id) return { error: 'not connected' };
  const { accounts, deals } = benchData(count);
  const jobs = [
    ['atlassian:customer-org', accounts.map((a) => `acct:${a.domain}`)],
    ['atlassian:deal', deals.map((d) => d.dealId)],
  ];
  const failures = [];
  for (const [objectType, ids] of jobs) {
    for (let i = 0; i < ids.length; i += 100) {
      const r = await client.deleteObjectsByExternalId({ connectionId: id, objectType, externalIds: ids.slice(i, i + 100) });
      if (!r.success) failures.push(r.error ?? 'delete failed');
    }
  }
  return { deleted: accounts.length + deals.length, failures };
}

// Calls readPage(cursor) until it reports done; records wall time per call.
export async function timePages(readPage, { maxPages = 200 } = {}) {
  const pages = [];
  let cursor = null;
  for (let i = 0; i < maxPages; i++) {
    const t0 = Date.now();
    const r = await readPage(cursor);
    pages.push({ ms: Date.now() - t0, rows: r.rows?.length ?? 0, error: r.error ?? null });
    if (r.done || r.error || !r.nextCursor) break;
    cursor = r.nextCursor;
  }
  const times = pages.map((p) => p.ms);
  return { pages, totalMs: times.reduce((a, b) => a + b, 0), maxMs: Math.max(0, ...times), rows: pages.reduce((a, p) => a + p.rows, 0) };
}
