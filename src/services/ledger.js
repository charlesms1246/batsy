import * as realRepo from '../db/repo.js';
import * as realJira from './jira.js';
import { creditLineFor, resolveAmount, reversalFor, netLines, replay, summarise, periodOf } from '../core/credit.js';
import { payoutCsv, attributionCsv } from '../core/csv.js';
import { freshness } from '../core/rules.js';
import { currentPeriod } from './portal.js';

const defaults = { repo: realRepo, jira: realJira, now: () => new Date() };
const DAY = 86400000;

// A deal counts for a registration when it closed after the partner registered and inside the window.
function qualifies(reg, deal) {
  if (!deal?.isClosed || !deal.isWon || !deal.closedAt) return false;
  const closed = new Date(deal.closedAt).getTime();
  if (reg.createdAt && closed < new Date(reg.createdAt).getTime() - DAY) return false;
  if (reg.protectedUntil && closed > new Date(reg.protectedUntil).getTime()) return false;
  return true;
}

// Links an accepted registration to the deal on its domain that the CRM says closed for it.
function linkDeal(reg, account) {
  const deals = (account?.deals ?? []).filter((d) => !d.partnerId || d.partnerId === reg.partnerId);
  return deals.find((d) => d.dealId === reg.dealId) ?? deals.find((d) => qualifies(reg, d)) ?? deals.find((d) => !d.isClosed) ?? null;
}

// Writes credit lines for newly won deals and reverses lines whose deal reopened or was lost.
export async function recomputeCredits({ accountId } = {}, deps = {}) {
  const { repo, jira, now } = { ...defaults, ...deps };
  const rules = await repo.getRules();
  const regs = await repo.listRegistrations({ status: ['accepted', 'expired'] });
  const existing = await repo.listCredits();
  const live = netLines(existing);
  const result = { created: 0, reversed: 0, checked: regs.length };
  // One read of the deals for every registration, instead of a query per registration.
  const dealsByDomain = new Map();
  for (const d of await repo.listDeals()) {
    if (!dealsByDomain.has(d.domain)) dealsByDomain.set(d.domain, []);
    dealsByDomain.get(d.domain).push(d);
  }
  const feedAll = await repo.feedAmounts([...new Set(regs.flatMap((r) => (dealsByDomain.get(r.domain) ?? []).map((d) => d.dealId)))]);

  for (const reg of regs) {
    const account = { deals: dealsByDomain.get(reg.domain) ?? [] };
    const deal = linkDeal(reg, account);
    if (deal && deal.dealId !== reg.dealId) await repo.updateRegistration(reg.regKey, { dealId: deal.dealId });
    const credited = live.find((l) => l.regKey === reg.regKey);

    if (credited) {
      const current = account?.deals?.find((d) => d.dealId === credited.dealId);
      if (current && !(current.isClosed && current.isWon)) {
        const reason = current.isClosed ? 'Deal marked lost in the CRM' : 'Deal reopened in the CRM';
        // The clawback lands in the period it happens, not in the period already paid.
        if (await repo.insertCredit({ ...reversalFor(credited, reason), period: periodOf(now()) }, current, accountId)) {
          result.reversed += 1;
          await repo.audit({ regKey: reg.regKey, event: 'credit_reversed', actor: accountId ?? 'batsy', detail: { dealId: credited.dealId, reason } });
        }
      }
      continue;
    }
    if (!deal || !qualifies(reg, deal)) continue;
    const feed = feedAll[deal.dealId];
    const amt = resolveAmount(deal, feed, reg.amountBand);
    if (amt.amount == null) continue;
    const priced = { ...deal, amount: amt.amount, currency: amt.currency, amountSource: amt.amountSource };
    const line = creditLineFor({ ...reg, dealId: deal.dealId }, priced, rules);
    // Earlier lines for this registration and deal that were reversed: the new line comes after them.
    line.generation = existing.filter((l) => l.regKey === reg.regKey && l.dealId === deal.dealId && l.reversalOf != null).length;
    if (await repo.insertCredit(line, priced, accountId)) {
      result.created += 1;
      await repo.audit({ regKey: reg.regKey, event: 'credited', decision: reg.decision, actor: accountId ?? 'batsy', detail: { dealId: deal.dealId, credit: line.credit, amountSource: amt.amountSource } });
      await jira.addComment(reg.regKey, `The deal closed won. ${line.creditType === "influenced" ? "An" : "A"} ${line.creditType} credit line was recorded for ${line.period}.`, { isPublic: true }).catch(() => null);
    }
  }
  return result;
}

