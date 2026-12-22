import ResolverModule from '@forge/resolver';
import { Queue } from '@forge/events';
import { migrations } from './db/schema.js';
import { portalCheck, portalContext, portalDetail } from './services/portal.js';
import { intake, decideRegistration, extendWindow, expireWindows } from './services/registrations.js';
import { issueCheck } from './services/issue.js';
import { recomputeCredits, ledgerGet, exportPayout, exportAttribution, ledgerReplay, scorecard } from './services/ledger.js';
import * as admin from './services/admin.js';
import { currentUser, isStaff } from './services/jira.js';

// The package is CommonJS; the bundler and plain Node expose its default differently.
const Resolver = ResolverModule.default ?? ResolverModule;
const resolver = new Resolver();
const ctx = (req) => ({ accountId: req.context.accountId ?? null, cloudId: req.context.cloudId ?? null });

// The first call after install can arrive before the queued migration has run.
const missingTable = (e) => /doesn't exist|no such table|Unknown table|Unknown SQL execution error/i.test(e?.message ?? '');

const PORTAL_MODULES = new Set(['portal-create', 'portal-detail']);
const AGENT_MODULES = new Set(['issue-check', 'ledger-page', 'admin-programme']);
const ADMIN_MODULES = new Set(['admin-programme']);

// Every resolver is reachable from every module's iframe, so each one declares the
// surface it serves: portal calls must come from a portal module; agent calls from an
// agent module and a licensed user; admin calls from the admin page, which Jira shows
// only to administrators. A portal user therefore cannot reach ledger data, and an
// agent cannot change programme settings from the issue panel.
const refuse = (m) => Object.assign(new Error(m), { userFacing: true });
const define = (name, fn, surface) =>
  resolver.define(name, async (req) => {
    try {
      const moduleKey = req.context.moduleKey;
      if (surface === 'portal' && !PORTAL_MODULES.has(moduleKey)) throw refuse('Not available here');
      if (surface === 'agent' || surface === 'admin') {
        if (!(surface === 'admin' ? ADMIN_MODULES : AGENT_MODULES).has(moduleKey)) throw refuse('Not available here');
        if (!(await isStaff(req.context.accountId))) throw refuse('Only licensed users can do this');
      }
      try {
        return await fn(req.payload ?? {}, ctx(req), req);
      } catch (e) {
        if (!missingTable(e)) throw e;
        console.log('[migration] tables missing; applying now');
        await migrations.run();
        return await fn(req.payload ?? {}, ctx(req), req);
      }
    } catch (e) {
      console.log(`[resolver] ${name} failed:`, e.message);
      // Portal users get a plain message; internal error text (SQL, REST) stays in the logs.
      throw new Error(surface === 'portal' && !e.userFacing ? 'Something went wrong. Try again in a moment.' : e.message);
    }
  });

// Portal (customers and anonymous users; answers come from Forge SQL only)
define('portal.check', (p, c) => portalCheck({ domain: p.domain, actingFor: p.actingFor, accountId: c.accountId }), 'portal');
define('portal.context', (_p, c) => portalContext({ accountId: c.accountId }), 'portal');
define('portal.detail', (p, c, req) => portalDetail({ issueKey: p.issueKey ?? req.context.extension?.request?.key ?? req.context.extension?.issue?.key, accountId: c.accountId }), 'portal');
define('mdf.submit', (p, c) => admin.mdfSubmit({ ...p, accountId: c.accountId }), 'portal');

// Agents
define('index.status', () => admin.indexStatus(), 'agent');
define('index.refreshPage', async (p, c) => {
  const me = await currentUser().catch(() => null);
  return admin.indexRefreshPage({ cursor: p.cursor ?? null, full: p.full === true, accountId: c.accountId, displayName: me?.displayName ?? null });
}, 'agent');
// The issue panel acts only on the issue it is rendered on, never on a key from the payload.
const panelIssue = (req) => {
  const key = req.context.extension?.issue?.key;
  if (!key || req.context.moduleKey !== 'issue-check') throw new Error('Open this from the registration issue');
  return key;
};
define('issue.check', (_p, c, req) => issueCheck({ issueKey: panelIssue(req), accountId: c.accountId, cloudId: c.cloudId }), 'agent');
define('issue.decide', (p, c, req) => decideRegistration({ issueKey: panelIssue(req), decision: p.decision, reason: p.reason, accountId: c.accountId }), 'agent');
define('issue.extend', (p, c, req) => extendWindow({ issueKey: panelIssue(req), reason: p.reason, accountId: c.accountId }), 'agent');
define('ledger.recompute', (_p, c) => recomputeCredits({ accountId: c.accountId }), 'agent');
define('ledger.get', (p) => ledgerGet({ period: p.period }), 'agent');
define('ledger.replay', (p) => ledgerReplay({ period: p.period }), 'agent');
define('ledger.scorecard', () => scorecard(), 'agent');
define('export.payout', (p) => exportPayout({ period: p.period }), 'agent');
define('export.attribution', (p) => exportAttribution({ period: p.period }), 'agent');

