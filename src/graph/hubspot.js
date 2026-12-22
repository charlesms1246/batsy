import { normaliseDomain } from '../core/domain.js';
import { accountObject, dealObject } from './objects.js';
import { writeObjects } from './ingest.js';
import { pushCrmChange } from './push.js';

// A missing or blank amount stays unknown (null), never 0: 0 would be paid out as a real amount.
const num = (v) => (v == null || String(v).trim() === '' || !Number.isFinite(Number(v)) ? null : Number(v));

const STAGES = {
  closedwon: 'Closed Won', closedlost: 'Closed Lost', appointmentscheduled: 'Qualification',
  qualifiedtobuy: 'Qualification', presentationscheduled: 'Proposal', decisionmakerboughtin: 'Negotiation',
  contractsent: 'Negotiation',
};

// HubSpot workflow webhooks send either flat properties or {properties: {name: {value}}}.
const prop = (body, k) => {
  const v = body?.properties?.[k] ?? body?.object?.properties?.[k] ?? body?.[k];
  return v && typeof v === 'object' && 'value' in v ? v.value : v;
};

const iso = (v) => {
  if (v == null || v === '') return null;
  const t = /^\d+$/.test(String(v)) ? Number(v) : Date.parse(v);
  return Number.isFinite(t) ? new Date(t).toISOString() : null;
};

// HubSpot deal webhook body -> the CRM change payload used by pushCrmChange, or an error.
export function hubspotToPayload(body, now = Date.now) {
  const id = prop(body, 'hs_object_id') ?? body?.objectId ?? body?.object?.objectId;
  const name = prop(body, 'dealname');
  const rawStage = String(prop(body, 'dealstage') ?? '');
  const domain = normaliseDomain(String(prop(body, 'company_domain') ?? prop(body, 'domain') ?? ''));
  if (!id || !name || !rawStage) return { ok: false, error: 'deal id, dealname and dealstage are required' };
  if (!domain.ok) return { ok: false, error: `company domain: ${domain.reason}` };
  const stage = STAGES[rawStage.toLowerCase()] ?? rawStage;
  const created = iso(prop(body, 'createdate')) ?? new Date(now()).toISOString();
  return {
    ok: true,
    payload: {
      dealId: `hs-${id}`, name, domain: domain.domain, accountName: prop(body, 'company_name') ?? domain.domain,
      stage, isClosed: /^closed/i.test(stage), isWon: /won/i.test(stage), closedAt: iso(prop(body, 'closedate')),
      amount: num(prop(body, 'amount')), currency: prop(body, 'deal_currency_code') ?? null,
      partnerId: prop(body, 'partner') || null, ownerAccountIds: null, createdAt: created,
    },
  };
}

// One push: the account (so the customer exists) and the deal.
export async function pushHubspot(body, deps = {}) {
  const m = hubspotToPayload(body, deps.now);
  if (!m.ok) return m;
  const { write = writeObjects, now = Date.now } = deps;
  const p = m.payload;
  const id = deps.connectionId;
  const acct = accountObject({ domain: p.domain, name: p.accountName, createdAt: p.createdAt, accountType: 'Prospect', industry: null }, now());
  if (id) await write(id, [acct]);
  return pushCrmChange(p, deps);
}

// Minimal RFC 4180 reader: quoted fields, doubled quotes, CRLF or LF.
export function parseCsv(text) {
  const rows = [];
  let row = [];
  let f = '';
  let q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) {
      if (ch === '"' && text[i + 1] === '"') { f += '"'; i++; }
      else if (ch === '"') q = false;
      else f += ch;
    } else if (ch === '"') q = true;
    else if (ch === ',') { row.push(f); f = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(f); f = '';
      if (row.some((x) => x !== '')) rows.push(row);
      row = [];
    } else f += ch;
  }
  row.push(f);
  if (row.some((x) => x !== '')) rows.push(row);
  return rows;
}

