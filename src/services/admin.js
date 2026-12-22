import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { webTrigger } from '@forge/api';
import * as realRepo from '../db/repo.js';
import * as realJira from './jira.js';
import { RULES, allInputs, decide } from '../core/verdict.js';
import { ANSWER_CODES, messageFor, answerCodeFor, DECISION_MESSAGES } from '../core/partnerSafe.js';
import { freshness, protectedUntil } from '../core/rules.js';
import { normaliseDomain } from '../core/domain.js';
import { readIndexPage } from '../graph/read.js';
import { loadDemoSources, demoSeed, demoIndexRows } from '../graph/demoSources.js';
import { simulateClose as graphSimulateClose, pushCrmChange } from '../graph/push.js';
import { connectorStatus as graphConnectorStatus, runProbes } from '../graph/probe.js';
import { getConnection, setInstaller, getInstaller } from '../graph/state.js';
import { pushHubspot, importCsv as graphImportCsv } from '../graph/hubspot.js';
import { loadBenchmark, clearBenchmark, timePages } from '../graph/bench.js';
import { writeMdfProof } from '../graph/mdf.js';
import { queryKey } from '../graph/queries.js';
import { UNAVAILABLE } from '../graph/gql.js';
import { recomputeCredits } from './ledger.js';
import { currentPeriod } from './portal.js';

const defaults = { repo: realRepo, jira: realJira, now: () => new Date() };

async function requireStaff(jira, accountId) {
  if (!(await jira.isStaff(accountId))) throw new Error('Only licensed users can do this');
}

// ---------- CRM index ----------
export async function indexStatus(_args, deps = {}) {
  const { repo, now } = { ...defaults, ...deps };
  const rules = await repo.getRules();
  const meta = await repo.getIndexMeta();
  const f = freshness(meta?.refreshedAt, rules, now());
  return {
    refreshedAt: meta?.refreshedAt ?? null,
    refreshedBy: meta?.refreshedByName ?? meta?.refreshedBy ?? null,
    ageMinutes: f.ageMinutes,
    needsRefresh: f.needsRefresh,
    stale: f.stale,
    deals: meta?.deals ?? 0,
    accounts: meta?.accounts ?? 0,
    ownerPath: meta?.ownerPath ?? null,
    lastRun: meta ? { pages: meta.pages, msTotal: meta.msTotal } : null,
    refreshLimitMinutes: rules.refreshLimitMinutes,
  };
}

