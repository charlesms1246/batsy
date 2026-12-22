import * as defaultRepo from '../db/repo.js';
import { netLines, periodOf, summarise } from '../core/credit.js';

// Read-only Rovo actions. Every figure comes from the same SQL rows the ledger page uses;
// the agent only words them. Each row carries its request key and a link to it.

const DAY = 864e5;
const PERIOD = /^\d{4}-Q[1-4]$/;

export function baseUrlFrom(payload) {
  const ctx = payload?.context;
  const raw = ctx?.jira?.url || ctx?.confluence?.url;
  try {
    return raw ? new URL(raw).origin : '';
  } catch {
    return '';
  }
}

export const linkTo = (base, key) => `${base}/browse/${key}`;
const ref = (base, key) => ({ requestKey: key, link: linkTo(base, key) });

export async function querySourced({ partnerName, period } = {}, { repo = defaultRepo, now = new Date(), baseUrl = '' } = {}) {
  const wanted = period ? String(period).trim().toUpperCase() : periodOf(now);
  if (!PERIOD.test(wanted)) return { error: `Period must look like 2027-Q1, got "${period}".` };
  const partners = await repo.listPartners();
  const byId = Object.fromEntries(partners.map((p) => [p.id, p]));
  let ids = null;
  if (partnerName?.trim()) {
    const n = partnerName.trim().toLowerCase();
    const hit = partners.filter((p) => p.name.toLowerCase().includes(n));
    if (!hit.length) return { error: `No partner matches "${partnerName}".`, partners: partners.map((p) => p.name) };
    ids = new Set(hit.map((p) => p.id));
  }
  const lines = netLines(await repo.listCredits({ period: wanted })).filter((l) => !ids || ids.has(l.partnerId));
  const summary = summarise(lines, byId);
  return {
    period: wanted,
    total: summary.total,
    totalsByCurrency: summary.byCurrency,
    partners: summary.byPartner.map((p) => ({
      partner: p.name,
      currency: p.currency,
      sourced: p.sourced,
      influenced: p.influenced,
      total: p.total,
      credits: lines.filter((l) => l.partnerId === p.partnerId && (l.currency || 'USD') === p.currency).map((l) => ({ ...ref(baseUrl, l.regKey), creditType: l.creditType, credit: l.credit, currency: l.currency, closeDate: l.closeDate })),
    })),
    note: lines.length ? undefined : `No credit lines in ${wanted}.`,
  };
}

export async function queryExpiring(_input = {}, { repo = defaultRepo, now = new Date(), baseUrl = '' } = {}) {
  const partnersById = Object.fromEntries((await repo.listPartners()).map((p) => [p.id, p.name]));
  const end = now.getTime() + 7 * DAY;
  const rows = (await repo.listRegistrations({ status: 'accepted' }))
    .filter((r) => r.protectedUntil && new Date(r.protectedUntil).getTime() >= now.getTime() && new Date(r.protectedUntil).getTime() <= end)
    .sort((a, b) => new Date(a.protectedUntil) - new Date(b.protectedUntil))
    .map((r) => ({
      ...ref(baseUrl, r.regKey),
      partner: partnersById[r.partnerId] ?? r.partnerId,
      customerDomain: r.domain,
      protectedUntil: r.protectedUntil.slice(0, 10),
      daysLeft: Math.ceil((new Date(r.protectedUntil) - now) / DAY),
      extended: r.extended,
    }));
  return { count: rows.length, registrations: rows, note: rows.length ? undefined : 'No accepted registration expires in the next 7 days.' };
}

export async function queryWhyRejected({ issueKey } = {}, { repo = defaultRepo, baseUrl = '' } = {}) {
  const key = String(issueKey ?? '').trim().toUpperCase();
  if (!/^[A-Z][A-Z0-9]+-\d+$/.test(key)) return { error: `"${issueKey}" is not a request key like REG-31.` };
  const r = await repo.getRegistration(key);
  if (!r) return { error: `No registration found for ${key}.` };
  return {
    ...ref(baseUrl, key),
    status: r.status,
    decision: r.decision ?? null,
    reason: r.decisionReason ?? null,
    decidedBy: r.decidedBy ?? null,
    decidedAt: r.decidedAt ?? null,
    verdict: r.verdict ?? null,
    duplicateOf: r.duplicateOf ? ref(baseUrl, r.duplicateOf) : null,
    note: r.decision ? undefined : `${key} has no decision yet (status ${r.status}).`,
  };
}

export async function queryWaitingOnAe(_input = {}, { repo = defaultRepo, now = new Date(), baseUrl = '' } = {}) {
  const partnersById = Object.fromEntries((await repo.listPartners()).map((p) => [p.id, p.name]));
  const rows = (await repo.listRegistrations({ status: 'pending' }))
    .filter((r) => r.verdict === 'CONFLICT_DEAL' && r.ownerAccountId)
    .sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt))
    .map((r) => ({
      ...ref(baseUrl, r.regKey),
      partner: partnersById[r.partnerId] ?? r.partnerId,
      customerDomain: r.domain,
      ownerAccountId: r.ownerAccountId,
      ownerMention: `[~accountid:${r.ownerAccountId}]`,
      waitingDays: Math.floor((now - new Date(r.createdAt)) / DAY),
    }));
  return { count: rows.length, registrations: rows, note: rows.length ? undefined : 'No pending registration is waiting on an account executive.' };
}

// Forge handlers: (payload, context). Inputs come from the model; the site URL from the Atlassian context.
const wrap = (fn) => async (payload = {}) => fn(payload, { baseUrl: baseUrlFrom(payload) });
export const sourcedThisPeriod = wrap((p, d) => querySourced(p, d));
export const expiringThisWeek = wrap((p, d) => queryExpiring(p, d));
export const whyRejected = wrap((p, d) => queryWhyRejected(p, d));
export const waitingOnAe = wrap((p, d) => queryWaitingOnAe(p, d));
