import { dealObject } from './objects.js';
import { writeObjects } from './ingest.js';
import { buildDemo } from './demoSources.js';
import { getConnection, getInstaller } from './state.js';
import { dealById } from '../db/repo.js';

const REQUIRED = ['dealId', 'name', 'accountName', 'stage', 'createdAt'];

// Turns a CRM change (stage move or close) into one Deal object, writes it, and
// returns the deal in the same row shape the index uses. The static web trigger and
// the in-app button both come through here.
export async function pushCrmChange(payload, { connectionId, write = writeObjects, now = Date.now, store, lookup = dealById } = {}) {
  // A change usually carries only what changed; the rest comes from the stored deal, so a
  // stage move never blanks the amount, owner or partner (the graph write replaces the object).
  const prior = payload?.dealId ? await Promise.resolve().then(() => lookup(String(payload.dealId))).catch(() => null) : null;
  const known = Object.fromEntries(Object.entries(prior ?? {}).filter(([, v]) => v != null));
  const given = Object.fromEntries(Object.entries(payload ?? {}).filter(([, v]) => v != null));
  payload = { ...known, ...given };
  const missing = REQUIRED.filter((k) => !payload?.[k]);
  if (missing.length) return { ok: false, error: `missing ${missing.join(', ')}` };
  const id = connectionId ?? (await getConnection(store))?.connectionId;
  if (!id) return { ok: false, error: 'not connected' };
  const closing = payload.isClosed || /^closed/i.test(payload.stage);
  const deal = {
    currency: 'USD', ownerAccountIds: [], partnerId: null, amount: null, ...payload,
    isClosed: !!closing,
    isWon: closing ? payload.isWon ?? /won/i.test(payload.stage) : false,
    closedAt: closing ? payload.closedAt || new Date(now()).toISOString() : null,
    lastUpdatedAt: new Date(now()).toISOString(),
  };
  const obj = dealObject(deal, now());
  const res = await write(id, [obj]);
  const row = {
    dealId: deal.dealId, name: deal.name, domain: deal.domain ?? null, accountName: deal.accountName,
    stage: deal.stage, isClosed: deal.isClosed, isWon: deal.isWon, closedAt: deal.closedAt,
    amount: deal.amount, currency: deal.currency, ownerAccountIds: deal.ownerAccountIds,
    partnerId: deal.partnerId, url: obj.url, lastUpdatedAt: deal.lastUpdatedAt,
  };
  return { ok: res.rejected.length === 0, row, accepted: res.accepted, rejected: res.rejected };
}

// "Simulate CRM close" for a demo deal: builds the CRM-side payload and pushes it.
export async function simulateClose({ dealId, won }, { installerAccountId, ...deps } = {}) {
  const owner = installerAccountId ?? (await getInstaller(deps.store))?.accountId;
  const deal = buildDemo({ ownerAccountId: owner }).deals.find((d) => d.dealId === dealId);
  if (!deal) return { ok: false, error: `unknown deal ${dealId}` };
  return pushCrmChange({ ...deal, stage: won ? 'Closed Won' : 'Closed Lost', isClosed: true, isWon: !!won, closedAt: null }, deps);
}