// One page of the CRM index refresh, read from the Teamwork Graph as the signed-in agent.
// The front end calls this repeatedly, passing back the cursor, until done.
export async function indexRefreshPage({ cursor, full = false, accountId, displayName }, deps = {}) {
  const { repo, jira } = { ...defaults, ...deps };
  await requireStaff(jira, accountId);
  const state = cursor?.batsy ?? null;
  let run = state;
  if (!run) {
    const meta = await repo.getIndexMeta();
    const lastFull = await repo.getState('lastFullRefresh');
    const incrementalReady = queryKey('dealsSince') && queryKey('orgsSince');
    // Incremental reads filter on the CRM's own lastUpdated, which can predate the last refresh
    // (late ingestion, reloaded data), so a manual refresh or an empty index always reads everything.
    const fullDue = full || !(meta?.deals > 0) || !lastFull || Date.now() - new Date(lastFull).getTime() > 86400000;
    const since = incrementalReady && meta?.refreshedAt && !fullDue ? meta.refreshedAt : null;
    let knownNames;
    if (since) knownNames = Object.fromEntries((await repo.listAccounts()).filter((a) => a.name).map((a) => [a.name.toLowerCase(), a.domain]));
    run = { runId: `run-${Date.now().toString(36)}-${randomBytes(3).toString('hex')}`, since, knownNames, pages: 0, rows: 0, deals: 0, unmapped: 0, hadDeals: (meta?.deals ?? 0) > 0 };
    await repo.startIndexRun(run.runId);
  }
  const includeBench = Boolean(await repo.getState('includeBenchmark'));
  const read = deps.readPage ?? readIndexPage;
  const page = await read({ cursor: cursor?.graph ?? null, since: run.since, knownNames: run.knownNames, skipBench: !includeBench }, deps.graph ?? {});
  // An unreadable graph leaves the SQL index as it is; the views keep working from it.
  if (page.error) return { cursor: null, done: true, processed: run.rows, pages: run.pages, unavailable: page.error };

  const dealIds = page.rows.flatMap((r) => (r.deals ?? []).map((d) => d.dealId));
  const feed = await repo.feedAmounts(dealIds);
  const rows = page.rows.map((r) => ({
    ...r,
    deals: (r.deals ?? []).map((d) =>
      d.amount == null && feed[d.dealId]?.amount != null ? { ...d, amount: feed[d.dealId].amount, currency: feed[d.dealId].currency ?? d.currency, amountSource: 'feed' } : d,
    ),
  }));
  await repo.writeIndexPage(rows, run.runId);
  await repo.recordIndexPage(page.ms ?? 0);
  run = {
    ...run,
    pages: run.pages + 1,
    rows: run.rows + rows.length,
    deals: (run.deals ?? 0) + rows.reduce((n, r) => n + (r.deals?.length ?? 0), 0),
    unmapped: (run.unmapped ?? 0) + (page.unmapped ?? 0),
  };

  if (page.done) {
    // A full read replaces the index; an incremental read only adds and updates. A full read
    // that mapped no deals while the index had some is treated as a failed read, not as "no deals";
    // an incremental read with no changes is normal.
    const lostDeals = !run.since && run.deals === 0 && run.hadDeals;
    if (lostDeals) console.log(`[index] full read mapped 0 deals (${run.unmapped} unmapped); keeping the existing deals`);
    // Two agents can refresh at once; only the run that started last may prune, or it
    // would delete rows the other run re-tagged.
    const latest = (await repo.getIndexMeta())?.runId === run.runId;
    if (!latest) console.log(`[index] run ${run.runId} was overtaken by a newer run; not pruning`);
    if (!run.since && run.rows > 0 && !lostDeals && latest) {
      await repo.pruneIndex(run.runId);
      await repo.setState('lastFullRefresh', new Date().toISOString());
    }
    await repo.finishIndexRun({ accountId, displayName, ownerPath: page.ownerPath ?? cursor?.graph?.ownerPath ?? null });
    return {
      cursor: null, done: true, processed: run.rows, pages: run.pages, incremental: Boolean(run.since), deals: run.deals, unmapped: run.unmapped,
      ...(lostDeals ? { unavailable: `${UNAVAILABLE}: the graph returned ${run.unmapped} deal(s) but none could be linked to an account; the previous deals are kept` } : {}),
    };
  }
  return { cursor: { batsy: { ...run, knownNames: run.knownNames }, graph: page.nextCursor }, done: false, processed: run.rows, pages: run.pages };
}

// ---------- rules and partners ----------
export async function getRules(_args, deps = {}) {
  const { repo } = { ...defaults, ...deps };
  return repo.getRules();
}

export async function saveRules({ rules, accountId }, deps = {}) {
  const { repo, jira } = { ...defaults, ...deps };
  await requireStaff(jira, accountId);
  const saved = await repo.saveRules(rules, accountId);
  await repo.audit({ event: 'rules_changed', actor: accountId, detail: saved });
  return saved;
}

export async function partnersList(_args, deps = {}) {
  const { repo, jira } = { ...defaults, ...deps };
  const partners = await repo.listPartners();
  const orgs = await jira.listOrganizations().catch(() => []);
  return {
    partners: partners.map((p) => ({ ...p, orgName: orgs.find((o) => o.id === p.orgId)?.name ?? null, agreementLabel: `partner:${p.id}` })),
    organizations: orgs,
  };
}

const slug = (s) =>
  String(s)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48) || `partner-${Date.now().toString(36)}`;

