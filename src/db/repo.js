import { sql } from '@forge/sql';
import { DEFAULT_RULES, validateRules } from '../core/rules.js';

const q = async (text, ...params) => (await sql.prepare(text).bindParams(...params).execute()).rows;
const nowSql = () => toSqlDate(new Date());
export const toSqlDate = (d) => (d == null ? null : new Date(d).toISOString().slice(0, 23).replace('T', ' '));
export const fromSqlDate = (s) => (s == null ? null : new Date(String(s).replace(' ', 'T') + (String(s).endsWith('Z') ? '' : 'Z')).toISOString());
const bool = (v) => v === 1 || v === true || v === '1';
const json = (s, fallback) => {
  try {
    return s == null ? fallback : JSON.parse(s);
  } catch {
    return fallback;
  }
};

// ---------- app state (key/value) ----------
export async function getState(k) {
  const rows = await q('SELECT v FROM app_state WHERE k = ?', k);
  return rows.length ? json(rows[0].v, null) : null;
}
export async function setState(k, v) {
  await q(
    'INSERT INTO app_state (k, v, updated_at) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE v = VALUES(v), updated_at = VALUES(updated_at)',
    k,
    JSON.stringify(v),
    nowSql(),
  );
}

// ---------- rules ----------
export async function getRules() {
  const rows = await q('SELECT rules FROM programme_rules WHERE id = 1');
  return rows.length ? validateRules(json(rows[0].rules, {})) : { ...DEFAULT_RULES };
}
export async function saveRules(input, accountId) {
  const rules = validateRules(input);
  await q(
    'INSERT INTO programme_rules (id, rules, updated_by, updated_at) VALUES (1, ?, ?, ?) ON DUPLICATE KEY UPDATE rules = VALUES(rules), updated_by = VALUES(updated_by), updated_at = VALUES(updated_at)',
    JSON.stringify(rules),
    accountId ?? null,
    nowSql(),
  );
  return rules;
}

// ---------- partners ----------
const partnerRow = (r) => ({ id: r.partner_id, name: r.name, orgId: r.org_id, domain: r.domain, isDemo: bool(r.is_demo) });
export async function listPartners() {
  return (await q('SELECT * FROM partners ORDER BY name')).map(partnerRow);
}
export async function partnersById() {
  return Object.fromEntries((await listPartners()).map((p) => [p.id, p]));
}
export async function partnerByOrgIds(orgIds) {
  if (!orgIds.length) return null;
  const rows = await q(`SELECT * FROM partners WHERE org_id IN (${orgIds.map(() => '?').join(',')}) ORDER BY name`, ...orgIds.map(String));
  return rows.length ? partnerRow(rows[0]) : null;
}
export async function upsertPartner({ id, name, orgId, domain, isDemo }) {
  await q(
    `INSERT INTO partners (partner_id, name, org_id, domain, is_demo, created_at) VALUES (?, ?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE name = VALUES(name), org_id = VALUES(org_id), domain = VALUES(domain), is_demo = VALUES(is_demo)`,
    id,
    name,
    orgId ? String(orgId) : null,
    domain ?? null,
    isDemo ? 1 : 0,
    nowSql(),
  );
}
export async function deletePartner(id) {
  await q('DELETE FROM partners WHERE partner_id = ?', id);
}

// ---------- CRM index ----------
const dealRow = (r) => ({
  dealId: r.deal_id,
  domain: r.domain,
  accountName: r.account_name,
  name: r.name,
  stage: r.stage,
  isClosed: bool(r.is_closed),
  isWon: bool(r.is_won),
  closedAt: fromSqlDate(r.closed_at),
  amount: r.amount == null ? null : Number(r.amount),
  currency: r.currency,
  ownerAccountIds: json(r.owner_account_ids, []),
  partnerId: r.partner_id,
  url: r.url,
  graphId: r.graph_id ?? null,
  amountSource: r.amount_source,
  lastUpdatedAt: fromSqlDate(r.last_updated_at),
});

// rows: [{ domain, accountId, accountName, accountType, status, isCustomer, deals: [...] }]
export async function writeIndexPage(rows, runId, source = 'graph') {
  const at = nowSql();
  for (const a of rows) {
    if (!a.domain) continue;
    await q(
      `INSERT INTO crm_accounts (domain, account_id, name, account_type, status, is_customer, source, refresh_run, refreshed_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE account_id = COALESCE(VALUES(account_id), account_id), name = COALESCE(VALUES(name), name),
         account_type = COALESCE(VALUES(account_type), account_type), status = COALESCE(VALUES(status), status),
         is_customer = GREATEST(is_customer, VALUES(is_customer)), source = VALUES(source), refresh_run = VALUES(refresh_run), refreshed_at = VALUES(refreshed_at)`,
      a.domain,
      a.accountId ?? null,
      a.accountName ?? null,
      a.accountType ?? null,
      a.status ?? null,
      a.isCustomer ? 1 : 0,
      source,
      runId,
      at,
    );
    for (const d of a.deals ?? []) await upsertDeal({ ...d, domain: a.domain, accountName: d.accountName ?? a.accountName }, runId, at);
  }
}

