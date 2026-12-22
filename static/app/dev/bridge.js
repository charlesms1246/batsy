// Dev-only stand-in for @forge/bridge. Pick a screen with ?m=create|detail|issue|ledger|admin
const TYPES = {
  create: 'jiraServiceManagement:portalRequestCreatePropertyPanel',
  detail: 'jiraServiceManagement:portalRequestDetailPanel',
  issue: 'jira:issuePanel', ledger: 'jira:projectPage', admin: 'jira:adminPage',
};
const q = new URLSearchParams(location.search);
const m = q.get('m') || 'create';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const now = Date.now();
let refreshed = now - 40 * 60000;
const status = () => ({ refreshedAt: new Date(refreshed).toISOString(), refreshedBy: 'Judge Agent', ageMinutes: Math.round((Date.now() - refreshed) / 60000), needsRefresh: Date.now() - refreshed > 15 * 60000, stale: false, deals: 40, accounts: 25 });
const owner = { name: 'Ava Judge', isYou: true };
let rules = { windowDays: 90, autoAccept: false, expansionRule: 'review', sourcedRate: 10, influencedRate: 4, refreshLimitMinutes: 15, staleLimitDays: 7, decisionDays: 3 };
let partners = [{ id: 'partner-a', name: 'Northwind Partners', orgId: '10001', agreementLabel: 'Partner Agreement' }, { id: 'partner-b', name: 'Contoso Channel', orgId: '10002', agreementLabel: 'Partner Agreement' }];
let page = 0;

