import * as realRepo from '../db/repo.js';
import * as realJira from './jira.js';
import { normaliseDomain } from '../core/domain.js';
import { decide, inputsFor, isInWindow } from '../core/verdict.js';
import { answerCodeFor, DECISION_MESSAGES } from '../core/partnerSafe.js';
import { protectedUntil as windowEnd, freshness } from '../core/rules.js';
import { evaluate, partnerFor } from './portal.js';

const defaults = { repo: realRepo, jira: realJira, now: () => new Date() };

export const DECISIONS = {
  ACCEPT_SOURCED: { status: 'accepted', type: 'sourced' },
  ACCEPT_INFLUENCED: { status: 'accepted', type: 'influenced' },
  REJECT_EXISTING_DEAL: { status: 'rejected', type: null },
  REJECT_DUPLICATE: { status: 'rejected', type: null },
  REJECT_NOT_ELIGIBLE: { status: 'rejected', type: null },
};

const openDeals = (account) => (account?.deals ?? []).filter((d) => !d.isClosed);

// What the partner was told at submission, kept so the agent's live read can be compared with it.
function snapshotOf(ev, now) {
  return {
    at: now.toISOString(),
    verdict: ev.verdict,
    answerCode: answerCodeFor(ev.verdict, { stale: ev.fresh.stale }),
    indexRefreshedAt: ev.meta?.refreshedAt ?? null,
    indexAgeMinutes: ev.fresh.ageMinutes,
    isCustomer: Boolean(ev.account?.isCustomer),
    openDealIds: openDeals(ev.account).map((d) => d.dealId),
    rivalKeys: ev.registrations.filter((r) => r.partnerId !== ev.partnerId && isInWindow(r, now)).map((r) => r.regKey),
  };
}

async function publishStatus(jira, reg) {
  await jira.setIssueProperty(reg.regKey, jira.STATUS_PROPERTY_KEY, {
    status: reg.status,
    decision: reg.decision ?? null,
    protectedUntil: reg.protectedUntil ?? null,
  });
}