export async function ledgerGet({ period } = {}, deps = {}) {
  const { repo, now } = { ...defaults, ...deps };
  const t = now();
  const rules = await repo.getRules();
  const partners = await repo.partnersById();
  const regs = await repo.listRegistrations();
  const lines = netLines(await repo.listCredits());
  const meta = await repo.getIndexMeta();

  const pending = regs.filter((r) => r.status === 'pending');
  const queue = {
    pending: pending.length,
    waitingOnAe: pending.filter((r) => r.verdict === 'CONFLICT_DEAL').length,
    partnerConflicts: pending.filter((r) => r.verdict === 'CONFLICT_PARTNER').length,
    protected: regs.filter((r) => r.status === 'accepted').length,
    expiringIn14Days: regs.filter((r) => r.status === 'accepted' && r.protectedUntil && new Date(r.protectedUntil) - t <= 14 * DAY).length,
    creditLines: lines.length,
  };

  const periods = [...new Set([currentPeriod(t), ...lines.map((l) => l.period)])].sort().reverse();
  const byPeriodPartner = new Map();
  for (const l of lines) {
    const key = `${l.period}|${l.partnerId}|${l.currency || 'USD'}`;
    const row = byPeriodPartner.get(key) ?? { period: l.period, partner: l.partnerId, partnerName: partners[l.partnerId]?.name ?? l.partnerId, sourced: 0, influenced: 0, total: 0, currency: l.currency, lines: 0 };
    row[l.creditType] = Math.round((row[l.creditType] + l.credit) * 100) / 100;
    row.total = Math.round((row.total + l.credit) * 100) / 100;
    row.lines += 1;
    byPeriodPartner.set(key, row);
  }
  const credits = [...byPeriodPartner.values()].filter((r) => !period || r.period === period).sort((a, b) => (a.period < b.period ? 1 : a.period > b.period ? -1 : b.total - a.total));
  const fresh = freshness(meta?.refreshedAt, rules, t);
  return {
    queue,
    periods,
    credits,
    lines: lines
      .filter((l) => !period || l.period === period)
      .map((l) => ({ ...l, partnerName: partners[l.partnerId]?.name ?? l.partnerId })),
    totals: summarise(lines.filter((l) => !period || l.period === period), partners),
    freshness: { refreshedAt: meta?.refreshedAt ?? null, refreshedBy: meta?.refreshedByName ?? null, ageMinutes: fresh.ageMinutes },
  };
}

export async function exportPayout({ period }, deps = {}) {
  const { repo, now } = { ...defaults, ...deps };
  const p = period || currentPeriod(now());
  const lines = (await repo.listCredits({ period: p })).map((l) => ({ ...l, reason: l.reason ?? (l.amountSource === 'estimate' ? 'Amount estimated from the registration band' : '') }));
  return payoutCsv(lines, await repo.partnersById(), p);
}

export async function exportAttribution({ period }, deps = {}) {
  const { repo } = { ...defaults, ...deps };
  const regs = (await repo.listRegistrations({ status: ['accepted', 'expired'] })).filter((r) => r.dealId);
  if (!period) return attributionCsv(regs, null);
  const keys = new Set(netLines(await repo.listCredits({ period })).map((l) => l.regKey));
  return attributionCsv(regs.filter((r) => keys.has(r.regKey) || (r.acceptedAt && periodOf(r.acceptedAt) === period)), period);
}

// Replays a period from the deal reads stored with each credit line and the current rules.
export async function ledgerReplay({ period }, deps = {}) {
  const { repo, now } = { ...defaults, ...deps };
  const p = period || currentPeriod(now());
  const rules = await repo.getRules();
  const lines = await repo.listCredits();
  const inPeriod = netLines(lines).filter((l) => l.period === p);
  const dealsById = {};
  const registrations = [];
  for (const l of inPeriod) {
    if (l.dealRead) dealsById[l.dealId] = l.dealRead;
    const reg = await repo.getRegistration(l.regKey);
    if (reg) registrations.push({ ...reg, dealId: l.dealId });
  }
  const out = replay({ lines, registrations, dealsById, rules, period: p });
  return { ...out, differenceCount: out.differences.length };
}

export async function scorecard(_args, deps = {}) {
  const { repo } = { ...defaults, ...deps };
  const partners = await repo.listPartners();
  const regs = await repo.listRegistrations();
  const lines = netLines(await repo.listCredits());
  return {
    partners: partners.map((p) => {
      const mine = regs.filter((r) => r.partnerId === p.id);
      const accepted = mine.filter((r) => r.status === 'accepted' || r.status === 'expired' || r.decisionType);
      const won = lines.filter((l) => l.partnerId === p.id);
      const cycles = won
        .map((l) => {
          const r = mine.find((x) => x.regKey === l.regKey);
          // The close date has no time of day, so a same-day close counts as 0 days.
          return r?.createdAt && l.closeDate ? Math.max(0, (new Date(l.closeDate) - new Date(r.createdAt)) / DAY) : null;
        })
        .filter((n) => n != null);
      const sum = (t) => Math.round(won.filter((l) => l.creditType === t).reduce((s, l) => s + l.credit, 0) * 100) / 100;
      return {
        partnerId: p.id,
        name: p.name,
        registrations: mine.length,
        accepted: accepted.length,
        rejected: mine.filter((r) => r.status === 'rejected' || r.status === 'duplicate').length,
        won: won.length,
        winRate: accepted.length ? Math.round((won.length / accepted.length) * 1000) / 10 : 0,
        sourced: sum('sourced'),
        influenced: sum('influenced'),
        avgCycleDays: cycles.length ? Math.round(cycles.reduce((a, b) => a + b, 0) / cycles.length) : null,
      };
    }),
  };
}