// Saves the partner list. A partner without an organisation gets a new JSM organisation of the same name.
export async function partnersSave({ partners, accountId }, deps = {}) {
  const { repo, jira } = { ...defaults, ...deps };
  await requireStaff(jira, accountId);
  const desk = await serviceDesk(jira);
  const keep = new Set();
  for (const p of partners ?? []) {
    if (!p?.name?.trim()) continue;
    const id = p.id || slug(p.name);
    let orgId = p.orgId || null;
    if (!orgId) {
      const org = await jira.createOrganization(p.name.trim());
      orgId = org.id;
      if (desk) await jira.addOrganizationToServiceDesk(desk.id, orgId).catch(() => null);
    }
    await repo.upsertPartner({ id, name: p.name.trim(), orgId, domain: p.domain ?? null, isDemo: Boolean(p.isDemo) });
    keep.add(id);
  }
  for (const p of await repo.listPartners()) if (!keep.has(p.id)) await repo.deletePartner(p.id);
  await repo.audit({ event: 'partners_changed', actor: accountId, detail: { partners: [...keep] } });
  return partnersList({}, deps);
}

// ---------- setup ----------
export const DESK_KEY = 'REG';
export const DESK_NAME = 'Partner Deals';

const fallbackDesk = (desks) => desks.find((d) => /partner/i.test(d.projectName)) ?? desks[0] ?? null;

// Existing desk lookup, for attaching partner organisations: REG first, then any other.
async function serviceDesk(jira) {
  const desks = await jira.listServiceDesks().catch(() => []);
  return desks.find((d) => d.projectKey === DESK_KEY) ?? fallbackDesk(desks);
}

// The Partner Deals desk (REG), created when missing. Another desk is used only when
// creation fails, and the note says so.
export async function ensureDesk(jira, accountId) {
  const desks = await jira.listServiceDesks().catch(() => []);
  const reg = desks.find((d) => d.projectKey === DESK_KEY);
  if (reg) return { desk: reg, projectCreated: false, note: '' };
  try {
    await jira.createServiceProject({ key: DESK_KEY, name: DESK_NAME, leadAccountId: accountId });
  } catch (e) {
    const other = fallbackDesk(desks);
    if (!other) return { desk: null, error: `No Jira Service Management project found and "${DESK_NAME}" (${DESK_KEY}) could not be created (${e.message}). Create it, then run this again.` };
    return { desk: other, projectCreated: false, note: `Could not create "${DESK_NAME}" (${DESK_KEY}): ${e.message}. Using "${other.projectName}" (${other.projectKey}) instead. ` };
  }
  const created = (await jira.listServiceDesks().catch(() => [])).find((d) => d.projectKey === DESK_KEY);
  if (!created) return { desk: null, error: `"${DESK_NAME}" (${DESK_KEY}) was created but is not yet visible as a service project. Run this again in a minute.` };
  return { desk: created, projectCreated: true, note: `Created the "${created.projectName}" service project (${DESK_KEY}). ` };
}

export const REQUEST_TYPE_NAME = 'Register a deal';

// Finds or creates the "Register a deal" request type. The REST API leaves new request
// types out of every portal group, so the admin is told the one step that remains.
export async function setupRequestType({ accountId }, deps = {}) {
  const { jira } = { ...defaults, ...deps };
  await requireStaff(jira, accountId);
  const { desk, projectCreated, note, error } = await ensureDesk(jira, accountId);
  if (!desk) return { ok: false, message: error };
  const types = await jira.listRequestTypes(desk.id);
  let rt = types.find((t) => t.name === REQUEST_TYPE_NAME);
  let created = false;
  if (!rt) {
    const issueTypes = (await jira.projectIssueTypes(desk.projectKey)).filter((t) => !t.subtask);
    const issueType = issueTypes.find((t) => /service request|request/i.test(t.name)) ?? issueTypes[0];
    if (!issueType) return { ok: false, message: 'The service project has no usable work type.' };
    const res = await jira.createRequestType(desk.id, {
      issueTypeId: issueType.id,
      name: REQUEST_TYPE_NAME,
      description: 'Register a customer opportunity with the partner programme.',
      helpText: 'Type the customer’s web domain. You will see straight away whether it needs review.',
    });
    rt = { id: String(res.id), name: res.name, groupIds: res.groupIds ?? [] };
    created = true;
  }
  const inPortal = (rt.groupIds ?? []).length > 0;
  return {
    ok: true,
    created,
    projectCreated,
    serviceDesk: desk,
    requestTypeId: rt.id,
    inPortal,
    message: note + (inPortal
      ? `"${REQUEST_TYPE_NAME}" is ready on the ${desk.projectName} portal.`
      : `"${REQUEST_TYPE_NAME}" exists in ${desk.projectName}. One step remains: Project settings → Request types → ${REQUEST_TYPE_NAME} → add it to a portal group, so partners can see it.`),
  };
}