// Turns a newly created portal request into a registration. Safe to call more than once.
export async function intake(issueKey, deps = {}) {
  const { repo, jira, now } = { ...defaults, ...deps };
  const existing = await repo.getRegistration(issueKey);
  if (existing) return existing;
  const fields = jira.readPanelFields(await jira.getIssueProperty(issueKey, jira.APP_PROPERTY_KEY));
  if (!fields) return null;

  const issue = await jira.getIssue(issueKey);
  const reporter = issue.fields?.reporter?.accountId ?? null;
  const { partner } = await partnerFor({ accountId: reporter, actingFor: fields.actingFor }, deps);
  const n = normaliseDomain(fields.domain);
  const at = now();
  const partnerId = partner?.id ?? 'unmapped';

  let ev;
  if (n.ok) ev = { ...(await evaluate({ domain: n.domain, partnerId }, deps)), partnerId };
  else {
    const rules = await repo.getRules();
    const meta = await repo.getIndexMeta();
    ev = { verdict: 'INVALID', account: null, registrations: [], rules, meta, fresh: freshness(meta?.refreshedAt, rules, at), partnerId, ownKey: null };
  }
  const snapshot = snapshotOf(ev, at);
  const ownerDeal = openDeals(ev.account).find((d) => d.ownerAccountIds?.length && d.partnerId !== partnerId) ?? openDeals(ev.account)[0];
  const attached = openDeals(ev.account).find((d) => d.partnerId === partnerId);

  const reg = {
    regKey: issueKey,
    issueId: issue.id,
    partnerId,
    reporterAccountId: reporter,
    domain: n.ok ? n.domain : String(fields.domain ?? '').slice(0, 253),
    customerName: fields.customerName,
    amountBand: fields.amountBand,
    closeQuarter: fields.closeQuarter,
    note: fields.note,
    verdict: ev.verdict,
    answerCode: snapshot.answerCode,
    indexAgeMinutes: ev.fresh.ageMinutes,
    snapshot,
    status: 'pending',
    dealId: attached?.dealId ?? ownerDeal?.dealId ?? null,
    ownerAccountId: ownerDeal?.ownerAccountIds?.[0] ?? null,
    duplicateOf: ev.verdict === 'DUPLICATE_OWN' ? ev.ownKey : null,
    createdAt: at,
  };
  await repo.insertRegistration(reg);
  // Portal customers can read their own request's properties over REST, so only the
  // partner-safe answer goes here; the internal verdict stays in SQL.
  await jira.setIssueProperty(issueKey, jira.VERDICT_PROPERTY_KEY, {
    domain: reg.domain,
    answerCode: reg.answerCode,
    indexAgeMinutes: reg.indexAgeMinutes,
  });
  await repo.audit({ regKey: issueKey, event: 'submitted', verdict: reg.verdict, indexAgeMinutes: reg.indexAgeMinutes, actor: reporter, detail: { partnerId, domain: reg.domain } });

  const rules = ev.rules;
  const system = 'batsy';
  // Without a known partner nothing is decided automatically: a person checks who it is for.
  if (!partner && ev.verdict !== 'INVALID') {
    await publishStatus(jira, reg);
    return reg;
  }
  switch (ev.verdict) {
    case 'INVALID':
      return close(reg, 'REJECT_INVALID', 'Domain could not be recognised', deps);
    case 'DUPLICATE_OWN':
      await jira.createIssueLink(issueKey, reg.duplicateOf).catch(() => false);
      return close(reg, 'REJECT_DUPLICATE', `Duplicate of ${reg.duplicateOf}`, deps, 'duplicate');
    case 'CLEAR':
      if (rules.autoAccept) return applyDecision(reg, 'ACCEPT_SOURCED', 'No conflict', system, deps, 'AUTO_ACCEPT');
      break;
    case 'CLEAR_ATTACHED':
      return applyDecision(reg, 'ACCEPT_SOURCED', 'Open deal already names this partner', system, deps, 'AUTO_ACCEPT');
    case 'EXISTING_CUSTOMER':
      if (rules.expansionRule === 'accept') return applyDecision(reg, 'ACCEPT_SOURCED', 'Expansion rule: accept', system, deps, 'ACCEPT_EXPANSION');
      if (rules.expansionRule === 'reject') return applyDecision(reg, 'REJECT_NOT_ELIGIBLE', 'Expansion rule: reject', system, deps);
      break;
    case 'CONFLICT_DEAL':
      if (reg.ownerAccountId) {
        await jira.assignIssue(issueKey, reg.ownerAccountId).catch(() => false);
        await jira
          .addComment(issueKey, 'you own the open deal on this account. Please decide: accept as co-sell (influenced) or reject. The Registration check panel has the live picture.', { mentionAccountId: reg.ownerAccountId })
          .catch(() => null);
        await repo.audit({ regKey: issueKey, event: 'routed', verdict: reg.verdict, actor: system, detail: { ownerAccountId: reg.ownerAccountId } });
      }
      break;
    default:
      break;
  }
  await publishStatus(jira, reg);
  return reg;
}

async function close(reg, decision, reason, deps, status = 'rejected') {
  const { repo, jira, now } = { ...defaults, ...deps };
  const patch = { status, decision, decisionReason: reason, decidedBy: 'batsy', decidedAt: now() };
  await repo.updateRegistration(reg.regKey, patch);
  await repo.audit({ regKey: reg.regKey, event: 'closed', verdict: reg.verdict, indexAgeMinutes: reg.indexAgeMinutes, decision, actor: 'batsy', detail: { reason } });
  await jira.addComment(reg.regKey, DECISION_MESSAGES[decision], { isPublic: true }).catch(() => null);
  await jira.resolveIssue(reg.regKey, ['Resolve this issue', 'Resolved', 'Done', 'Closed', 'Canceled']).catch(() => null);
  const out = { ...reg, ...patch };
  await publishStatus(jira, out);
  return out;
}