const answers = {
  NO_CONFLICT: 'No conflict found. You can submit this registration.',
  NEEDS_REVIEW: 'This registration needs review. Submit it and we will get back to you.',
  EXISTING_CUSTOMER: 'This looks like an existing customer. Submit for review of an expansion.',
  ALREADY_REGISTERED: 'This customer is already registered. You can still submit; the programme team will decide.',
};
const h = {
  'portal.context': () => ({ canActFor: q.get('agent') !== '0', partners: partners.map(({ id, name }) => ({ id, name })) }),
  'portal.check': ({ domain }) => {
    const d = domain.trim().toLowerCase();
    if (!/^[a-z0-9.-]+\.[a-z]{2,}$/.test(d)) return { valid: false, answerCode: 'INVALID', message: 'Enter a valid company domain, like acme.com.', checkToken: '' };
    const code = d.startsWith('acme') ? 'EXISTING_CUSTOMER' : d.startsWith('dup') ? 'ALREADY_REGISTERED' : d.startsWith('rev') ? 'NEEDS_REVIEW' : 'NO_CONFLICT';
    return { valid: true, answerCode: code, message: answers[code], checkToken: 'tok-' + code };
  },
  'mdf.submit': async () => { await sleep(300); return { claimKey: 'MDF-7' }; },
  'ledger.scorecard': () => ({ partners: [{ partnerId: 'partner-a', name: 'Northwind Partners', registrations: 12, accepted: 8, rejected: 4, won: 3, winRate: 37.5, sourced: 4200, influenced: 800, avgCycleDays: 61 }] }),
  'issue.extend': async () => ({ ok: true, protectedUntil: new Date(now + 120 * 864e5).toISOString() }),
  'admin.mdf.list': () => ({ claims: [{ claimKey: 'MDF-3', partnerName: 'Northwind Partners', activity: 'Webinar', amount: 1500, currency: 'USD', proofText: 'Invoice 221', status: 'submitted' }], budgets: [{ partnerName: 'Northwind Partners', period: '2027-Q1', budget: 10000, approved: 0 }] }),
  'admin.mdf.decide': () => ({ ok: true }), 'admin.mdf.budget': () => ({ ok: true }), 'admin.overlaps.upload': () => ({ ok: true }),
  'portal.detail': () => ({ mdf: { budget: 10000, period: '2027-Q1', claims: [{ claimKey: 'MDF-3', activity: 'Webinar', amount: 1500, currency: 'USD', status: 'approved' }, { claimKey: 'MDF-4', activity: 'Trade show booth', amount: 4000, currency: 'USD', status: 'submitted' }] }, status: 'Accepted and protected', reason: 'Accepted: you are registered as the sourcing partner.', decision: 'sourced', daysLeft: 62, windowDays: 90, protectedUntil: new Date(now + 62 * 864e5).toISOString(), creditLines: [{ period: '2027-Q1', kind: 'sourced', status: 'Recorded' }] }),
  'index.status': status,
  'index.refreshPage': async ({ cursor }) => { await sleep(500); const p = ++page; if (p >= 2) { page = 0; refreshed = Date.now(); } return { cursor: p, done: p >= 2, processed: p * 20, total: 40 }; },
  'ledger.recompute': async () => { await sleep(300); return { ok: true }; },
  'ledger.get': ({ period }) => ({ queue: { pending: 3, waitingOnAe: 1, partnerConflicts: 0, protected: 5, expiringIn14Days: 1, creditLines: 3 }, periods: ['2027-Q1', '2026-Q4'],
    credits: [{ period: '2027-Q1', partner: 'a', partnerName: 'Northwind Partners', sourced: 4200, influenced: 800, total: 5000, currency: 'USD', lines: 2 }, { period: '2027-Q1', partner: 'b', partnerName: 'Contoso Channel', sourced: 0, influenced: 1500, total: 1500, currency: 'USD', lines: 1 }, { period: '2026-Q4', partner: 'a', partnerName: 'Northwind Partners', sourced: 2500, influenced: 0, total: 2500, currency: 'USD' }].filter((r) => !period || r.period === period),
    lines: [{ id: 1, regKey: 'REG-4', partnerName: 'Northwind Partners', dealId: 'd1', closeDate: '2027-01-20', amount: 42000, currency: 'USD', creditType: 'sourced', rate: 0.1, credit: 4200, period: '2027-Q1', amountSource: 'graph' }, { id: 2, regKey: 'REG-9', partnerName: 'Contoso Channel', dealId: 'd2', closeDate: '2027-02-01', amount: 30000, currency: 'USD', creditType: 'influenced', rate: 0.05, credit: 1500, period: '2027-Q1', amountSource: 'estimate' }],
    totals: {}, freshness: {} }),
  'export.payout': () => ({ filename: 'payout-2027-Q1.csv', csv: 'partner,amount\nnorthwind,5000\n' }),
  'export.attribution': () => ({ filename: 'attribution-2027-Q1.csv', csv: 'opportunity,partner\n006x,northwind\n' }),
  'ledger.replay': async () => { await sleep(400); return { period: '2027-Q1', linesChecked: 3, differences: [], differenceCount: 0 }; },
  'issue.check': () => ({
    isRegistration: true, status: q.get('st') || 'pending', partner: { id: 'partner-a', name: 'Northwind Partners' }, customerName: 'Acme Corp', amountBand: '50k–250k', closeQuarter: '2027-Q1', liveVerdict: 'CONFLICT_DEAL', acceptedAt: new Date(now - 60 * 864e5).toISOString(), decisionType: q.get('st') === 'accepted' ? 'sourced' : null, decisionReason: q.get('st') === 'accepted' ? 'No overlap with the AE deal' : null, extended: false, read: { live: q.get('live') !== '0', source: 'Teamwork Graph (read as you)', errors: ['timeout'], indexAgeMinutes: 12 },
    evidence: { calls: { available: true, calls: [{}, {}] }, looms: { available: false, reason: 'no issue id' }, tickets: { available: true, count: 4 }, manager: { available: true, manager: { name: 'Pat Boss' } }, calendar: { available: false, reason: 'needs an accepted registration' } },
    decision: null, protectedUntil: q.get('st') === 'accepted' ? new Date(now + 30 * 864e5).toISOString() : null,
    possibleMatches: [{ domain: 'acme.co.uk', name: 'Acme UK Ltd', score: 0.86 }], overlaps: [{ partnerName: 'Contoso Channel', status: 'customer' }],
    audit: [{ event: 'check', decision: null, actor: 'Judge Agent', at: new Date(now - 3600e3).toISOString(), indexAgeMinutes: 12 }], account: { name: 'Acme Corp', domain: 'acme.com' },
    openDeals: [{ id: 'd1', name: 'Acme platform renewal', stage: 'Negotiation', amount: 120000, owner }, { id: 'd2', name: 'Acme add-on', stage: 'Prospecting', amount: 18000, owner: { name: 'Sam Rep' } }],
    owner, otherRegistrations: [{ key: 'REG-12', partner: 'Northwind Partners', status: 'accepted', at: new Date(now - 20 * 864e5).toISOString() }],
    teams: [{ author: 'Sam Rep', at: new Date(now - 3600e3).toISOString(), text: 'REG-31: Acme asked us about this last week, hold on.' }],
    agreement: { signedAt: '2026-03-04', label: 'Partner Agreement' },
    diff: { changed: true, text: 'Snapshot said CLEAR; a deal has opened since (Acme add-on).' },
  }),
  'issue.decide': async ({ reason }) => { await sleep(300); if (!reason) throw new Error('Reason required'); return { ok: true }; },
  'admin.getRules': () => rules, 'admin.saveRules': (r) => { rules = r; return { ok: true }; },
  'admin.partners.list': () => ({ partners, organizations: [{ id: '10001', name: 'Northwind' }, { id: '10002', name: 'Contoso' }, { id: '10003', name: 'Fabrikam' }] }), 'admin.partners.save': ({ partners: p }) => { partners = p; return { ok: true }; },
  'admin.loadDemo': async () => { await sleep(600); return { message: 'Loaded 25 accounts, 40 deals, 2 partners.' }; },
  'admin.simulateClose': async ({ dealId, won }) => ({ message: `Deal ${dealId} closed ${won ? 'won' : 'lost'}. 1 credit line written.` }),
  'admin.setup': async () => ({ ok: true, message: 'Request type "Register a deal" is ready.' }),
  'admin.push': () => ({ url: 'https://example.atlassian.net/webtrigger/abc', secret: 'f00dbabe'.repeat(6), header: 'x-batsy-secret', formats: ['Deal change JSON', 'CSV'] }), 'admin.push.rotate': () => ({ ok: true }), 'admin.importCsv': async () => ({ ok: true, message: 'Imported 12 objects.' }),
  'admin.benchmark': async ({ action }) => ({ ok: true, last: { rows: 1000, pages: 40, totalMs: 21000, maxMs: 900, measuredAt: new Date().toISOString() } }),
  'admin.connectorStatus': () => ({ connectorName: 'Batsy CRM feed', connectInstruction: 'Atlassian Administration → Apps → Connected apps → Batsy → Connections → Connect.', connected: q.get('conn') !== '0', dealsReadable: q.get('deals') !== '0', salesforceModeBanner: q.get('deals') === '0' && 'Switch the Salesforce connector to Index in Teamwork Graph.' }),
  'admin.graphStatus': () => ({ ownerPath: 'graph', ranAt: new Date().toISOString(), probes: [{ name: 'Accounts by domain', ok: true, rows: 25, ms: 212, detail: '' }, { name: 'Deals', ok: true, rows: 40, ms: 301, detail: '' }, { name: 'Teams messages', ok: false, rows: 0, ms: 120, detail: 'Not connected' }] }),
  'admin.verdictTable': () => ({ combinations: 192, rows: [{ order: 1, verdict: 'INVALID', condition: 'Domain invalid', action: 'Inline error', partnerSees: 'INVALID', combinations: 96 }, { order: 7, verdict: 'CLEAR', condition: 'None of the above', action: 'Partner manager decides', partnerSees: 'NO_CONFLICT', combinations: 4 }] }),
  'admin.partnerView': () => ({ answers: Object.entries(answers).map(([code, message]) => ({ code, message })), decisions: [{ code: 'REJECT_DUPLICATE', message: 'Not accepted: this is a duplicate registration.' }], never: ['Account executive names', 'Amounts'] }),
};

export async function invoke(fn, payload) {
  await sleep(150);
  if (!h[fn]) throw new Error('Unmocked: ' + fn);
  return h[fn](payload || {});
}
export const view = {
  getContext: async () => ({ accountId: 'dev', moduleKey: m, extension: { type: TYPES[m], issue: { key: 'REG-31' }, request: { key: 'REG-31' } } }),
  submit: async (p) => { console.log('view.submit', p); window.__submitted = p; },
  theme: { enable: async () => {} },
};