export async function upsertDeal(d, runId = null, at = nowSql()) {
  await q(
    `INSERT INTO crm_deals (deal_id, domain, account_name, name, stage, is_closed, is_won, closed_at, amount, currency, owner_account_ids, partner_id, url, amount_source, last_updated_at, refresh_run, refreshed_at, graph_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE domain = COALESCE(VALUES(domain), domain), account_name = VALUES(account_name), name = VALUES(name), stage = VALUES(stage),
       is_closed = VALUES(is_closed), is_won = VALUES(is_won), closed_at = VALUES(closed_at), amount = COALESCE(VALUES(amount), amount), currency = COALESCE(VALUES(currency), currency),
       owner_account_ids = VALUES(owner_account_ids), partner_id = VALUES(partner_id), url = VALUES(url), amount_source = COALESCE(VALUES(amount_source), amount_source), last_updated_at = VALUES(last_updated_at),
       refresh_run = COALESCE(VALUES(refresh_run), refresh_run), refreshed_at = VALUES(refreshed_at), graph_id = COALESCE(VALUES(graph_id), graph_id)`,
    d.dealId,
    d.domain ?? null,
    d.accountName ?? null,
    d.name ?? null,
    d.stage ?? null,
    d.isClosed ? 1 : 0,
    d.isWon ? 1 : 0,
    toSqlDate(d.closedAt),
    d.amount ?? null,
    d.currency ?? null,
    JSON.stringify(d.ownerAccountIds ?? []),
    d.partnerId ?? null,
    d.url ?? null,
    d.amountSource ?? (d.amount == null ? null : 'graph'),
    toSqlDate(d.lastUpdatedAt),
    runId,
    at,
    d.graphId ?? null,
  );
}

// After a complete refresh, rows the graph no longer returns are dropped.
export async function pruneIndex(runId) {
  await q('DELETE FROM crm_deals WHERE refresh_run IS NOT NULL AND refresh_run <> ?', runId);
  await q("DELETE FROM crm_accounts WHERE source = 'graph' AND refresh_run <> ?", runId);
}

export async function accountFor(domain) {
  const accounts = await q('SELECT * FROM crm_accounts WHERE domain = ?', domain);
  const deals = (await q('SELECT * FROM crm_deals WHERE domain = ?', domain)).map(dealRow);
  if (!accounts.length && !deals.length) return null;
  const a = accounts[0] ?? {};
  return {
    domain,
    accountId: a.account_id ?? null,
    name: a.name ?? deals[0]?.accountName ?? null,
    accountType: a.account_type ?? null,
    status: a.status ?? null,
    isCustomer: bool(a.is_customer),
    deals,
  };
}

export async function dealById(dealId) {
  const rows = await q('SELECT * FROM crm_deals WHERE deal_id = ?', dealId);
  return rows.length ? dealRow(rows[0]) : null;
}

export async function dealsByIds(ids) {
  if (!ids.length) return {};
  const rows = await q(`SELECT * FROM crm_deals WHERE deal_id IN (${ids.map(() => '?').join(',')})`, ...ids);
  return Object.fromEntries(rows.map(dealRow).map((d) => [d.dealId, d]));
}

export async function listDeals({ openOnly = false } = {}) {
  return (await q(`SELECT * FROM crm_deals ${openOnly ? 'WHERE is_closed = 0' : ''} ORDER BY account_name, deal_id`)).map(dealRow);
}

export async function getIndexMeta() {
  const rows = await q('SELECT * FROM index_meta WHERE id = 1');
  if (!rows.length) return null;
  const r = rows[0];
  return {
    refreshedAt: fromSqlDate(r.refreshed_at),
    refreshedBy: r.refreshed_by,
    refreshedByName: r.refreshed_by_name,
    accounts: r.account_count ?? 0,
    deals: r.deal_count ?? 0,
    ownerPath: r.owner_path,
    runId: r.run_id,
    runStartedAt: fromSqlDate(r.run_started_at),
    pages: r.pages ?? 0,
    msTotal: r.ms_total ?? 0,
  };
}