const HEADERS = ['Account Name', 'Domain', 'Account Type', 'Deal Id', 'Deal Name', 'Stage', 'Amount', 'Currency', 'Partner Id', 'Close Date'];

// CSV text -> Customer org and Deal objects. Rows with problems are reported, not written.
export function csvToObjects(text, now = Date.now) {
  const [head, ...body] = parseCsv(text);
  const idx = Object.fromEntries(HEADERS.map((h) => [h, (head ?? []).findIndex((x) => x.trim().toLowerCase() === h.toLowerCase())]));
  const missing = HEADERS.filter((h) => ['Account Name', 'Domain', 'Deal Id', 'Deal Name', 'Stage'].includes(h) && idx[h] < 0);
  if (missing.length) return { objects: [], errors: [{ row: 1, error: `missing columns: ${missing.join(', ')}` }], accounts: 0, deals: 0, dealRows: [] };
  const at = new Date(now()).toISOString();
  const get = (r, h) => (idx[h] >= 0 ? (r[idx[h]] ?? '').trim() : '');
  const accounts = new Map();
  const deals = [];
  const errors = [];
  body.forEach((r, i) => {
    const row = i + 2;
    const d = normaliseDomain(get(r, 'Domain'));
    if (!d.ok) return errors.push({ row, error: `domain: ${d.reason}` });
    if (!get(r, 'Deal Id') || !get(r, 'Deal Name') || !get(r, 'Stage')) return errors.push({ row, error: 'deal id, name and stage are required' });
    const stage = get(r, 'Stage');
    const closed = /^closed/i.test(stage);
    const type = get(r, 'Account Type') || 'Prospect';
    accounts.set(d.domain, { domain: d.domain, name: get(r, 'Account Name') || d.domain, createdAt: at, accountType: type, industry: null });
    deals.push({
      dealId: get(r, 'Deal Id'), name: get(r, 'Deal Name'), domain: d.domain, accountName: get(r, 'Account Name') || d.domain, stage,
      isClosed: closed, isWon: /won/i.test(stage), closedAt: closed ? iso(get(r, 'Close Date')) ?? at : null,
      amount: num(get(r, 'Amount')), currency: get(r, 'Currency') || 'USD',
      partnerId: get(r, 'Partner Id') || null, ownerAccountIds: [], createdAt: at, lastUpdatedAt: at,
    });
  });
  const seq = now();
  return {
    objects: [...[...accounts.values()].map((a) => accountObject(a, seq)), ...deals.map((x) => dealObject(x, seq))],
    errors, accounts: accounts.size, deals: deals.length, dealRows: deals,
  };
}

// Bounds a single import so one upload cannot exhaust the function's time or memory.
export const MAX_CSV_BYTES = 1_000_000;
export const MAX_CSV_ROWS = 5000;


export async function importCsv(text, { connectionId, write = writeObjects, now } = {}) {
  if (String(text).length > MAX_CSV_BYTES) return { ok: false, error: `CSV is larger than ${MAX_CSV_BYTES} bytes`, accepted: 0, rejected: 0 };
  if (String(text).split('\n').length > MAX_CSV_ROWS + 1) return { ok: false, error: `CSV has more than ${MAX_CSV_ROWS} rows`, accepted: 0, rejected: 0 };
  const r = csvToObjects(text, now);
  const res = r.objects.length ? await write(connectionId, r.objects) : { accepted: 0, rejected: [] };
  const rows = r.dealRows.map((d) => ({
    dealId: d.dealId, name: d.name, domain: d.domain, accountName: d.accountName, stage: d.stage, isClosed: d.isClosed,
    isWon: d.isWon, closedAt: d.closedAt, amount: d.amount, currency: d.currency, ownerAccountIds: [], partnerId: d.partnerId,
    url: dealObject(d, 1).url, lastUpdatedAt: d.lastUpdatedAt,
  }));
  return { ok: res.rejected.length === 0, rows, accounts: r.accounts, deals: r.deals, errors: r.errors, accepted: res.accepted, rejected: res.rejected.length };
}
