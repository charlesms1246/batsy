// In-memory stand-ins for the SQL repo and the Jira client, shared by the service tests.
export function fakeRepo(init = {}) {
  const s = {
    rules: { windowDays: 90, sourcedRate: 0.1, influencedRate: 0.05, refreshLimitMinutes: 15, staleLimitDays: 7, decisionDays: 3, reminderDays: [14, 3], extensionDays: 30, autoAccept: true, expansionRule: 'review' },
    regs: new Map(), credits: [], accounts: {}, feed: {}, partners: [], audit: [], state: {}, meta: null, calls: [],
    ...init,
  };
  const repo = {
    s,
    getRules: async () => s.rules,
    getIndexMeta: async () => s.meta,
    accountFor: async (d) => s.accounts[d] ?? null,
    listDeals: async () => Object.entries(s.accounts).flatMap(([dom, a]) => (a?.deals ?? []).map((d) => ({ ...d, domain: d.domain ?? dom }))),
    getRegistration: async (k) => s.regs.get(k) ?? null,
    updateRegistration: async (k, patch, o = {}) => { const r = s.regs.get(k); if (!r || (o.onlyIfStatus && r.status !== o.onlyIfStatus)) return false; Object.assign(r, patch); return true; },
    listRegistrations: async ({ status } = {}) => {
      const want = status == null ? null : [].concat(status);
      return [...s.regs.values()].filter((r) => !want || want.includes(r.status));
    },
    feedAmounts: async (ids) => Object.fromEntries(ids.filter((id) => s.feed[id]).map((id) => [id, s.feed[id]])),
    insertCredit: async (line, dealRead) => {
      // Mirrors uq_credit (reg_key, deal_id, reversal_of, generation); originals store reversal_of 0.
      const key = (c) => [c.regKey, c.dealId, c.reversalOf ?? 0, c.generation ?? 0].join('|');
      if (s.credits.some((c) => key(c) === key(line))) return false;
      s.credits.push({ ...line, id: s.credits.length + 1, dealRead, reversalOf: line.reversalOf ?? null });
      return true;
    },
    listCredits: async ({ period, partnerId } = {}) => s.credits.filter((c) => (!period || c.period === period) && (!partnerId || c.partnerId === partnerId)),
    audit: async (row) => { s.audit.push(row); },
    partnersById: async () => Object.fromEntries(s.partners.map((p) => [p.id, p])),
    listPartners: async () => s.partners,
    getState: async (k) => s.state[k] ?? null,
    setState: async (k, v) => { s.state[k] = v; },
    startIndexRun: async (id) => { s.calls.push(['start', id]); s.meta = { ...s.meta, runId: id }; },
    writeIndexPage: async (rows, id) => { s.calls.push(['write', rows.length, id]); },
    recordIndexPage: async (ms) => { s.calls.push(['page', ms]); },
    pruneIndex: async (id) => { s.calls.push(['prune', id]); },
    finishIndexRun: async (x) => { s.calls.push(['finish', x]); },
    getIndexMetaCalls: 0,
    listAccounts: async () => Object.values(s.accounts).map((a) => ({ domain: a.domain, name: a.name })),
    feedAmountsCalls: 0,
    upsertDeal: async (d) => { s.calls.push(['upsertDeal', d.dealId]); },
    recordFeedDeals: async (deals) => { s.calls.push(['feed', deals.map((d) => d.dealId)]); },
  };
  return repo;
}

export const fakeJira = (staff = ['ae-1']) => ({
  isStaff: async (id) => staff.includes(id),
  addComment: async () => {},
});
