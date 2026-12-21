import { dealObject } from './objects.js';
import { writeObjects } from './ingest.js';
import { buildDemo } from './demoSources.js';

const REQUIRED = ['dealId', 'name', 'accountName', 'stage', 'createdAt'];

// Turns a CRM change (stage move or close) into one Deal object and writes it.
// The static web trigger and the in-app button both come through here.
export async function handlePush(payload, { connectionId, write = writeObjects, now = Date.now }) {
  const missing = REQUIRED.filter((k) => !payload?.[k]);
  if (missing.length) return { ok: false, error: `missing ${missing.join(', ')}` };
  const closing = payload.isClosed || /^closed/i.test(payload.stage);
  const deal = {
    currency: 'USD', ownerAccountIds: [], partnerId: null, amount: 0, ...payload,
    isClosed: !!closing,
    isWon: closing ? payload.isWon ?? /won/i.test(payload.stage) : false,
    closedAt: closing ? payload.closedAt || new Date(now()).toISOString() : null,
    lastUpdatedAt: new Date(now()).toISOString(),
  };
  const res = await write(connectionId, [dealObject(deal, now())]);
  return { ok: res.rejected.length === 0, deal, accepted: res.accepted, rejected: res.rejected };
}

// "Simulate CRM close" for a demo deal: builds the CRM-side payload and pushes it.
export function simulateClose({ dealId, won, connectionId, ownerAccountId, ...deps }) {
  const deal = buildDemo({ ownerAccountId }).deals.find((d) => d.dealId === dealId);
  if (!deal) return Promise.resolve({ ok: false, error: `unknown deal ${dealId}` });
  const stage = won ? 'Closed Won' : 'Closed Lost';
  return handlePush({ ...deal, stage, isClosed: true, isWon: !!won, closedAt: null }, { connectionId, ...deps });
}