// Records a decision. partnerMessage selects the fixed text the partner sees.
async function applyDecision(reg, decision, reason, actor, deps, partnerMessage = decision) {
  const { repo, jira, now } = { ...defaults, ...deps };
  const d = DECISIONS[decision];
  const at = now();
  const rules = await repo.getRules();
  const patch = { status: d.status, decision, decisionType: d.type, decisionReason: reason, decidedBy: actor, decidedAt: at };
  if (d.status === 'accepted') {
    patch.acceptedAt = at;
    patch.protectedUntil = windowEnd(at, rules.windowDays);
    patch.remindedDays = [];
  }
  if (!(await repo.updateRegistration(reg.regKey, patch, { onlyIfStatus: 'pending' }))) throw new Error('Already decided');
  await repo.audit({
    regKey: reg.regKey,
    event: 'decided',
    verdict: reg.verdict,
    indexAgeMinutes: reg.indexAgeMinutes,
    decision,
    actor,
    detail: { reason, protectedUntil: patch.protectedUntil ?? null, windowDays: rules.windowDays },
  });
  const tail = patch.protectedUntil ? ` Protected until ${patch.protectedUntil.slice(0, 10)}.` : '';
  await jira.addComment(reg.regKey, DECISION_MESSAGES[partnerMessage] + tail, { isPublic: true }).catch(() => null);
  if (d.status === 'rejected') await jira.resolveIssue(reg.regKey, ['Resolve this issue', 'Resolved', 'Done', 'Declined', 'Closed']).catch(() => null);
  const out = { ...reg, ...patch };
  await publishStatus(jira, out);
  return out;
}

export async function decideRegistration({ issueKey, decision, reason, accountId }, deps = {}) {
  const { repo, jira } = { ...defaults, ...deps };
  if (!DECISIONS[decision]) throw new Error('Unknown decision');
  if (!reason || !String(reason).trim()) throw new Error('A reason is required');
  if (!(await jira.isStaff(accountId))) throw new Error('Only licensed users can decide registrations');
  const reg = (await repo.getRegistration(issueKey)) ?? (await intake(issueKey, deps));
  if (!reg) throw new Error('This request is not a partner registration');
  if (reg.status !== 'pending') throw new Error(`Already decided (${reg.status})`);
  return applyDecision(reg, decision, String(reason).trim().slice(0, 2000), accountId, deps);
}

// One extension per registration, on evidence, approved by a licensed user.
export async function extendWindow({ issueKey, reason, accountId }, deps = {}) {
  const { repo, jira, now } = { ...defaults, ...deps };
  if (!(await jira.isStaff(accountId))) return { ok: false, error: 'Only licensed users can extend a window' };
  if (!reason || !String(reason).trim()) return { ok: false, error: 'Evidence of activity is required' };
  const reg = await repo.getRegistration(issueKey);
  if (!reg || !isInWindow(reg, now())) return { ok: false, error: 'Only an accepted registration inside its window can be extended' };
  if (reg.extended) return { ok: false, error: 'This registration has already been extended once' };
  const rules = await repo.getRules();
  const until = windowEnd(reg.protectedUntil, rules.extensionDays);
  await repo.updateRegistration(issueKey, { protectedUntil: until, extended: true, extensionReason: String(reason).trim().slice(0, 2000), remindedDays: [] });
  await repo.audit({ regKey: issueKey, event: 'extended', decision: reg.decision, actor: accountId, detail: { reason, protectedUntil: until } });
  await jira.addComment(issueKey, `Protection extended until ${until.slice(0, 10)}.`, { isPublic: true }).catch(() => null);
  await publishStatus(jira, { ...reg, protectedUntil: until });
  return { ok: true, protectedUntil: until };
}

