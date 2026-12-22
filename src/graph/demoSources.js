import { accountObject, dealObject, conversationObject, messageObject, documentObject } from './objects.js';
import { writeObjects } from './ingest.js';
import { getConnection } from './state.js';

const BASE = Date.parse('2026-06-01T09:00:00Z');
const DAY = 86400000;
const at = (days) => new Date(BASE + days * DAY).toISOString();

const CUSTOMERS = new Set(['initech.com', 'hooli.com', 'cyberdyne.ai', 'black-mesa.org', 'nakatomi.co.jp']);

const ACCOUNTS = [
  ['acme.com', 'Acme Corporation'], ['globex.com', 'Globex Corporation'], ['initech.com', 'Initech'],
  ['umbrella.io', 'Umbrella Systems'], ['hooli.com', 'Hooli'], ['wayne-enterprises.com', 'Wayne Enterprises'],
  ['stark-industries.com', 'Stark Industries'], ['wonka.com', 'Wonka Industries'], ['soylent.co.uk', 'Soylent UK'],
  ['cyberdyne.ai', 'Cyberdyne Systems'], ['tyrell.com', 'Tyrell Corporation'], ['massive-dynamic.com', 'Massive Dynamic'],
  ['vandelay.com', 'Vandelay Industries'], ['pied-piper.com', 'Pied Piper'], ['aperture-science.com', 'Aperture Science'],
  ['black-mesa.org', 'Black Mesa'], ['oscorp.com', 'Oscorp'], ['gringotts.co.uk', 'Gringotts Bank'],
  ['dunder-mifflin.com', 'Dunder Mifflin'], ['prestige-worldwide.com', 'Prestige Worldwide'], ['nakatomi.co.jp', 'Nakatomi Trading'],
  ['monsters-inc.com', 'Monsters Inc'], ['los-pollos.com', 'Los Pollos'], ['bluth-company.com', 'Bluth Company'],
  ['sterling-cooper.com', 'Sterling Cooper'],
];

// [account index, stage, partner, amount]. Index 1 is globex: open, no partner.
// Indexes 2, 4, 9, 15, 20 are customers; initech (2) has only a closed deal.
const DEALS = [
  [0, 'Negotiation', null, 48000], [1, 'Proposal', null, 72000], [2, 'Closed Won', null, 31000],
  [3, 'Qualification', 'partner-a', 25000], [4, 'Closed Won', 'partner-b', 96000], [5, 'Proposal', null, 54000],
  [6, 'Negotiation', 'partner-b', 120000], [7, 'Closed Lost', null, 18000], [8, 'Prospecting', null, 22000],
  [9, 'Closed Won', 'partner-a', 64000], [10, 'Qualification', null, 37000], [11, 'Proposal', null, 41000],
  [12, 'Closed Lost', null, 15000], [13, 'Negotiation', null, 88000], [14, 'Prospecting', null, 29000],
  [15, 'Closed Won', null, 52000], [16, 'Proposal', null, 61000], [17, 'Qualification', null, 33000],
  [18, 'Negotiation', 'partner-a', 45000], [19, 'Prospecting', null, 19000], [20, 'Closed Won', null, 77000],
  [21, 'Proposal', null, 26000], [22, 'Qualification', null, 21000], [23, 'Closed Lost', null, 17000],
  [24, 'Negotiation', null, 58000], [0, 'Prospecting', null, 12000], [5, 'Closed Won', null, 34000],
  [8, 'Closed Lost', null, 9000], [10, 'Proposal', null, 27000], [11, 'Closed Won', null, 39000],
  [13, 'Qualification', null, 23000], [14, 'Closed Lost', null, 14000], [16, 'Negotiation', null, 66000],
  [17, 'Prospecting', null, 16000], [19, 'Proposal', null, 24000], [21, 'Qualification', null, 20000],
  [22, 'Closed Won', null, 28000], [23, 'Prospecting', null, 11000], [24, 'Closed Won', null, 47000],
  [3, 'Closed Won', null, 36000],
];

export const PARTNERS = [
  { id: 'partner-a', name: 'Partner A (demo)', domain: 'partner-a.example' },
  { id: 'partner-b', name: 'Partner B (demo)', domain: 'partner-b.example' },
];

// Partner A registered globex.com before Partner B did.
export const EARLIER_REGISTRATION = { partnerId: 'partner-a', domain: 'globex.com', registeredAt: '2026-05-20T10:00:00Z' };

const THREADS = [
  'Partner A shared the intro to Globex, tracking it in {key}.',
  'Customer confirmed budget on the call, see {key}.',
  'Legal asked about the data residency clause, noted on {key}.',
  'Following up on {key}: the champion is on leave until Monday.',
  'Can we confirm the co-sell split for {key} before the quarter ends?',
];

