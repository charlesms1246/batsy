import api, { route } from '@forge/api';

export const APP_PROPERTY_KEY = 'f0e85eb5-2857-49c8-8e5d-d84723de5edc';
export const VERDICT_PROPERTY_KEY = 'batsy-verdict';
export const STATUS_PROPERTY_KEY = 'batsy-status';

async function call(res, what) {
  if (res.status === 204) return null;
  const text = await res.text();
  if (!res.ok) throw new Error(`${what} failed: ${res.status} ${text.slice(0, 300)}`);
  return text ? JSON.parse(text) : null;
}

const asApp = (r, init) => api.asApp().requestJira(r, init);
const json = (method, body) => ({
  method,
  headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
  body: body === undefined ? undefined : JSON.stringify(body),
});

export async function getIssue(issueIdOrKey, fields = ['summary', 'reporter', 'status', 'project', 'issuetype', 'created']) {
  return call(await asApp(route`/rest/api/3/issue/${issueIdOrKey}?fields=${fields.join(',')}`), 'Get issue');
}

export async function getIssueProperty(issueIdOrKey, key) {
  const res = await asApp(route`/rest/api/3/issue/${issueIdOrKey}/properties/${key}`);
  if (res.status === 404) return null;
  return (await call(res, 'Get issue property'))?.value ?? null;
}

export async function setIssueProperty(issueIdOrKey, key, value) {
  await call(await asApp(route`/rest/api/3/issue/${issueIdOrKey}/properties/${key}`, json('PUT', value)), 'Set issue property');
}

// The create panel stores its fields under the app's UUID; accept either shape it may take.
export function readPanelFields(value) {
  if (!value) return null;
  const src = Array.isArray(value.fields) ? Object.fromEntries(value.fields.map((f) => [f.key, f.value])) : value;
  const pick = (k) => (src[k] == null ? null : typeof src[k] === 'object' && 'value' in src[k] ? src[k].value : src[k]);
  const out = {};
  for (const k of ['domain', 'customerName', 'amountBand', 'closeQuarter', 'note', 'actingFor']) out[k] = pick(k);
  return out.domain == null ? null : out;
}

export async function getUser(accountId, expand) {
  const res = await asApp(expand ? route`/rest/api/3/user?accountId=${accountId}&expand=${expand}` : route`/rest/api/3/user?accountId=${accountId}`);
  if (res.status === 404) return null;
  return call(res, 'Get user');
}

// Staff hold a product licence on this site. accountType alone is not enough: a portal
// customer who signed up for an Atlassian account elsewhere also has type "atlassian".
export function staffFromUser(user) {
  if (user?.accountType !== 'atlassian') return false;
  const roles = user.applicationRoles;
  if (!roles || !Array.isArray(roles.items)) {
    // Fail closed: treating an unknown caller as staff would show them every partner.
    console.log('[staff] applicationRoles missing from the user response; treating the caller as not staff');
    return false;
  }
  return roles.items.length > 0;
}

// One click can check the same caller two or three times (resolver gate, then the service),
// so answers are kept for a minute per warm container. A failed lookup is not cached.
const staffCache = new Map();
const STAFF_TTL_MS = 60000;
export async function isStaff(accountId) {
  if (!accountId) return false;
  const hit = staffCache.get(accountId);
  if (hit && Date.now() - hit.at < STAFF_TTL_MS) return hit.staff;
  const user = await getUser(accountId, 'applicationRoles').catch(() => null);
  const staff = staffFromUser(user);
  if (user) {
    if (staffCache.size > 500) staffCache.clear();
    staffCache.set(accountId, { staff, at: Date.now() });
  }
  return staff;
}

export async function organizationsOf(accountId) {
  if (!accountId) return [];
  const out = [];
  let start = 0;
  for (;;) {
    const page = await call(
      await asApp(route`/rest/servicedeskapi/organization?accountId=${accountId}&start=${start}&limit=50`, { headers: { Accept: 'application/json' } }),
      'List organizations',
    );
    out.push(...(page?.values ?? []).map((o) => ({ id: String(o.id), name: o.name })));
    if (page?.isLastPage !== false) return out;
    start += page.values.length;
  }
}

export async function listOrganizations() {
  const page = await call(await asApp(route`/rest/servicedeskapi/organization?limit=100`), 'List organizations');
  return (page?.values ?? []).map((o) => ({ id: String(o.id), name: o.name }));
}

export async function createOrganization(name) {
  const existing = (await listOrganizations()).find((o) => o.name === name);
  if (existing) return existing;
  const org = await call(await asApp(route`/rest/servicedeskapi/organization`, json('POST', { name })), 'Create organization');
  return { id: String(org.id), name: org.name };
}

export async function addOrganizationToServiceDesk(serviceDeskId, organizationId) {
  await call(
    await asApp(route`/rest/servicedeskapi/servicedesk/${serviceDeskId}/organization`, json('POST', { organizationId: Number(organizationId) })),
    'Add organization to service desk',
  );
}

export async function addUsersToOrganization(organizationId, accountIds) {
  await call(await asApp(route`/rest/servicedeskapi/organization/${organizationId}/user`, json('POST', { accountIds })), 'Add users to organization');
}

