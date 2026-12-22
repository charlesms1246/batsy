export const DEFAULT_RULES = Object.freeze({
  windowDays: 90,
  autoAccept: true,
  expansionRule: 'review', // accept | reject | review
  sourcedRate: 0.1,
  influencedRate: 0.05,
  refreshLimitMinutes: 15,
  staleLimitDays: 7,
  decisionDays: 3,
  reminderDays: [14, 3],
  extensionDays: 30,
});

const EXPANSION = ['accept', 'reject', 'review'];

// Accepts a partial rules object from the admin page and returns a complete, checked one.
export function validateRules(input) {
  const r = { ...DEFAULT_RULES, ...input };
  const errors = [];
  const intIn = (k, lo, hi) => {
    r[k] = Number(r[k]);
    if (!Number.isInteger(r[k]) || r[k] < lo || r[k] > hi) errors.push(`${k} must be a whole number from ${lo} to ${hi}`);
  };
  const rate = (k) => {
    r[k] = Number(r[k]);
    if (!(r[k] >= 0 && r[k] <= 1)) errors.push(`${k} must be between 0% and 100%`);
  };
  intIn('windowDays', 1, 730);
  intIn('refreshLimitMinutes', 1, 1440);
  intIn('staleLimitDays', 1, 90);
  intIn('decisionDays', 1, 30);
  intIn('extensionDays', 1, 365);
  rate('sourcedRate');
  rate('influencedRate');
  r.autoAccept = r.autoAccept === true || r.autoAccept === 'true';
  if (!EXPANSION.includes(r.expansionRule)) errors.push(`expansionRule must be one of ${EXPANSION.join(', ')}`);
  if (!Array.isArray(r.reminderDays) || !r.reminderDays.every((d) => Number.isInteger(d) && d > 0)) {
    errors.push('reminderDays must be a list of whole days');
  }
  if (errors.length) throw new Error(errors.join('; '));
  return r;
}

export function protectedUntil(acceptedAt, windowDays) {
  return new Date(new Date(acceptedAt).getTime() + windowDays * 86400000).toISOString();
}

// Index freshness against the programme's limits.
export function freshness(refreshedAt, rules, now = new Date()) {
  if (!refreshedAt) return { ageMinutes: null, needsRefresh: true, stale: true };
  const ageMinutes = Math.floor((now.getTime() - new Date(refreshedAt).getTime()) / 60000);
  return {
    ageMinutes,
    needsRefresh: ageMinutes >= rules.refreshLimitMinutes,
    stale: ageMinutes >= rules.staleLimitDays * 1440,
  };
}