const AGREEMENTS = [
  { id: 'agr-partner-a', partnerId: 'partner-a', title: 'Partner Agreement, Partner A (demo)', signedAt: '2026-03-04T12:00:00Z' },
  { id: 'agr-partner-b', partnerId: 'partner-b', title: 'Partner Agreement, Partner B (demo)', signedAt: '2026-04-15T12:00:00Z' },
];

const CONVERSATION = { id: 'conv-shared-1', name: 'Shared channel with Partner A', createdAt: at(0) };

export const dealId = (i) => `DL-${String(i + 1).padStart(4, '0')}`;

export function buildDemo({ ownerAccountId, issueKey = 'REG-1' }) {
  const accounts = ACCOUNTS.map(([domain, name], i) => ({
    domain, name, createdAt: at(i), industry: i % 2 ? 'Software' : 'Manufacturing',
    accountType: CUSTOMERS.has(domain) ? 'Customer' : 'Prospect',
  }));
  const deals = DEALS.map(([a, stage, partnerId, amount], i) => {
    const isClosed = stage.startsWith('Closed');
    return {
      dealId: dealId(i), name: `${accounts[a].name} ${stage === 'Prospecting' ? 'new logo' : 'expansion'}`,
      domain: accounts[a].domain, accountName: accounts[a].name, stage, isClosed,
      isWon: stage === 'Closed Won', closedAt: isClosed ? at(60 + i) : null,
      amount, currency: 'USD', ownerAccountIds: [ownerAccountId], partnerId,
      createdAt: at(10 + i), lastUpdatedAt: at(40 + i),
    };
  });
  const messages = THREADS.map((t, i) => ({
    id: `msg-${i + 1}`, conversationId: CONVERSATION.id, issueKey, text: t.replace('{key}', issueKey), createdAt: at(80 + i),
  }));
  return { accounts, deals, partners: PARTNERS, earlierRegistration: EARLIER_REGISTRATION, conversation: CONVERSATION, messages, agreements: AGREEMENTS };
}

export function demoObjects(demo, seq = 1) {
  return [
    ...demo.accounts.map((a) => accountObject(a, seq)),
    ...demo.deals.map((d) => dealObject(d, seq)),
    conversationObject(demo.conversation, seq),
    ...demo.messages.map((m) => messageObject(m, seq)),
    ...demo.agreements.map((a) => documentObject(a, seq)),
  ];
}

// The deterministic data set, for seeding SQL (partners, the earlier registration) and for tests.
export function demoSeed({ installerAccountId = null } = {}) {
  const d = buildDemo({ ownerAccountId: installerAccountId });
  return {
    partners: d.partners, registrations: [d.earlierRegistration], accounts: d.accounts,
    deals: d.deals, messages: d.messages, agreements: d.agreements,
  };
}

// Same ids and same sequence number on every run, so a second click rewrites identical
// objects. Raise DEMO_SEQ whenever the demo payload changes, or the graph keeps the old copy.
// 2: deal descriptions carry acct:<domain>. 3: and owner:<accountId>.
export const DEMO_SEQ = 3;
export async function loadDemoSources({ installerAccountId, connectionId, issueKey, seq = DEMO_SEQ }, { write = writeObjects, store } = {}) {
  const id = connectionId ?? (await getConnection(store))?.connectionId;
  if (!id) return { error: 'not connected' };
  const demo = buildDemo({ ownerAccountId: installerAccountId, issueKey });
  const result = await write(id, demoObjects(demo, seq));
  return {
    accounts: demo.accounts.length, deals: demo.deals.length, partners: demo.partners.length,
    earlierRegistrations: 1, messages: demo.messages.length, agreements: demo.agreements.length,
    accepted: result.accepted, rejected: result.rejected.length,
  };
}

// The demo accounts and deals in the SQL index row shape, for when the graph cannot be read back.
export function demoIndexRows(seed) {
  return seed.accounts.map((a) => ({
    domain: a.domain, accountId: `acct:${a.domain}`, accountName: a.name, accountType: a.accountType, status: null,
    isCustomer: a.accountType === 'Customer',
    deals: seed.deals.filter((d) => d.domain === a.domain).map((d) => ({
      dealId: d.dealId, name: d.name, accountName: d.accountName, stage: d.stage, isClosed: d.isClosed, isWon: d.isWon,
      closedAt: d.closedAt, amount: d.amount, currency: d.currency, ownerAccountIds: d.ownerAccountIds.filter(Boolean),
      partnerId: d.partnerId, url: dealObject(d, 1).url, lastUpdatedAt: d.lastUpdatedAt, amountSource: 'feed',
    })),
  }));
}
