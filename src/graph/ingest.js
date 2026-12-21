import { graph } from '@forge/teamwork-graph';

const BATCH = 100;

// Writes objects in batches of 100 and reports per-object rejections, which
// setObjects returns even when the call itself succeeds.
export async function writeObjects(connectionId, objects, client = graph) {
  let accepted = 0;
  const rejected = [];
  for (let i = 0; i < objects.length; i += BATCH) {
    const res = await client.setObjects({ connectionId, objects: objects.slice(i, i + BATCH) });
    if (!res.success) {
      rejected.push({ error: res.error || 'setObjects failed' });
      continue;
    }
    accepted += res.results?.accepted?.length ?? 0;
    rejected.push(...(res.results?.rejected ?? []));
  }
  if (rejected.length) console.error('[graph] setObjects rejected', JSON.stringify(rejected).slice(0, 2000));
  return { accepted, rejected };
}
