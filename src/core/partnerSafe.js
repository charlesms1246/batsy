// The only things a portal user may ever learn about a domain. Rival partners and
// the vendor's own pipeline are merged into one "needs review" answer on purpose.

export const ANSWER_CODES = ['NO_CONFLICT', 'NEEDS_REVIEW', 'EXISTING_CUSTOMER', 'ALREADY_REGISTERED', 'INVALID'];

const ANSWER_FOR_VERDICT = {
  INVALID: 'INVALID',
  DUPLICATE_OWN: 'ALREADY_REGISTERED',
  CONFLICT_PARTNER: 'NEEDS_REVIEW',
  CONFLICT_DEAL: 'NEEDS_REVIEW',
  CLEAR_ATTACHED: 'NO_CONFLICT',
  EXISTING_CUSTOMER: 'EXISTING_CUSTOMER',
  CLEAR: 'NO_CONFLICT',
};

// Answers that depend on CRM data; a stale index downgrades them to "needs review".
const CRM_DERIVED = new Set(['NO_CONFLICT', 'EXISTING_CUSTOMER']);

export function answerCodeFor(verdict, { stale = false } = {}) {
  const code = ANSWER_FOR_VERDICT[verdict];
  if (!code) throw new Error(`Unknown verdict ${verdict}`);
  return stale && CRM_DERIVED.has(code) ? 'NEEDS_REVIEW' : code;
}

export function messageFor(code, { decisionDays, ownKey } = {}) {
  const days = `${decisionDays} business day${decisionDays === 1 ? '' : 's'}`;
  switch (code) {
    case 'NO_CONFLICT':
      return `No conflict found. Decision within ${days}.`;
    case 'NEEDS_REVIEW':
      return `Needs review: this account is already in an active sales process. You will hear within ${days}.`;
    case 'EXISTING_CUSTOMER':
      return "Existing customer: reviewed under the programme's expansion rule.";
    case 'ALREADY_REGISTERED':
      return ownKey ? `You already registered this account (${ownKey}).` : 'You already registered this account.';
    case 'INVALID':
      return 'Enter the customer’s web domain, for example acme.com.';
    default:
      throw new Error(`Unknown answer code ${code}`);
  }
}

// Builds the complete portal response. Nothing else may be added to it.
export function partnerAnswer({ verdict, stale, decisionDays, ownKey, domain, checkToken }) {
  const answerCode = answerCodeFor(verdict, { stale });
  const out = {
    valid: answerCode !== 'INVALID',
    answerCode,
    message: messageFor(answerCode, { decisionDays, ownKey }),
  };
  if (domain && out.valid) out.domain = domain;
  if (answerCode === 'ALREADY_REGISTERED' && ownKey) out.ownKey = ownKey;
  if (checkToken) out.checkToken = checkToken;
  return out;
}

// Schema guard applied to every portal resolver response (booster B6).
const ALLOWED_KEYS = new Set(['valid', 'answerCode', 'message', 'domain', 'ownKey', 'checkToken']);

export function assertPartnerSafe(response, { decisionDays, ownKeys = [] } = {}) {
  for (const key of Object.keys(response)) {
    if (!ALLOWED_KEYS.has(key)) throw new Error(`Portal response carries forbidden field "${key}"`);
  }
  if (!ANSWER_CODES.includes(response.answerCode)) throw new Error(`Unknown answer code ${response.answerCode}`);
  if (response.ownKey && !ownKeys.includes(response.ownKey)) throw new Error('Portal response names a request the partner does not own');
  const expected = messageFor(response.answerCode, { decisionDays, ownKey: response.ownKey });
  if (response.message !== expected) throw new Error('Portal response message is not one of the fixed answers');
  return response;
}

// What a partner is told about a decision. The agent's own reason stays internal,
// because free text could name an account executive, a stage or another partner.
export const DECISION_MESSAGES = {
  ACCEPT_SOURCED: 'Accepted: you are registered as the sourcing partner.',
  ACCEPT_INFLUENCED: 'Accepted as co-sell: you are registered as an influencing partner.',
  AUTO_ACCEPT: 'Accepted: no conflict found.',
  ACCEPT_EXPANSION: "Accepted under the programme's expansion rule.",
  REJECT_EXISTING_DEAL: 'Not accepted: this opportunity is already being worked.',
  REJECT_DUPLICATE: 'Not accepted: this is a duplicate registration.',
  REJECT_NOT_ELIGIBLE: 'Not accepted: the account is not eligible under the programme rules.',
  REJECT_INVALID: 'Not accepted: the customer domain could not be recognised.',
  EXPIRED: 'The protection window has ended.',
};