// ---------- demo sources ----------
async function ensureDemoRegistration({ repo, jira, now }, desk, partner, accountId) {
  const state = (await repo.getState('demo')) ?? {};
  if (state.earlierKey && (await repo.getRegistration(state.earlierKey))) {
    if (state.earlierKey.startsWith(`${desk.projectKey}-`)) return state.earlierKey;
    // Seeded in another desk earlier: retire it so the new seed is the only earlier registration.
    await repo.updateRegistration(state.earlierKey, { status: 'duplicate' });
  }
  const seed = demoSeed({ installerAccountId: accountId }).registrations[0];
  const types = await jira.listRequestTypes(desk.id).catch(() => []);
  const issueTypeId = types.find((t) => t.name === REQUEST_TYPE_NAME)?.issueTypeId ?? (await jira.projectIssueTypes(desk.projectKey)).find((t) => !t.subtask)?.id;
  const issue = await jira.createIssue({
    projectKey: desk.projectKey,
    issueTypeId,
    summary: `Deal registration: ${seed.domain} (${partner.name})`,
    description: 'Seeded by Batsy demo sources: Partner A registered this account earlier.',
  });
  const t = now();
  const acceptedAt = new Date(t.getTime() - 10 * 86400000);
  const rules = await repo.getRules();
  await jira.setIssueProperty(issue.key, jira.APP_PROPERTY_KEY, { domain: seed.domain, customerName: 'Globex Corporation', amountBand: '50k–250k', closeQuarter: currentPeriod(t), note: 'Seeded earlier registration', actingFor: partner.id });
  await repo.insertRegistration({
    regKey: issue.key,
    issueId: issue.id,
    partnerId: partner.id,
    reporterAccountId: accountId,
    domain: seed.domain,
    customerName: 'Globex Corporation',
    amountBand: '50k–250k',
    closeQuarter: currentPeriod(t),
    note: 'Seeded earlier registration',
    verdict: 'CLEAR',
    answerCode: 'NO_CONFLICT',
    indexAgeMinutes: 0,
    snapshot: { at: acceptedAt.toISOString(), verdict: 'CLEAR', answerCode: 'NO_CONFLICT', openDealIds: [], rivalKeys: [], isCustomer: false, indexRefreshedAt: null, indexAgeMinutes: 0 },
    status: 'pending',
    createdAt: acceptedAt,
  });
  await repo.updateRegistration(issue.key, {
    status: 'accepted',
    decision: 'ACCEPT_SOURCED',
    decisionType: 'sourced',
    decisionReason: 'Seeded: accepted before the rival registration',
    decidedBy: accountId,
    decidedAt: acceptedAt,
    acceptedAt,
    protectedUntil: protectedUntil(acceptedAt, rules.windowDays),
    remindedDays: [],
  });
  await repo.audit({ regKey: issue.key, event: 'decided', verdict: 'CLEAR', indexAgeMinutes: 0, decision: 'ACCEPT_SOURCED', actor: accountId, detail: { seeded: true } });
  await repo.setState('demo', { ...state, earlierKey: issue.key });
  return issue.key;
}