// Programme admin
define('admin.getRules', () => admin.getRules(), 'admin');
define('admin.saveRules', (p, c) => admin.saveRules({ rules: p.rules ?? p, accountId: c.accountId }), 'admin');
define('admin.partners.list', () => admin.partnersList(), 'admin');
define('admin.partners.save', (p, c) => admin.partnersSave({ partners: p.partners, accountId: c.accountId }), 'admin');
define('admin.setup', (_p, c) => admin.setupRequestType({ accountId: c.accountId }), 'admin');
define('admin.loadDemo', (_p, c) => admin.loadDemo({ accountId: c.accountId }), 'admin');
define('admin.simulateClose', (p, c) => admin.simulateClose({ dealId: p.dealId, won: p.won, accountId: c.accountId }), 'admin');
define('admin.connectorStatus', () => admin.connectorStatus(), 'admin');
define('admin.graphStatus', (_p, c) => admin.graphStatus({ accountId: c.accountId, cloudId: c.cloudId }), 'admin');
define('admin.verdictTable', () => admin.verdictTable(), 'admin');
define('admin.partnerView', () => admin.partnerView(), 'admin');
define('admin.push', (_p, c) => admin.pushSettings({ accountId: c.accountId }), 'admin');
define('admin.push.rotate', (_p, c) => admin.rotatePushSecret({ accountId: c.accountId }), 'admin');
define('admin.importCsv', (p, c) => admin.importCsv({ csv: p.csv, accountId: c.accountId }), 'admin');
define('admin.benchmark', (p, c) => admin.benchmark({ action: p.action, count: p.count, accountId: c.accountId }), 'admin');
define('admin.mdf.list', () => admin.mdfList(), 'admin');
define('admin.mdf.decide', (p, c) => admin.mdfDecide({ claimKey: p.claimKey, status: p.status, accountId: c.accountId }), 'admin');
define('admin.mdf.budget', (p, c) => admin.mdfBudget({ ...p, accountId: c.accountId }), 'admin');
define('admin.overlaps.upload', (p, c) => admin.overlapsUpload({ partnerId: p.partnerId, rows: p.rows, accountId: c.accountId }), 'admin');

export const resolverHandler = resolver.getDefinitions();
export { resolverHandler as resolver };

// Schema: queued on install and upgrade, retried hourly; each run applies only pending operations.
const migrationQueue = new Queue({ key: 'batsy-migrations' });
export async function enqueueMigration() {
  await migrationQueue.push({ body: { at: Date.now() } });
}

export async function runMigration() {
  const deadline = Date.now() + 60000;
  let lastError;
  while (Date.now() < deadline) {
    try {
      const applied = await migrations.run();
      console.log('[migration] applied:', applied);
      return;
    } catch (e) {
      lastError = e;
      console.log('[migration] retrying:', e.message);
      await new Promise((r) => setTimeout(r, 2000));
    }
  }
  throw lastError;
}

// A portal request was created: turn it into a registration if it carries the panel's data.
export async function onRequestCreated(event) {
  const key = event?.issue?.key;
  if (!key) return;
  try {
    const reg = await intake(key);
    if (reg) console.log(`[intake] ${key}: ${reg.verdict} → ${reg.status}`);
  } catch (e) {
    console.log(`[intake] ${key} failed:`, e.message);
  }
}

export async function windowExpiry() {
  const res = await expireWindows();
  if (res.reminded || res.expired) console.log('[windows]', res);
}

export async function crmPush(request) {
  return { outputKey: await admin.handlePush(request) };
}
