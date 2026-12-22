// Builders for the connector payloads. Every object is workspace-readable: the
// connector has no auth provider, so the platform only accepts workspace scope.
const SCHEMA_VERSION = '2.0';
const CRM_URL = 'https://crm.example.com';

export const PARTNER_TOKEN = /partner:([a-z0-9-]+)/i;
// The read API withholds ExternalDeal.accountName (PII), so deals carry their account's domain.
export const ACCOUNT_TOKEN = /acct:([a-z0-9.-]+\.[a-z]{2,})/i;
// The owner as well, for when the owns-deals relationship is not readable.
export const OWNER_TOKEN = /owner:([A-Za-z0-9:-]+)/;

export const workspacePermissions = () => [
  { accessControls: [{ principals: [{ type: 'ATLASSIAN_WORKSPACE' }] }] },
];

// Agents only: USER principals by Atlassian account id. Empty list means the whole workspace.
export function permissionPrincipals(accountIds = []) {
  if (!accountIds.length) return workspacePermissions();
  return [{ accessControls: [{ principals: accountIds.map((id) => ({ type: 'USER', atlassianAccountId: id })) }] }];
}

export function accountObject(a, seq = 1) {
  return {
    schemaVersion: SCHEMA_VERSION,
    id: `acct:${a.domain}`,
    updateSequenceNumber: seq,
    displayName: a.name,
    url: `${CRM_URL}/accounts/${a.domain}`,
    createdAt: a.createdAt,
    lastUpdatedAt: a.createdAt,
    permissions: workspacePermissions(),
    'atlassian:customer-org': {
      websiteUrl: `https://${a.domain}`,
      accountType: a.accountType,
      industry: a.industry,
      status: a.accountType === 'Customer' ? 'ACTIVE' : 'PROSPECT',
    },
  };
}

export function dealObject(d, seq = 1) {
  const status = d.isClosed ? (d.isWon ? 'WON' : 'LOST') : 'OPEN';
  const attrs = {
    stage: d.stage,
    status,
    accountName: d.accountName,
    isClosed: !!d.isClosed,
    opportunityAmount: { value: d.amount, currencyCode: d.currency || 'USD' },
  };
  if (d.isClosed && d.closedAt) attrs.dealClosedAt = d.closedAt;
  if (d.partnerId) {
    attrs.entityExtendedValues = [
      { fieldId: 'partner', fieldValue: d.partnerId, fieldDisplayName: { displayName: 'Partner' }, isDisplayed: true },
    ];
  }
  return {
    schemaVersion: SCHEMA_VERSION,
    id: d.dealId,
    updateSequenceNumber: seq,
    displayName: d.name,
    description: [d.name, d.domain && `acct:${d.domain}`, d.partnerId && `partner:${d.partnerId}`, d.ownerAccountIds?.[0] && `owner:${d.ownerAccountIds[0]}`].filter(Boolean).join(' '),
    url: `${CRM_URL}/deals/${d.dealId}`,
    createdAt: d.createdAt,
    lastUpdatedAt: d.lastUpdatedAt || d.createdAt,
    owners: (d.ownerAccountIds || []).map((accountId) => ({ accountId })),
    permissions: workspacePermissions(),
    'atlassian:deal': attrs,
  };
}

export function conversationObject(c, seq = 1) {
  return {
    schemaVersion: SCHEMA_VERSION,
    id: c.id,
    updateSequenceNumber: seq,
    displayName: c.name,
    url: `https://teams.example.com/channels/${c.id}`,
    createdAt: c.createdAt,
    lastUpdatedAt: c.createdAt,
    permissions: workspacePermissions(),
    'atlassian:conversation': { type: 'channel', membershipType: 'shared', workspace: 'Partner shared channels', topic: c.name },
  };
}

export function messageObject(m, seq = 1) {
  return {
    schemaVersion: SCHEMA_VERSION,
    id: m.id,
    updateSequenceNumber: seq,
    description: m.text,
    url: `https://teams.example.com/channels/${m.conversationId}/${m.id}`,
    createdAt: m.createdAt,
    lastUpdatedAt: m.createdAt,
    containerKey: { type: 'atlassian:conversation', value: { entityId: m.conversationId } },
    permissions: workspacePermissions(),
    associations: {
      updateSequenceNumber: seq,
      lastUpdatedAt: m.createdAt,
      set: [{ associationType: 'issueIdOrKeys', values: [m.issueKey] }],
    },
    'atlassian:message': {},
  };
}

export function documentObject(d, seq = 1) {
  return {
    schemaVersion: SCHEMA_VERSION,
    id: d.id,
    updateSequenceNumber: seq,
    displayName: `${d.title} partner:${d.partnerId}`,
    url: `https://docs.example.com/agreements/${d.id}`,
    createdAt: d.signedAt,
    lastUpdatedAt: d.signedAt,
    permissions: workspacePermissions(),
    'atlassian:document': {
      type: { category: 'DOCUMENT', mimeType: 'text/plain' },
      content: { mimeType: 'text/plain', text: `${d.title}. Signed ${d.signedAt.slice(0, 10)}.` },
      labels: [`partner:${d.partnerId}`],
    },
  };
}

// A partner's marketing-fund proof. The claim key is in the title because labels are not readable.
// Partner-typed proof text is free text; email addresses never go into the graph.
const EMAIL = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
export const redactEmails = (s) => String(s ?? '').replace(EMAIL, '[email removed]');

export function mdfProofObject(p, seq = 1) {
  return {
    schemaVersion: SCHEMA_VERSION,
    id: `mdf-${p.claimKey}`,
    updateSequenceNumber: seq,
    displayName: `MDF proof ${redactEmails(p.activity)} mdf:${p.claimKey}`,
    url: `https://docs.example.com/mdf/${p.claimKey}`,
    createdAt: p.at,
    lastUpdatedAt: p.at,
    permissions: workspacePermissions(),
    'atlassian:document': {
      type: { category: 'DOCUMENT', mimeType: 'text/plain' },
      content: { mimeType: 'text/plain', text: redactEmails(p.proofText).slice(0, 2000) },
      labels: [`mdf:${p.claimKey}`, `partner:${p.partnerId}`],
    },
  };
}