export async function loadDemo({ accountId }, deps = {}) {
  const { repo, jira } = { ...defaults, ...deps };
  await requireStaff(jira, accountId);
  const connection = await getConnection(repo);
  if (!connection?.connectionId) {
    return { ok: false, message: 'Connect "Batsy CRM feed" first: Atlassian Administration → Connectors → Add connector → "Batsy CRM feed" → Connect.' };
  }
  await setInstaller({ accountId }, repo);
  const { desk, note, error } = await ensureDesk(jira, accountId);
  if (!desk) return { ok: false, message: error };

  const seed = demoSeed({ installerAccountId: accountId });
  const partners = [];
  for (const p of seed.partners) {
    const org = await jira.createOrganization(p.name);
    await jira.addOrganizationToServiceDesk(desk.id, org.id).catch(() => null);
    await repo.upsertPartner({ id: p.id, name: p.name, orgId: org.id, domain: p.domain, isDemo: true });
    partners.push({ ...p, orgId: org.id });
  }
  const earlierKey = await ensureDemoRegistration({ ...defaults, ...deps }, desk, partners.find((p) => p.id === seed.registrations[0].partnerId), accountId);
  const written = await loadDemoSources({ installerAccountId: accountId, connectionId: connection.connectionId, issueKey: earlierKey }, { write: deps.write });
  if (written.error) return { ok: false, message: written.error };
  await repo.recordFeedDeals(seed.deals, 'demo');
  // Until the graph queries are registered the index cannot be refreshed, so seed it from the same data.
  const seededIndex = !queryKey('orgs');
  if (seededIndex) {
    const runId = `demo-${Date.now().toString(36)}`;
    await repo.startIndexRun(runId);
    await repo.writeIndexPage(demoIndexRows(seed), runId, 'demo');
    await repo.finishIndexRun({ accountId, displayName: 'Demo seed', ownerPath: 'demo seed (graph read unavailable)' });
  }
  const state = (await repo.getState('demo')) ?? {};
  await repo.setState('demo', { ...state, loadedAt: new Date().toISOString(), loadedBy: accountId });
  return {
    ok: true,
    ...written,
    earlierKey,
    message: `${note}Loaded ${written.accounts} accounts, ${written.deals} deals, ${written.partners} partner organisations, ${written.messages} Teams-style messages mentioning ${earlierKey} and ${written.agreements} agreements. Partner A's registration is ${earlierKey}. ${seededIndex ? 'Graph read unavailable (queries not registered), so the CRM index was seeded from the same demo data.' : 'Open the Partner ledger page to read them back from the Teamwork Graph.'}`,
  };
}

// Stores pushed deals, then recomputes credits once for the whole batch.
async function afterDealPush(repo, rows, accountId, source, deps = {}) {
  for (const row of rows) await repo.upsertDeal({ ...row, amountSource: row.amount == null ? null : 'feed' });
  await repo.recordFeedDeals(rows, source);
  return recomputeCredits({ accountId }, deps);
}

export async function simulateClose({ dealId, won, accountId }, deps = {}) {
  const { repo, jira } = { ...defaults, ...deps };
  await requireStaff(jira, accountId);
  const res = await graphSimulateClose({ dealId: String(dealId ?? '').trim(), won: won !== false });
  if (!res.ok) return { ok: false, message: res.error ?? 'The CRM change was rejected' };
  const credits = await afterDealPush(repo, [res.row], accountId, 'demo', deps);
  return {
    ok: true,
    deal: res.row,
    credits,
    message: `${res.row.dealId} (${res.row.accountName}) is now ${res.row.stage}. ${credits.created} credit line${credits.created === 1 ? '' : 's'} written, ${credits.reversed} reversed.`,
  };
}

// ---------- connector, graph status, verdict table ----------
export async function connectorStatus(_args, deps = {}) {
  const s = await graphConnectorStatus(deps.graph ?? {});
  return {
    ...s,
    connectorName: 'Batsy CRM feed',
    connectInstruction: 'Atlassian Administration → Connectors → Add connector → "Batsy CRM feed" → Connect.',
    salesforceModeBanner: s.connected && s.salesforceModeBanner ? 'No deals are readable. If you use Salesforce, switch its connector to "Index in Teamwork Graph" (Query as needed indexes nothing).' : false,
  };
}