export async function startIndexRun(runId) {
  await q(
    `INSERT INTO index_meta (id, run_id, run_started_at, pages, ms_total) VALUES (1, ?, ?, 0, 0)
     ON DUPLICATE KEY UPDATE run_id = VALUES(run_id), run_started_at = VALUES(run_started_at), pages = 0, ms_total = 0`,
    runId,
    nowSql(),
  );
}

export async function recordIndexPage(ms) {
  await q('UPDATE index_meta SET pages = pages + 1, ms_total = ms_total + ? WHERE id = 1', Math.round(ms));
}

export async function finishIndexRun({ accountId, displayName, ownerPath }) {
  const [{ n: accounts }] = await q('SELECT COUNT(*) AS n FROM crm_accounts');
  const [{ n: deals }] = await q('SELECT COUNT(*) AS n FROM crm_deals');
  await q(
    'UPDATE index_meta SET refreshed_at = ?, refreshed_by = ?, refreshed_by_name = ?, account_count = ?, deal_count = ?, owner_path = ? WHERE id = 1',
    nowSql(),
    accountId ?? null,
    displayName ?? null,
    Number(accounts),
    Number(deals),
    ownerPath ?? null,
  );
}

// ---------- registrations ----------
const regRow = (r) => ({
  regKey: r.reg_key,
  issueId: r.issue_id,
  partnerId: r.partner_id,
  reporterAccountId: r.reporter_account_id,
  domain: r.domain,
  customerName: r.customer_name,
  amountBand: r.amount_band,
  closeQuarter: r.close_quarter,
  note: r.note,
  verdict: r.verdict,
  answerCode: r.answer_code,
  indexAgeMinutes: r.index_age_minutes,
  snapshot: json(r.snapshot, null),
  status: r.status,
  decision: r.decision,
  decisionType: r.decision_type,
  decisionReason: r.decision_reason,
  decidedBy: r.decided_by,
  decidedAt: fromSqlDate(r.decided_at),
  acceptedAt: fromSqlDate(r.accepted_at),
  protectedUntil: fromSqlDate(r.protected_until),
  extended: bool(r.extended),
  extensionReason: r.extension_reason,
  remindedDays: json(r.reminded_days, []),
  dealId: r.deal_id,
  ownerAccountId: r.owner_account_id,
  duplicateOf: r.duplicate_of,
  createdAt: fromSqlDate(r.created_at),
});

