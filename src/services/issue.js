import * as realRepo from '../db/repo.js';
import * as realJira from './jira.js';
import { issueLive } from '../graph/read.js';
import { dealCalls, issueLooms, ticketCount, managerOf, calendarEvidence } from '../graph/extras.js';
import { possibleMatches } from '../graph/match.js';
import { UNAVAILABLE } from '../graph/gql.js';
import { freshness } from '../core/rules.js';
import { intake, snapshotDiff, liveVerdict } from './registrations.js';
import { domainHash } from './admin.js';

const defaults = { repo: realRepo, jira: realJira, now: () => new Date(), live: issueLive };

const names = new Map();
async function displayName(jira, accountId) {
  if (!accountId) return null;
  if (!names.has(accountId)) names.set(accountId, (await jira.getUser(accountId).catch(() => null))?.displayName ?? null);
  return names.get(accountId);
}

const settle = async (p) => {
  try {
    return await p;
  } catch (e) {
    return { available: false, reason: `${UNAVAILABLE}: ${e.message}` };
  }
};

// The agent's full picture of one registration: a live graph read as the agent,
// the snapshot the partner saw, rivals, evidence and the audit trail.
export async function issueCheck({ issueKey, accountId, cloudId }, deps = {}) {
  const { repo, jira, now, live } = { ...defaults, ...deps };
  if (!(await jira.isStaff(accountId))) throw new Error('Only licensed users can see the registration check');
  const reg = (await repo.getRegistration(issueKey)) ?? (await intake(issueKey, deps));
  if (!reg) return { isRegistration: false };

  const t = now();
  const rules = await repo.getRules();
  const meta = await repo.getIndexMeta();
  const indexed = await repo.accountFor(reg.domain);
  const issueAri = reg.issueId && cloudId ? `ari:cloud:jira:${cloudId}:issue/${reg.issueId}` : undefined;
  const liveRead = await settle(live({ domain: reg.domain, issueKey, issueAri, accountName: indexed?.name ?? undefined, partnerId: reg.partnerId }));
  // A failed messages or agreements read must not hide the live deals; only a failed deals read does.
  const liveOk = Boolean(liveRead) && !liveRead.error && liveRead.available !== false && !liveRead.dealsError;

  // Live deals carry no amounts; amounts and customer status come from the index.
  const indexedDeals = Object.fromEntries((indexed?.deals ?? []).map((d) => [d.dealId, d]));
  const deals = liveOk && liveRead.deals?.length ? liveRead.deals.map((d) => ({ ...indexedDeals[d.dealId], ...d, amount: d.amount ?? indexedDeals[d.dealId]?.amount ?? null, ownerAccountIds: d.ownerAccountIds?.length ? d.ownerAccountIds : indexedDeals[d.dealId]?.ownerAccountIds ?? [] })) : indexed?.deals ?? [];
  const account = { domain: reg.domain, name: liveRead?.account?.accountName ?? indexed?.name ?? null, isCustomer: Boolean(indexed?.isCustomer), accountType: liveRead?.account?.accountType ?? indexed?.accountType ?? null };
  const registrations = await repo.registrationsForDomain(reg.domain);
  const partners = await repo.partnersById();
  const verdictNow = liveVerdict({ reg, liveAccount: { ...account, deals }, registrations, now: t });
  const open = deals.filter((d) => !d.isClosed);
  const diff = snapshotDiff(reg.snapshot, verdictNow, open.map((d) => d.dealId));

  const person = async (id) => (id ? { accountId: id, name: (await displayName(jira, id)) ?? 'Unknown user', isYou: id === accountId } : null);
  const ownerId = reg.ownerAccountId ?? open.find((d) => d.ownerAccountIds?.length)?.ownerAccountIds[0] ?? null;

  const hash = domainHash(reg.domain);
  const overlaps = hash ? await repo.overlapsFor(hash) : [];
  const accounts = await repo.listAccounts();
  const agreements = liveOk ? (liveRead.agreements ?? []) : [];
  const agreement = agreements.find((a) => a.partnerId === reg.partnerId) ?? agreements[0] ?? null;
  const userAri = ownerId ? `ari:cloud:identity::user/${ownerId}` : undefined;
  const partnerDomain = partners[reg.partnerId]?.domain;

  const [calls, looms, tickets, manager, calendar] = await Promise.all([
    settle(open[0]?.graphId ? dealCalls({ dealAri: open[0].graphId }) : { available: false, reason: 'no linked deal' }),
    settle(issueAri ? issueLooms({ issueAri }) : { available: false, reason: 'no issue id' }),
    settle(account.name ? ticketCount({ accountName: account.name }) : { available: false, reason: 'no account name' }),
    settle(userAri ? managerOf({ userAri }) : { available: false, reason: 'no owner' }),
    settle(
      userAri && reg.acceptedAt && partnerDomain
        ? calendarEvidence({ userAri, partnerDomain, customerDomain: reg.domain, windowStart: reg.acceptedAt, windowEnd: reg.protectedUntil ?? t.toISOString() })
        : { available: false, reason: 'needs an accepted registration and an owner' },
    ),
  ]);

  const errors = [...new Set([liveRead?.error ?? liveRead?.reason, ...(liveRead?.errors ?? [])].filter(Boolean))];
  return {
    isRegistration: true,
    key: reg.regKey,
    partner: { id: reg.partnerId, name: partners[reg.partnerId]?.name ?? reg.partnerId },
    domain: reg.domain,
    customerName: reg.customerName,
    amountBand: reg.amountBand,
    closeQuarter: reg.closeQuarter,
    note: reg.note,
    account,
    openDeals: await Promise.all(
      open.map(async (d) => ({ id: d.dealId, name: d.name ?? d.accountName, stage: d.stage, amount: d.amount, currency: d.currency, url: d.url, partnerId: d.partnerId, owner: await person(d.ownerAccountIds?.[0]) })),
    ),
    closedDeals: await Promise.all(
      deals.filter((d) => d.isClosed).map(async (d) => ({ id: d.dealId, name: d.name, stage: d.stage, isWon: d.isWon, closedAt: d.closedAt, amount: d.amount, url: d.url, owner: await person(d.ownerAccountIds?.[0]) })),
    ),
    owner: await person(ownerId),
    otherRegistrations: registrations
      .filter((r) => r.regKey !== reg.regKey)
      .map((r) => ({ key: r.regKey, partner: partners[r.partnerId]?.name ?? r.partnerId, status: r.status, at: r.createdAt, protectedUntil: r.protectedUntil })),
    teams: liveOk ? (liveRead.messages ?? []).map((m) => ({ author: m.author ?? 'Teams', at: m.createdAt, text: m.text, url: m.url, matchedBy: m.matchedBy ?? null })) : [],
    agreement: agreement ? { signedAt: agreement.signedAt ?? agreement.lastUpdatedAt ?? null, label: agreement.title ?? agreement.label ?? `partner:${reg.partnerId}`, url: agreement.url ?? null } : null,
    verdict: reg.verdict,
    liveVerdict: verdictNow,
    diff,
    snapshot: reg.snapshot,
    status: reg.status,
    decision: reg.decision,
    decisionReason: reg.decisionReason,
    protectedUntil: reg.status === 'accepted' ? reg.protectedUntil : null,
    acceptedAt: reg.acceptedAt ?? null,
    decisionType: reg.decisionType ?? null,
    extended: reg.extended,
    dealId: reg.dealId,
    possibleMatches: possibleMatches({ customerName: reg.customerName, domain: reg.domain }, accounts),
    overlaps: overlaps.map((o) => ({ partnerName: partners[o.partnerId]?.name ?? o.partnerId, status: o.status })),
    audit: await repo.auditFor(reg.regKey),
    evidence: { calls, looms, tickets, manager, calendar },
    read: {
      live: liveOk,
      source: liveOk ? 'Teamwork Graph (read as you)' : 'CRM index snapshot',
      errors,
      note: liveOk ? null : errors[0] ?? `${UNAVAILABLE}: no live result`,
      readAt: liveRead?.readAt ?? t.toISOString(),
      indexAgeMinutes: freshness(meta?.refreshedAt, rules, t).ageMinutes,
    },
  };
}