export async function graphStatus({ accountId, cloudId }, deps = {}) {
  const { repo } = { ...defaults, ...deps };
  const regs = await repo.listRegistrations();
  // The demo messages mention the seeded registration, so probe with it when there is one.
  const demoKey = (await repo.getState('demo'))?.earlierKey;
  const reg = regs.find((r) => r.regKey === demoKey) ?? regs.at(-1);
  const deal = (await repo.listDeals()).find((d) => d.graphId) ?? null;
  const probes = await runProbes({
    issueKey: reg?.regKey,
    issueAri: reg?.issueId && cloudId ? `ari:cloud:jira:${cloudId}:issue/${reg.issueId}` : undefined,
    userAri: accountId ? `ari:cloud:identity::user/${accountId}` : undefined,
    dealAri: deal?.graphId,
    accountName: (await repo.listAccounts())[0]?.name,
  }, deps.graph ?? {});
  await repo.saveProbes(probes, accountId);
  const meta = await repo.getIndexMeta();
  const unavailable = probes.every((p) => !p.ok) ? probes.find((p) => String(p.detail).startsWith(UNAVAILABLE))?.detail ?? `${UNAVAILABLE}: no probe succeeded` : null;
  return { probes, unavailable, ownerPath: meta?.ownerPath ?? null, ranAt: new Date().toISOString() };
}

export function verdictTable() {
  const counts = {};
  let combinations = 0;
  for (const c of allInputs()) {
    combinations += 1;
    const v = decide(c).verdict;
    counts[v] = (counts[v] ?? 0) + 1;
  }
  return {
    combinations,
    rows: RULES.map((r) => ({
      order: r.order,
      verdict: r.verdict,
      condition: r.condition,
      action: r.action,
      partnerSees: answerCodeFor(r.verdict),
      combinations: counts[r.verdict] ?? 0,
    })),
  };
}

export async function partnerView(_args, deps = {}) {
  const { repo } = { ...defaults, ...deps };
  const rules = await repo.getRules();
  return {
    answers: ANSWER_CODES.map((code) => ({ code, message: messageFor(code, { decisionDays: rules.decisionDays, ownKey: code === 'ALREADY_REGISTERED' ? 'REG-12' : undefined }) })),
    decisions: Object.entries(DECISION_MESSAGES).map(([code, message]) => ({ code, message })),
    never: ['Account executive names', 'Deal stages', 'Amounts', 'Dates of other registrations', 'Other partners'],
  };
}

// ---------- CRM push intake (web trigger and HubSpot/CSV) ----------
export async function pushSettings({ accountId }, deps = {}) {
  const { repo, jira } = { ...defaults, ...deps };
  await requireStaff(jira, accountId);
  let secret = await repo.getState('pushSecret');
  if (!secret) {
    secret = randomBytes(24).toString('hex');
    await repo.setState('pushSecret', secret);
  }
  const url = await webTrigger.getUrl('crm-push-trigger').catch(() => null);
  return {
    url,
    secret,
    header: 'x-batsy-secret',
    formats: ['Deal change JSON {dealId, name, accountName, domain, stage, amount, currency, closedAt}', 'HubSpot workflow webhook JSON', 'CSV (text/csv) with HubSpot deal export columns'],
  };
}

export async function rotatePushSecret({ accountId }, deps = {}) {
  const { repo, jira } = { ...defaults, ...deps };
  await requireStaff(jira, accountId);
  await repo.setState('pushSecret', randomBytes(24).toString('hex'));
  return pushSettings({ accountId }, deps);
}

const safeEqual = (a, b) => {
  const x = createHash('sha256').update(String(a)).digest();
  const y = createHash('sha256').update(String(b)).digest();
  return timingSafeEqual(x, y);
};

// Web trigger bodies above this size are refused before parsing.
export const MAX_PUSH_BYTES = 1_000_000;