// Scheduled: reminders before expiry and closing expired registrations. Forge SQL only.
export async function expireWindows(deps = {}) {
  const { repo, jira, now } = { ...defaults, ...deps };
  const rules = await repo.getRules();
  const t = now();
  const result = { reminded: 0, expired: 0 };
  const creditedKeys = new Set((await repo.listCredits()).filter((c) => c.reversalOf == null).map((c) => c.regKey));
  for (const reg of await repo.listRegistrations({ status: 'accepted' })) {
    if (!reg.protectedUntil) continue;
    const credited = creditedKeys.has(reg.regKey);
    const msLeft = new Date(reg.protectedUntil) - t;
    if (msLeft <= 0) {
      if (credited) continue;
      await repo.updateRegistration(reg.regKey, { status: 'expired' });
      await repo.audit({ regKey: reg.regKey, event: 'expired', decision: reg.decision, actor: 'batsy', detail: { protectedUntil: reg.protectedUntil } });
      await jira.addComment(reg.regKey, DECISION_MESSAGES.EXPIRED, { isPublic: true }).catch(() => null);
      await jira.resolveIssue(reg.regKey, ['Resolve this issue', 'Resolved', 'Done', 'Closed']).catch(() => null);
      await publishStatus(jira, { ...reg, status: 'expired' }).catch(() => null);
      result.expired += 1;
      // Rivals that were waiting behind this window get a prompt; nothing is decided for them.
      for (const rival of await repo.registrationsForDomain(reg.domain)) {
        if (rival.status !== 'pending' || rival.partnerId === reg.partnerId || rival.verdict !== 'CONFLICT_PARTNER') continue;
        await jira.addComment(rival.regKey, 'The rival protection window has ended; re-check and decide.', { isPublic: false }).catch(() => null);
        await repo.audit({ regKey: rival.regKey, event: 'rival_expired', verdict: rival.verdict, actor: 'batsy', detail: { expiredRegKey: reg.regKey } });
      }
      continue;
    }
    const daysLeft = Math.ceil(msLeft / 86400000);
    const due = rules.reminderDays.filter((d) => daysLeft <= d && !reg.remindedDays.includes(d));
    if (due.length && !credited) {
      await jira
        .addComment(reg.regKey, `Reminder: protection for this registration ends in ${daysLeft} day${daysLeft === 1 ? '' : 's'} (${reg.protectedUntil.slice(0, 10)}).`, { isPublic: true })
        .catch(() => null);
      await repo.updateRegistration(reg.regKey, { remindedDays: [...reg.remindedDays, ...due] });
      result.reminded += 1;
    }
  }
  return result;
}

// Compares the snapshot the partner saw with the verdict from a live read.
export function snapshotDiff(snapshot, liveVerdict, liveOpenDealIds) {
  if (!snapshot) return { changed: false, text: null };
  const changes = [];
  if (snapshot.verdict !== liveVerdict) changes.push(`snapshot said ${snapshot.verdict}; the live read says ${liveVerdict}`);
  const added = liveOpenDealIds.filter((id) => !snapshot.openDealIds.includes(id));
  const gone = snapshot.openDealIds.filter((id) => !liveOpenDealIds.includes(id));
  if (added.length) changes.push(`${added.length} deal${added.length > 1 ? 's' : ''} opened since submission`);
  if (gone.length) changes.push(`${gone.length} deal${gone.length > 1 ? 's' : ''} closed or removed since submission`);
  return { changed: changes.length > 0, text: changes.join('; ') || null };
}

// Recomputes the verdict with live account data, keeping registrations from Forge SQL.
export function liveVerdict({ reg, liveAccount, registrations, now }) {
  const others = registrations.filter((r) => r.regKey !== reg.regKey && r.status !== 'duplicate' && r.status !== 'rejected');
  return decide(inputsFor({ domainValid: reg.verdict !== 'INVALID', partnerId: reg.partnerId, account: liveAccount, registrations: others, now })).verdict;
}