export async function listServiceDesks() {
  const page = await call(await asApp(route`/rest/servicedeskapi/servicedesk?limit=50`), 'List service desks');
  return (page?.values ?? []).map((s) => ({ id: String(s.id), projectId: String(s.projectId), projectKey: s.projectKey, projectName: s.projectName }));
}

export async function listRequestTypes(serviceDeskId) {
  const page = await call(await asApp(route`/rest/servicedeskapi/servicedesk/${serviceDeskId}/requesttype?limit=100`), 'List request types');
  return (page?.values ?? []).map((t) => ({ id: String(t.id), name: t.name, issueTypeId: String(t.issueTypeId), groupIds: t.groupIds ?? [] }));
}

export async function createRequestType(serviceDeskId, { issueTypeId, name, description, helpText }) {
  return call(
    await asApp(
      route`/rest/servicedeskapi/servicedesk/${serviceDeskId}/requesttype`,
      { ...json('POST', { issueTypeId, name, description, helpText }), headers: { Accept: 'application/json', 'Content-Type': 'application/json', 'X-ExperimentalApi': 'opt-in' } },
    ),
    'Create request type',
  );
}

export async function projectIssueTypes(projectIdOrKey) {
  const p = await call(await asApp(route`/rest/api/3/project/${projectIdOrKey}`), 'Get project');
  return (p.issueTypes ?? []).map((t) => ({ id: String(t.id), name: t.name, subtask: t.subtask }));
}

export async function addComment(issueIdOrKey, text, { isPublic, mentionAccountId } = {}) {
  if (mentionAccountId) {
    // Internal comment with a real mention, so the AE is notified.
    const body = {
      type: 'doc',
      version: 1,
      content: [{ type: 'paragraph', content: [{ type: 'mention', attrs: { id: mentionAccountId } }, { type: 'text', text: ` ${text}` }] }],
    };
    return call(
      await asApp(route`/rest/api/3/issue/${issueIdOrKey}/comment`, json('POST', { body, properties: [{ key: 'sd.public.comment', value: { internal: true } }] })),
      'Add comment',
    );
  }
  return call(await asApp(route`/rest/servicedeskapi/request/${issueIdOrKey}/comment`, json('POST', { body: text, public: Boolean(isPublic) })), 'Add request comment');
}

export async function assignIssue(issueIdOrKey, accountId) {
  const res = await asApp(route`/rest/api/3/issue/${issueIdOrKey}/assignee`, json('PUT', { accountId }));
  return res.ok;
}

export async function transitions(issueIdOrKey) {
  const r = await call(await asApp(route`/rest/api/3/issue/${issueIdOrKey}/transitions`), 'Get transitions');
  return (r?.transitions ?? []).map((t) => ({ id: t.id, name: t.name, toCategory: t.to?.statusCategory?.key, toName: t.to?.name }));
}

// Moves the request to a done-category status when the workflow offers one; preferred names first.
export async function resolveIssue(issueIdOrKey, preferred = []) {
  const list = await transitions(issueIdOrKey);
  const lower = preferred.map((p) => p.toLowerCase());
  const pick =
    list.find((t) => lower.includes(t.name.toLowerCase()) || lower.includes((t.toName ?? '').toLowerCase())) ??
    list.find((t) => t.toCategory === 'done');
  if (!pick) return null;
  const res = await asApp(route`/rest/api/3/issue/${issueIdOrKey}/transitions`, json('POST', { transition: { id: pick.id } }));
  return res.ok ? pick.name : null;
}

export async function createIssueLink(inwardKey, outwardKey, typeName = 'Duplicate') {
  const res = await asApp(route`/rest/api/3/issueLink`, json('POST', { type: { name: typeName }, inwardIssue: { key: inwardKey }, outwardIssue: { key: outwardKey } }));
  return res.ok;
}

export async function currentUser() {
  const res = await api.asUser().requestJira(route`/rest/api/3/myself`);
  return res.ok ? res.json() : null;
}

export async function createIssue({ projectKey, issueTypeId, summary, description }) {
  const body = {
    fields: {
      project: { key: projectKey },
      issuetype: { id: String(issueTypeId) },
      summary,
      description: { type: 'doc', version: 1, content: [{ type: 'paragraph', content: [{ type: 'text', text: description }] }] },
    },
  };
  return call(await asApp(route`/rest/api/3/issue`, json('POST', body)), 'Create issue');
}

// Creates a service project for partner registrations. Template keys differ across
// editions, so the known service templates are tried in turn.
const SERVICE_TEMPLATES = [
  'com.atlassian.servicedesk:simplified-general-service-desk-business',
  'com.atlassian.servicedesk:simplified-external-service-desk',
  'com.atlassian.servicedesk:simplified-general-service-desk',
  'com.atlassian.servicedesk:simplified-it-service-management',
];

export async function createServiceProject({ key, name, leadAccountId }) {
  const errors = [];
  for (const projectTemplateKey of SERVICE_TEMPLATES) {
    const res = await asApp(route`/rest/api/3/project`, json('POST', { key, name, projectTypeKey: 'service_desk', projectTemplateKey, leadAccountId }));
    if (res.ok) return { ...(await res.json()), projectTemplateKey };
    errors.push(`${projectTemplateKey.split(':')[1]}: ${res.status} ${(await res.text()).slice(0, 160)}`);
  }
  throw new Error(`Could not create the service project. ${errors.join(' | ')}`);
}