// Shared by the static web trigger. Returns an output key from the manifest.
export async function handlePush(request, deps = {}) {
  const { repo } = { ...defaults, ...deps };
  const header = (name) => {
    const h = request?.headers ?? {};
    const v = h[name] ?? h[name.toLowerCase()];
    return Array.isArray(v) ? v[0] : v;
  };
  const secret = await repo.getState('pushSecret');
  if (!secret || !header('x-batsy-secret') || !safeEqual(header('x-batsy-secret'), secret)) return 'forbidden';
  const connection = await getConnection(repo);
  if (!connection?.connectionId) return 'bad-request';
  const type = String(header('content-type') ?? '');
  if (typeof request.body === 'string' && Buffer.byteLength(request.body) > MAX_PUSH_BYTES) return 'bad-request';
  const installer = (await getInstaller(repo))?.accountId ?? null;
  const { push = pushCrmChange, hubspot = pushHubspot, csv = graphImportCsv } = deps;
  try {
    if (type.includes('text/csv')) {
      const res = await csv(request.body ?? '', { connectionId: connection.connectionId });
      if (res.rows?.length) await afterDealPush(repo, res.rows, installer, 'push', deps);
      await repo.audit({ event: 'csv_import', actor: 'webtrigger', detail: { accepted: res.accepted, rejected: res.rejected?.length ?? 0 } });
      return res.ok === false ? 'bad-request' : 'accepted';
    }
    const body = typeof request.body === 'string' ? JSON.parse(request.body || '{}') : request.body ?? {};
    const res = body.dealId ? await push(body, { connectionId: connection.connectionId }) : await hubspot(body, { connectionId: connection.connectionId });
    if (!res?.ok) return 'bad-request';
    const rows = [res.row, ...(res.rows ?? [])].filter(Boolean);
    if (rows.length) await afterDealPush(repo, rows, installer, 'push', deps);
    return 'accepted';
  } catch (e) {
    console.log('[push] rejected:', e.message);
    return 'bad-request';
  }
}

export async function importCsv({ csv, accountId }, deps = {}) {
  const { repo, jira } = { ...defaults, ...deps };
  await requireStaff(jira, accountId);
  const connection = await getConnection();
  if (!connection?.connectionId) return { ok: false, message: 'Connect "Batsy CRM feed" first.' };
  const res = await graphImportCsv(csv ?? '', { connectionId: connection.connectionId });
  if (res.rows?.length) await afterDealPush(repo, res.rows, accountId, 'csv', deps);
  await repo.audit({ event: 'csv_import', actor: accountId, detail: { accepted: res.accepted, rejected: res.rejected?.length ?? 0 } });
  return { ok: res.ok !== false, ...res, message: res.ok === false ? res.error : `Imported ${res.accepted ?? 0} objects into the Teamwork Graph.` };
}

// ---------- benchmark (refresh timing at scale) ----------
export async function benchmark({ action, count = 1000, accountId }, deps = {}) {
  const { repo, jira } = { ...defaults, ...deps };
  await requireStaff(jira, accountId);
  const connection = await getConnection();
  if (!connection?.connectionId) return { ok: false, message: 'Connect "Batsy CRM feed" first.' };
  if (action === 'load') {
    const res = await loadBenchmark({ count, ownerAccountId: accountId, connectionId: connection.connectionId });
    await repo.setState('includeBenchmark', true);
    return { ok: true, ...res, message: `Wrote ${count} benchmark deals. Refresh the index to time it.` };
  }
  if (action === 'clear') {
    const res = await clearBenchmark({ count, connectionId: connection.connectionId });
    await repo.setState('includeBenchmark', false);
    return { ok: true, ...res, message: 'Benchmark objects deleted.' };
  }
  if (action === 'time') {
    // One timing page per call keeps each call inside the resolver limit; returns a sample.
    const sample = await timePages((cursor) => readIndexPage({ cursor, skipBench: false }), { maxPages: 3 });
    const result = { ...sample, measuredAt: new Date().toISOString(), measuredBy: accountId };
    await repo.setState('benchmarkTiming', result);
    return { ok: true, ...result };
  }
  return { ok: true, last: await repo.getState('benchmarkTiming'), included: Boolean(await repo.getState('includeBenchmark')) };
}

