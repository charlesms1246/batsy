import * as realRepo from '../db/repo.js';
import * as realJira from './jira.js';
import { normaliseDomain } from '../core/domain.js';
import { decide, inputsFor, isInWindow } from '../core/verdict.js';
import { partnerAnswer, assertPartnerSafe, DECISION_MESSAGES } from '../core/partnerSafe.js';
import { freshness } from '../core/rules.js';
import { netLines, periodOf } from '../core/credit.js';

const defaults = { repo: realRepo, jira: realJira, now: () => new Date() };

// Works out which partner a portal user speaks for. Staff may act for any partner;
// customers speak for the partner organisation they belong to.
export async function partnerFor({ accountId, actingFor }, deps = {}) {
  const { repo, jira } = { ...defaults, ...deps };
  const staff = await jira.isStaff(accountId);
  if (staff) {
    if (!actingFor) return { partner: null, staff };
    const partners = await repo.partnersById();
    return { partner: partners[actingFor] ?? null, staff };
  }
  const orgs = await jira.organizationsOf(accountId);
  return { partner: await repo.partnerByOrgIds(orgs.map((o) => o.id)), staff };
}

// The internal verdict for a domain as seen by one partner, from the index and registrations only.
export async function evaluate({ domain, partnerId }, deps = {}) {
  const { repo, now } = { ...defaults, ...deps };
  const rules = await repo.getRules();
  const meta = await repo.getIndexMeta();
  const fresh = freshness(meta?.refreshedAt, rules, now());
  const account = await repo.accountFor(domain);
  const registrations = (await repo.registrationsForDomain(domain)).filter((r) => r.status !== 'duplicate' && r.status !== 'rejected');
  const inputs = inputsFor({ domainValid: true, partnerId, account, registrations, now: now() });
  const { verdict, rule } = decide(inputs);
  const own = registrations.find((r) => r.partnerId === partnerId && (r.status === 'pending' || isInWindow(r, now())));
  return { verdict, rule, inputs, account, registrations, rules, meta, fresh, ownKey: own?.regKey ?? null };
}

export async function portalCheck({ domain, accountId, actingFor }, deps = {}) {
  const { repo } = { ...defaults, ...deps };
  const rules = await repo.getRules();
  const n = normaliseDomain(domain);
  if (!n.ok) return assertPartnerSafe(partnerAnswer({ verdict: 'INVALID', decisionDays: rules.decisionDays }), { decisionDays: rules.decisionDays });

  const { partner } = await partnerFor({ accountId, actingFor }, deps);
  if (!partner) {
    // Unknown callers learn nothing beyond "needs review".
    return assertPartnerSafe(partnerAnswer({ verdict: 'CONFLICT_DEAL', decisionDays: rules.decisionDays, domain: n.domain }), { decisionDays: rules.decisionDays });
  }
  const ev = await evaluate({ domain: n.domain, partnerId: partner.id }, deps);
  const res = partnerAnswer({
    verdict: ev.verdict,
    stale: ev.fresh.stale,
    decisionDays: rules.decisionDays,
    ownKey: ev.ownKey,
    domain: n.domain,
  });
  return assertPartnerSafe(res, { decisionDays: rules.decisionDays, ownKeys: ev.ownKey ? [ev.ownKey] : [] });
}

export async function portalContext({ accountId }, deps = {}) {
  const { repo, jira } = { ...defaults, ...deps };
  const staff = await jira.isStaff(accountId);
  const rules = await repo.getRules();
  if (!staff) return { canActFor: false, partners: [], decisionDays: rules.decisionDays };
  const partners = await repo.listPartners();
  return { canActFor: true, partners: partners.map((p) => ({ id: p.id, name: p.name })), decisionDays: rules.decisionDays };
}

const PARTNER_STATUS = {
  pending: 'Under review',
  accepted: 'Accepted and protected',
  rejected: 'Not accepted',
  duplicate: 'Closed as duplicate',
  expired: 'Protection window ended',
};

// Only the caller's own organisation's registration and credit lines are returned.
export async function portalDetail({ issueKey, accountId }, deps = {}) {
  const { repo, now } = { ...defaults, ...deps };
  const reg = await repo.getRegistration(issueKey);
  if (!reg) return { status: 'Received', reason: null, protectedUntil: null, daysLeft: null, creditLines: [], mdf: null };
  const { partner, staff } = await partnerFor({ accountId, actingFor: reg.partnerId }, deps);
  if (!partner || (partner.id !== reg.partnerId && !staff)) {
    return { status: 'Received', reason: null, protectedUntil: null, daysLeft: null, creditLines: [], mdf: null };
  }
  const all = (await repo.listCredits({ partnerId: reg.partnerId })).filter((l) => l.regKey === reg.regKey);
  const live = new Set(netLines(all).map((l) => l.id));
  const mdf = await repo.listMdf(reg.partnerId);
  const daysLeft =
    reg.status === 'accepted' && reg.protectedUntil ? Math.max(0, Math.ceil((new Date(reg.protectedUntil) - now()) / 86400000)) : null;
  return {
    status: PARTNER_STATUS[reg.status] ?? 'Received',
    reason: reg.status === 'pending' ? null : DECISION_MESSAGES[reg.status === 'expired' ? 'EXPIRED' : reg.decision] ?? null,
    decision: reg.decisionType ?? null,
    protectedUntil: reg.status === 'accepted' ? reg.protectedUntil : null,
    daysLeft,
    // The partner's own window length, so the portal can draw how much of it is left.
    windowDays: reg.status === 'accepted' && reg.acceptedAt && reg.protectedUntil ? Math.max(1, Math.round((new Date(reg.protectedUntil) - new Date(reg.acceptedAt)) / 86400000)) : null,
    // Rule 5: no amount or CRM date reaches a portal user, so a line is only its period, kind and status.
    creditLines: all.filter((l) => l.reversalOf == null).map((l) => ({ period: l.period, kind: l.creditType, status: live.has(l.id) ? 'Recorded' : 'Reversed' })),
    mdf: {
      claims: mdf.claims.map((c) => ({ claimKey: c.claimKey, activity: c.activity, amount: c.amount, currency: c.currency, status: c.status })),
      budget: mdf.budgets.find((b) => b.period === currentPeriod(now()))?.budget ?? null,
      period: currentPeriod(now()),
    },
  };
}

export const currentPeriod = (d = new Date()) => periodOf(d);