export async function insertRegistration(r) {
  await q(
    `INSERT INTO registrations (reg_key, issue_id, partner_id, reporter_account_id, domain, customer_name, amount_band, close_quarter, note,
       verdict, answer_code, index_age_minutes, snapshot, status, deal_id, owner_account_id, duplicate_of, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    r.regKey,
    r.issueId ?? null,
    r.partnerId,
    r.reporterAccountId ?? null,
    r.domain,
    r.customerName ?? null,
    r.amountBand ?? null,
    r.closeQuarter ?? null,
    r.note ?? null,
    r.verdict ?? null,
    r.answerCode ?? null,
    r.indexAgeMinutes ?? null,
    r.snapshot ? JSON.stringify(r.snapshot) : null,
    r.status,
    r.dealId ?? null,
    r.ownerAccountId ?? null,
    r.duplicateOf ?? null,
    toSqlDate(r.createdAt ?? new Date()),
  );
}

const REG_COLUMNS = {
  status: 'status',
  decision: 'decision',
  decisionType: 'decision_type',
  decisionReason: 'decision_reason',
  decidedBy: 'decided_by',
  decidedAt: 'decided_at',
  acceptedAt: 'accepted_at',
  protectedUntil: 'protected_until',
  extended: 'extended',
  extensionReason: 'extension_reason',
  remindedDays: 'reminded_days',
  dealId: 'deal_id',
  ownerAccountId: 'owner_account_id',
  duplicateOf: 'duplicate_of',
  verdict: 'verdict',
  answerCode: 'answer_code',
};
const DATE_FIELDS = new Set(['decidedAt', 'acceptedAt', 'protectedUntil']);

// Returns true when a row changed. onlyIfStatus makes the write conditional, so two
// people deciding at once cannot both succeed.
export async function updateRegistration(regKey, patch, { onlyIfStatus } = {}) {
  const sets = [];
  const params = [];
  for (const [k, v] of Object.entries(patch)) {
    const col = REG_COLUMNS[k];
    if (!col) throw new Error(`Unknown registration field ${k}`);
    sets.push(`${col} = ?`);
    if (DATE_FIELDS.has(k)) params.push(toSqlDate(v));
    else if (k === 'remindedDays') params.push(JSON.stringify(v));
    else if (k === 'extended') params.push(v ? 1 : 0);
    else params.push(v ?? null);
  }
  if (!sets.length) return false;
  const guard = onlyIfStatus ? ' AND status = ?' : '';
  const res = await sql
    .prepare(`UPDATE registrations SET ${sets.join(', ')} WHERE reg_key = ?${guard}`)
    .bindParams(...params, regKey, ...(onlyIfStatus ? [onlyIfStatus] : []))
    .execute();
  return res.rows.affectedRows > 0;
}

export async function getRegistration(regKey) {
  const rows = await q('SELECT * FROM registrations WHERE reg_key = ?', regKey);
  return rows.length ? regRow(rows[0]) : null;
}

export async function registrationsForDomain(domain) {
  return (await q('SELECT * FROM registrations WHERE domain = ? ORDER BY created_at', domain)).map(regRow);
}

export async function listRegistrations({ status, partnerId } = {}) {
  const where = [];
  const params = [];
  if (status) {
    const list = [].concat(status);
    where.push(`status IN (${list.map(() => '?').join(',')})`);
    params.push(...list);
  }
  if (partnerId) {
    where.push('partner_id = ?');
    params.push(partnerId);
  }
  return (await q(`SELECT * FROM registrations ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY created_at`, ...params)).map(regRow);
}

// ---------- audit ----------
export async function audit({ regKey, event, verdict, indexAgeMinutes, decision, actor, detail }) {
  await q(
    'INSERT INTO audit (reg_key, event, verdict, index_age_minutes, decision, actor, detail, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    regKey ?? null,
    event,
    verdict ?? null,
    indexAgeMinutes ?? null,
    decision ?? null,
    actor ?? null,
    detail ? JSON.stringify(detail) : null,
    nowSql(),
  );
}

export async function auditFor(regKey) {
  return (await q('SELECT * FROM audit WHERE reg_key = ? ORDER BY id', regKey)).map((r) => ({
    id: Number(r.id),
    event: r.event,
    verdict: r.verdict,
    indexAgeMinutes: r.index_age_minutes,
    decision: r.decision,
    actor: r.actor,
    detail: json(r.detail, null),
    at: fromSqlDate(r.at),
  }));
}

// ---------- credits ----------
const creditRow = (r) => ({
  id: Number(r.id),
  regKey: r.reg_key,
  partnerId: r.partner_id,
  dealId: r.deal_id,
  closeDate: r.close_date ? String(r.close_date).slice(0, 10) : null,
  amount: Number(r.amount),
  currency: r.currency,
  creditType: r.credit_type,
  rate: Number(r.rate),
  credit: Number(r.credit),
  period: r.period,
  reversalOf: r.reversal_of == null || Number(r.reversal_of) === 0 ? null : Number(r.reversal_of),
  reason: r.reason,
  amountSource: r.amount_source,
  dealRead: json(r.deal_read, null),
  createdAt: fromSqlDate(r.created_at),
});

// Returns true when a new line was written; the unique key makes this idempotent.
export async function insertCredit(line, dealRead, actor) {
  const res = await sql
    .prepare(
      `INSERT IGNORE INTO credits (reg_key, partner_id, deal_id, close_date, amount, currency, credit_type, rate, credit, period, reversal_of, generation, reason, amount_source, deal_read, created_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bindParams(
      line.regKey,
      line.partnerId,
      line.dealId,
      line.closeDate,
      line.amount,
      line.currency,
      line.creditType,
      line.rate,
      line.credit,
      line.period,
      line.reversalOf ?? 0,
      line.generation ?? 0,
      line.reason ?? null,
      line.amountSource ?? null,
      dealRead ? JSON.stringify(dealRead) : null,
      actor ?? null,
      nowSql(),
    )
    .execute();
  return res.rows.affectedRows > 0;
}

export async function listCredits({ period, partnerId } = {}) {
  const where = [];
  const params = [];
  if (period) {
    where.push('period = ?');
    params.push(period);
  }
  if (partnerId) {
    where.push('partner_id = ?');
    params.push(partnerId);
  }
  return (await q(`SELECT * FROM credits ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY id`, ...params)).map(creditRow);
}

// ---------- graph probe ----------
export async function saveProbes(probes, accountId) {
  for (const p of probes) {
    await q(
      `INSERT INTO graph_probe (probe, ok, row_count, ms, detail, run_by, at) VALUES (?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE ok = VALUES(ok), row_count = VALUES(row_count), ms = VALUES(ms), detail = VALUES(detail), run_by = VALUES(run_by), at = VALUES(at)`,
      p.name,
      p.ok ? 1 : 0,
      p.rows ?? 0,
      Math.round(p.ms ?? 0),
      p.detail ?? null,
      accountId ?? null,
      nowSql(),
    );
  }
}
export async function listProbes() {
  return (await q('SELECT * FROM graph_probe ORDER BY probe')).map((r) => ({
    name: r.probe,
    ok: bool(r.ok),
    rows: r.row_count,
    ms: r.ms,
    detail: r.detail,
    at: fromSqlDate(r.at),
  }));
}

// ---------- MDF and overlaps (extended) ----------
export async function insertMdfClaim(c) {
  await q(
    'INSERT INTO mdf_claims (claim_key, partner_id, activity, amount, currency, status, proof_document_id, proof_text, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    c.claimKey,
    c.partnerId,
    c.activity ?? null,
    c.amount ?? 0,
    c.currency ?? 'USD',
    c.status ?? 'submitted',
    c.proofDocumentId ?? null,
    c.proofText ?? null,
    nowSql(),
  );
}
export async function updateMdfClaim(claimKey, status, decidedBy) {
  await q('UPDATE mdf_claims SET status = ?, decided_by = ? WHERE claim_key = ?', status, decidedBy ?? null, claimKey);
}
export async function listMdf(partnerId) {
  const claims = await q(`SELECT * FROM mdf_claims ${partnerId ? 'WHERE partner_id = ?' : ''} ORDER BY created_at`, ...(partnerId ? [partnerId] : []));
  const budgets = await q(`SELECT * FROM mdf_budgets ${partnerId ? 'WHERE partner_id = ?' : ''}`, ...(partnerId ? [partnerId] : []));
  return {
    claims: claims.map((c) => ({
      claimKey: c.claim_key,
      partnerId: c.partner_id,
      activity: c.activity,
      amount: Number(c.amount),
      currency: c.currency,
      status: c.status,
      proofDocumentId: c.proof_document_id,
      proofText: c.proof_text,
      decidedBy: c.decided_by,
      createdAt: fromSqlDate(c.created_at),
    })),
    budgets: budgets.map((b) => ({ partnerId: b.partner_id, period: b.period, budget: Number(b.budget) })),
  };
}
export async function setMdfBudget(partnerId, period, budget) {
  await q(
    'INSERT INTO mdf_budgets (partner_id, period, budget) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE budget = VALUES(budget)',
    partnerId,
    period,
    budget,
  );
}

export async function replaceOverlaps(partnerId, rows) {
  await q('DELETE FROM overlaps WHERE partner_id = ?', partnerId);
  for (const r of rows) {
    await q('INSERT INTO overlaps (partner_id, domain_hash, partner_status, uploaded_at) VALUES (?, ?, ?, ?)', partnerId, r.hash, r.status ?? null, nowSql());
  }
}
export async function overlapsFor(domainHash) {
  return (await q('SELECT partner_id, partner_status FROM overlaps WHERE domain_hash = ?', domainHash)).map((r) => ({ partnerId: r.partner_id, status: r.partner_status }));
}

// ---------- feed mirror ----------
// What the app itself wrote to the graph, kept so amounts the read API omits stay available.
export async function recordFeedDeals(deals, source) {
  for (const d of deals) {
    await q(
      'INSERT INTO feed_deals (deal_id, amount, currency, source, written_at) VALUES (?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE amount = COALESCE(VALUES(amount), amount), currency = COALESCE(VALUES(currency), currency), source = VALUES(source), written_at = VALUES(written_at)',
      d.dealId,
      d.amount ?? null,
      d.currency ?? null,
      source,
      nowSql(),
    );
  }
}
export async function feedAmounts(ids) {
  if (!ids.length) return {};
  const rows = await q(`SELECT * FROM feed_deals WHERE deal_id IN (${ids.map(() => '?').join(',')})`, ...ids);
  return Object.fromEntries(rows.map((r) => [r.deal_id, { amount: r.amount == null ? null : Number(r.amount), currency: r.currency, source: r.source }]));
}
export async function nextMdfNumber() {
  const [{ n }] = await q('SELECT COUNT(*) AS n FROM mdf_claims');
  return Number(n) + 1;
}

export async function listAccounts() {
  return (await q('SELECT domain, name, is_customer, account_type FROM crm_accounts ORDER BY name')).map((r) => ({
    domain: r.domain,
    name: r.name,
    accountName: r.name,
    isCustomer: bool(r.is_customer),
    accountType: r.account_type,
  }));
}