// ---------- MDF (portal claims, admin decisions) and overlaps ----------
export async function mdfSubmit({ activity, amount, currency, proofText, accountId }, deps = {}) {
  const { repo, jira, now } = { ...defaults, ...deps };
  const orgs = await jira.organizationsOf(accountId);
  const partner = await repo.partnerByOrgIds(orgs.map((o) => o.id));
  const userError = (m) => Object.assign(new Error(m), { userFacing: true });
  if (!partner) throw userError('Your account is not in a partner organisation');
  if (!activity?.trim() || !(Number(amount) > 0) || !(Number(amount) < 1e9)) throw userError('Activity and a positive amount are required');
  if (currency && !/^[A-Za-z]{3}$/.test(String(currency).trim())) throw userError('Currency must be a three-letter code, for example USD');
  const claimKey = `MDF-${await repo.nextMdfNumber()}`;
  let proofDocumentId = null;
  const connection = await getConnection();
  if (connection?.connectionId && proofText?.trim()) {
    const res = await writeMdfProof({ claimKey, partnerId: partner.id, activity: activity.trim(), proofText: proofText.trim() }, { connectionId: connection.connectionId }).catch(() => null);
    proofDocumentId = res?.documentId ?? null;
  }
  await repo.insertMdfClaim({ claimKey, partnerId: partner.id, activity: activity.trim().slice(0, 500), amount: Number(amount), currency: (String(currency || 'USD').trim() || 'USD').toUpperCase(), proofDocumentId, proofText: proofText?.slice(0, 2000) ?? null });
  await repo.audit({ event: 'mdf_submitted', actor: accountId, detail: { claimKey, partnerId: partner.id, period: currentPeriod(now()) } });
  return { claimKey };
}

export async function mdfList(_args, deps = {}) {
  const { repo } = { ...defaults, ...deps };
  const partners = await repo.partnersById();
  const { claims, budgets } = await repo.listMdf();
  return {
    claims: claims.map((c) => ({ ...c, partnerName: partners[c.partnerId]?.name ?? c.partnerId })),
    budgets: budgets.map((b) => ({
      ...b,
      partnerName: partners[b.partnerId]?.name ?? b.partnerId,
      approved: claims.filter((c) => c.partnerId === b.partnerId && c.status === 'approved').reduce((s, c) => s + c.amount, 0),
    })),
  };
}

export async function mdfDecide({ claimKey, status, accountId }, deps = {}) {
  const { repo, jira } = { ...defaults, ...deps };
  await requireStaff(jira, accountId);
  if (!['approved', 'rejected'].includes(status)) throw new Error('Status must be approved or rejected');
  await repo.updateMdfClaim(claimKey, status, accountId);
  await repo.audit({ event: 'mdf_decided', actor: accountId, detail: { claimKey, status } });
  return mdfList({}, deps);
}

export async function mdfBudget({ partnerId, period, budget, accountId }, deps = {}) {
  const { repo, jira } = { ...defaults, ...deps };
  await requireStaff(jira, accountId);
  if (!/^\d{4}-Q[1-4]$/.test(period ?? '')) throw new Error('Period must look like 2027-Q1');
  if (!(await repo.partnersById())[partnerId]) throw new Error('Unknown partner');
  if (!(Number(budget) >= 0 && Number(budget) < 1e12)) throw new Error('Budget must be a positive number');
  await repo.setMdfBudget(partnerId, period, Number(budget));
  return mdfList({}, deps);
}

export const MAX_OVERLAP_ROWS = 50000;

// Domains arrive already hashed by the browser; anything not a SHA-256 hex digest is dropped.
export async function overlapsUpload({ partnerId, rows, accountId }, deps = {}) {
  const { repo, jira } = { ...defaults, ...deps };
  await requireStaff(jira, accountId);
  if (!(await repo.partnersById())[partnerId]) throw new Error('Unknown partner');
  if ((rows ?? []).length > MAX_OVERLAP_ROWS) throw new Error(`At most ${MAX_OVERLAP_ROWS} domains per upload`);
  const clean = (rows ?? [])
    .filter((r) => /^[a-f0-9]{64}$/.test(r?.hash ?? ''))
    .map((r) => ({ hash: r.hash, status: ['customer', 'prospect'].includes(String(r.status).toLowerCase()) ? String(r.status).toLowerCase() : null }));
  await repo.replaceOverlaps(partnerId, clean);
  await repo.audit({ event: 'overlaps_uploaded', actor: accountId, detail: { partnerId, rows: clean.length } });
  return { ok: true, stored: clean.length };
}

export const domainHash = (domain) => {
  const n = normaliseDomain(domain);
  return n.ok ? createHash('sha256').update(n.domain).digest('hex') : null;
};
