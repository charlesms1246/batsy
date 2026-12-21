import { mdfProofObject } from './objects.js';
import { writeObjects } from './ingest.js';
import { getConnection } from './state.js';

// E2: store the proof for a marketing-fund claim as a Document the team can find in search.
export async function writeMdfProof({ claimKey, partnerId, activity, proofText }, { connectionId, write = writeObjects, now = Date.now, store } = {}) {
  if (!claimKey || !partnerId) return { ok: false, error: 'claimKey and partnerId are required' };
  const id = connectionId ?? (await getConnection(store))?.connectionId;
  if (!id) return { ok: false, error: 'not connected' };
  const at = new Date(now()).toISOString();
  const obj = mdfProofObject({ claimKey, partnerId, activity: activity ?? 'activity', proofText, at }, now());
  const res = await write(id, [obj]);
  return { ok: res.rejected.length === 0, documentId: obj.id, rejected: res.rejected };
}
