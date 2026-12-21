// The registration decision table. Rules are evaluated in fixed order and the
// first match wins, so every combination of inputs yields exactly one verdict.

export const VERDICTS = [
  'INVALID',
  'DUPLICATE_OWN',
  'CONFLICT_PARTNER',
  'CLEAR_ATTACHED',
  'CONFLICT_DEAL',
  'EXISTING_CUSTOMER',
  'CLEAR',
];

// Input space. dealPartner only matters when an open deal exists;
// otherWindow is the state of the strongest rival registration on the domain.
export const INPUT_SPACE = {
  domainValid: [true, false],
  ownRegistration: [true, false],
  otherWindow: ['none', 'pending', 'active', 'expired'],
  openDeal: [true, false],
  dealPartner: ['this', 'other', 'none'],
  isCustomer: [true, false],
};

export const RULES = [
  {
    order: 1,
    verdict: 'INVALID',
    condition: 'Domain invalid',
    action: 'Inline error; no request',
    when: (i) => !i.domainValid,
  },
  {
    order: 2,
    verdict: 'DUPLICATE_OWN',
    condition: 'This partner already has an active or pending registration on the domain',
    action: 'Close as duplicate, link the first',
    when: (i) => i.ownRegistration,
  },
  {
    order: 3,
    verdict: 'CONFLICT_PARTNER',
    condition: 'Another partner holds an active (accepted, in-window) registration',
    action: 'Partner manager decides; default first registered wins',
    when: (i) => i.otherWindow === 'active',
  },
  {
    order: 4,
    verdict: 'CLEAR_ATTACHED',
    condition: 'An open deal exists and its partner field is this partner',
    action: 'Auto-accept',
    when: (i) => i.openDeal && i.dealPartner === 'this',
  },
  {
    order: 5,
    verdict: 'CONFLICT_DEAL',
    condition: 'An open deal exists with no partner, or another partner, in its partner field',
    action: "Route to the deal's owning AE: co-sell (influenced) or reject",
    when: (i) => i.openDeal,
  },
  {
    order: 6,
    verdict: 'EXISTING_CUSTOMER',
    condition: 'The account is a customer and has no open deal',
    action: "Programme's expansion rule: accept, reject or review",
    when: (i) => i.isCustomer,
  },
  {
    order: 7,
    verdict: 'CLEAR',
    condition: 'None of the above',
    action: 'Auto-accept if the programme turns that on; else partner manager',
    when: () => true,
  },
];

export function decide(inputs) {
  for (const rule of RULES) {
    if (rule.when(inputs)) return { verdict: rule.verdict, rule: rule.order };
  }
  throw new Error('Decision table has no default rule');
}

// Derives the table inputs from the CRM index row and the registrations on the domain.
// registrations: [{ partnerId, status, protectedUntil }] for the same registrable domain.
export function inputsFor({ domainValid, partnerId, account, registrations = [], now = new Date() }) {
  const deals = account?.deals ?? [];
  const open = deals.filter((d) => !d.isClosed);
  const live = (r) => r.status === 'pending' || isInWindow(r, now);
  const others = registrations.filter((r) => r.partnerId !== partnerId);

  let otherWindow = 'none';
  if (others.some((r) => isInWindow(r, now))) otherWindow = 'active';
  else if (others.some((r) => r.status === 'pending')) otherWindow = 'pending';
  else if (others.some((r) => r.status === 'accepted' || r.status === 'expired')) otherWindow = 'expired';

  let dealPartner = 'none';
  if (open.some((d) => d.partnerId && d.partnerId === partnerId)) dealPartner = 'this';
  else if (open.some((d) => d.partnerId)) dealPartner = 'other';

  return {
    domainValid,
    ownRegistration: registrations.some((r) => r.partnerId === partnerId && live(r)),
    otherWindow,
    openDeal: open.length > 0,
    dealPartner,
    isCustomer: Boolean(account?.isCustomer),
  };
}

export function isInWindow(registration, now = new Date()) {
  return (
    registration.status === 'accepted' &&
    registration.protectedUntil != null &&
    new Date(registration.protectedUntil).getTime() > now.getTime()
  );
}

export function* allInputs() {
  const keys = Object.keys(INPUT_SPACE);
  const walk = function* (idx, acc) {
    if (idx === keys.length) {
      yield { ...acc };
      return;
    }
    for (const v of INPUT_SPACE[keys[idx]]) yield* walk(idx + 1, { ...acc, [keys[idx]]: v });
  };
  yield* walk(0, {});
}
