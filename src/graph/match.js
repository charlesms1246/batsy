// E3: spot a partner registering a customer under a slightly different name or domain.
const NOISE = new Set(['inc', 'incorporated', 'ltd', 'limited', 'corp', 'corporation', 'co', 'gmbh', 'llc', 'plc', 'ag', 'sa', 'the', 'and']);

export function nameTokens(name) {
  return new Set(
    String(name ?? '')
      .toLowerCase()
      .replace(/&/g, ' ')
      .replace(/[^\p{L}\p{N}]+/gu, ' ')
      .split(' ')
      .filter((t) => t && !NOISE.has(t)),
  );
}

function jaccard(a, b) {
  if (!a.size || !b.size) return 0;
  let n = 0;
  for (const t of a) if (b.has(t)) n++;
  return n / (a.size + b.size - n);
}

// accounts: [{domain, name}]. Returns up to 3 near matches, best first, never the exact domain.
export function possibleMatches({ customerName, domain }, accounts, threshold = 0.5) {
  const mine = nameTokens(customerName);
  return accounts
    .filter((a) => a.domain !== domain)
    .map((a) => ({ domain: a.domain, name: a.name, score: Math.round(jaccard(mine, nameTokens(a.name)) * 100) / 100 }))
    .filter((m) => m.score >= threshold)
    .sort((x, y) => y.score - x.score || x.domain.localeCompare(y.domain))
    .slice(0, 3);
}
