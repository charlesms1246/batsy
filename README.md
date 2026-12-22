# Batsy

Batsy runs a company's partner (channel) programme on Jira Service Management. Partners register deals on the JSM portal at no cost to them. While they type the customer's web domain, they get an answer drawn from a snapshot of the vendor's CRM and every other partner's registrations. That answer is always one of four fixed sentences, so it never reveals the pipeline or another partner. The CRM data comes from the Teamwork Graph. The partner team decides with a live read of the account, its open deal, the owning account executive, rival registrations and co-sell threads. An accepted registration is protected for a window. When the deal closes in the CRM, the partner's credit line writes itself, with payout and attribution exports.

![Batsy walkthrough: partner check on the portal, the live graph panel on REG-3, and the ledger](docs/batsy_demo.gif)

## Who it is for

- **Partner managers** at software companies that sell through resellers, referral partners and system integrators. Today they run deal registration with a form, a spreadsheet and email threads.
- **Partners**, who get an instant, fair answer and a request they can follow on the portal. Partners are portal customers, so they need no Jira licence.
- **Account executives**, who are asked to decide only when a registration touches a deal they own.
- **Finance**, who receive a payout CSV per quarter and an attribution CSV that imports back into the CRM.

## Atlassian parts used

All modules, exactly as declared in `manifest.yml`:

| Module type | Key | Shown as |
|---|---|---|
| `jiraServiceManagement:portalRequestCreatePropertyPanel` | `portal-create` | The live domain check on the portal's "Register a deal" form |
| `jiraServiceManagement:portalRequestDetailPanel` | `portal-detail` | "Partner registration": status, protection window, credit lines and MDF claims for the partner |
| `jira:issuePanel` | `issue-check` | "Registration check": the agent's live read and decision |
| `jira:projectPage` | `ledger-page` | "Partner ledger": queue, credits by period, exports, scorecard |
| `jira:adminPage` | `admin-programme` | "Programme": rules, partners, setup and demo, CRM push, benchmark, graph status, MDF, account lists |
| `graph:connector` | `partner-ledger-crm-feed` | "Batsy CRM feed": writes deals, customer orgs, messages, conversations and documents into the Teamwork Graph |
| `rovo:agent` | `partner-desk` | "Partner desk", a read-only agent |
| `action` | `sourced-this-period`, `expiring-this-week`, `why-rejected`, `waiting-on-ae` | The agent's four actions |
| `sql` | `main` | Forge SQL: registrations, CRM index, credit lines, audit |
| `trigger` | `lifecycle-trigger`, `request-created-trigger` | Schema on install and upgrade; a new portal request becomes a registration |
| `consumer` | `migration-consumer` | Applies schema migrations from the `batsy-migrations` queue |
| `scheduledTrigger` | `window-expiry-schedule`, `migration-retry` | Expiry reminders and closes every 5 minutes; an hourly schema retry |
| `webtrigger` | `crm-push-trigger` | Inbound CRM changes (deal JSON, HubSpot webhook, CSV), checked against a shared secret |
| `function` | 12 functions | The resolver, connector, lifecycle, intake, expiry, push and Rovo action handlers |

One Custom UI resource (`ui`, a Vite + React build in `static/app`) serves all five UI modules and routes on the module type.

## Teamwork Graph: what is written and what is read

**Writes (connector).** "Batsy CRM feed" writes `atlassian:deal`, `atlassian:customer-org`, `atlassian:conversation`, `atlassian:message` and `atlassian:document` objects. "Load demo sources" writes:

- a sample CRM: 25 accounts and 40 deals, each deal owned by the installing user;
- a shared Teams-style channel, with 5 messages that mention Partner A's registration;
- 2 partner agreements.

"Simulate CRM close", the CRM push web trigger and the CSV import write the same deal objects, the way a real CRM sync would. Partners' MDF proof is written as a document. On a site that already has Atlassian's Salesforce connector, Batsy can read those deals with no CRM credentials. Linking them to accounts is limited, though; see "Honest limits".

**Reads (as the signed-in agent).** Batsy reads through persisted Cypher queries run with `requestTeamworkGraph`:

- **CRM index refresh:** customer orgs, then deals with their owners, paged 25 at a time. An incremental refresh reads only what changed. On the development and production installs a full refresh read all 40 deals and 25 accounts back from the graph.
- **Issue panel live read:** the account, its deals and owners, and the Teams messages for the request. The panel labels its source "Teamwork Graph (read as you)". Messages are matched by the request key in their text, and the panel says so, because the mention relationship returned no rows on the development site.
- **Agreements and evidence:** agreements, plus optional reads of Loom videos, calendar events, managers and work items.

**Partners never read the graph.** Portal answers come only from Forge SQL (the index plus registrations), and every portal response passes a schema guard. Each resolver also refuses calls from the wrong surface, so the portal iframe cannot reach agent data.

## Runs on Atlassian

There are no outbound calls. The manifest declares no external fetch domains, and everything runs on Forge functions, Forge SQL and the Teamwork Graph. The only inbound path is the optional CRM push web trigger. Every demo step runs inside the app, so a judge needs no outside server, script or account.

## Setup (about 10 minutes)

1. **Install** Batsy on a Jira Service Management site with Rovo: use the [installation link](https://developer.atlassian.com/console/install/f0e85eb5-2857-49c8-8e5d-d84723de5edc?signature=AYABePNH%2FKtoZoOdBX%2FX98vyi3YAAAADAAdhd3Mta21zAEthcm46YXdzOmttczp1cy13ZXN0LTI6NzA5NTg3ODM1MjQzOmtleS83MDVlZDY3MC1mNTdjLTQxYjUtOWY5Yi1lM2YyZGNjMTQ2ZTcAuAECAQB4CxqLTo9l4lqXuFjNim1xJM%2Bp%2F3TVP9xHS2BrU5DRRucBLGVfiKe%2BFPl5pYgD2An%2BnQAAAH4wfAYJKoZIhvcNAQcGoG8wbQIBADBoBgkqhkiG9w0BBwEwHgYJYIZIAWUDBAEuMBEEDAdp%2BNc0tlDPRHKV3QIBEIA76PBCNdaUFfTfahwcaifK4%2BY7ZtNBcjQvYxZfKvPHvRZuH%2FW799mv6lH5exzrjER37yDuOnZIa6adPHoAB2F3cy1rbXMAS2Fybjphd3M6a21zOmV1LXdlc3QtMTo3MDk1ODc4MzUyNDM6a2V5LzQ2MzBjZTZiLTAwYzMtNGRlMi04NzdiLTYyN2UyMDYwZTVjYwC4AQICAHi9bVMAkme4qVQX1fQHo6ePw3H40A7cGfz7yrmSfBWMXgHTLf5IPpngHz64%2BCDsVVBiAAAAfjB8BgkqhkiG9w0BBwagbzBtAgEAMGgGCSqGSIb3DQEHATAeBglghkgBZQMEAS4wEQQMe%2BArTHs4nXp7pW4AAgEQgDu94RUbD9MD%2FWm3rht%2Fq969eDa24rhp2MsatQ7%2F5Bh5zZ44pSWE%2F7JxmbTVaCfjcys4K1%2Fo3%2BZlIZWySgAHYXdzLWttcwBLYXJuOmF3czprbXM6dXMtZWFzdC0xOjcwOTU4NzgzNTI0MzprZXkvNmMxMjBiYTAtNGNkNS00OTg1LWI4MmUtNDBhMDQ5NTJjYzU3ALgBAgIAeDYASx0XCjkny4iLV6vz%2BKtEGSGT6kdt0QRpkn6D%2FlVEAfxySNZQB7e0ouTspIQWZJ8AAAB%2BMHwGCSqGSIb3DQEHBqBvMG0CAQAwaAYJKoZIhvcNAQcBMB4GCWCGSAFlAwQBLjARBAy%2FaesQO6qAMyMx39ACARCAOyTRKCKJ5g858NwSd%2BuK60rxcYq0u%2BdQwqAfiXgDGe4FT8foFZkYhq3tyWFplEYULsrosc7yiieVG2XjAgAAAAAMAAAQAAAAAAAAAAAAAAAAABBNsQCxJ64LrlfvRrBfyyn%2F%2F%2F%2F%2FAAAAAQAAAAAAAAAAAAAAAQAAADITbsERi2BLanX8epPvIIjyuowJALIHf1xV3VRET%2Fq1%2FuX3poH4wYIhw%2FoUa7AP7eqAUAvCTqq86n6zKS7DA6TUaaY%3D&product=jira) (Jira), or from a clone run `forge deploy -e production` and `forge install -s <site>.atlassian.net -p Jira -e production`.
2. **Connect the feed:** Atlassian Administration → Connectors → **Add connector** → "Batsy CRM feed" → name it → **Connect**. This sets up the connection the app writes through; no API can do this click.
3. **Run setup:** Jira settings → Apps → **Programme** → *Setup & demo* → **Set up the request type**.
   - Setup creates the "Partner Deals" service project (key `REG`) if there is none, and the "Register a deal" request type.
   - Then add that request type to a portal group: Project settings → Request types → Register a deal → choose a portal group. The REST API cannot do this step.
4. **Register the graph queries.** An app contributor does this once:

       SITE=<site>.atlassian.net EMAIL=<email> API_TOKEN=<token> node scripts/registerQueries.mjs > keys.sh
       sh keys.sh && node scripts/registerQueries.mjs --check

   The script registers the 14 persisted Cypher queries and stores each key as a Forge variable. The read API runs only persisted queries.
5. **Load demo sources:** Programme → *Setup & demo* → **Load demo sources**. This creates the demo graph objects listed under "Teamwork Graph" above, plus:
   - 2 partner organisations, Partner A (demo) and Partner B (demo);
   - Partner A's earlier, accepted registration on `globex.com`.
   If the queries are not registered yet, the graph cannot be read back, so Load demo sources seeds the CRM index from the same demo data and says so.
6. **Open the Partner ledger page** (Partner Deals project → Partner ledger). It refreshes the CRM index from the graph and stamps its age. Programme → *Graph status* runs the 12 graph probes; all 12 pass on the development and production installs.

## How it works

1. **Register.** A partner opens "Register a deal" on the portal and types the customer's domain. Batsy normalises the domain and checks it against the CRM index and all registrations. The partner gets exactly one of these answers:
   - "No conflict found."
   - "Needs review."
   - "Existing customer."
   - "You already registered this account."

   A rival partner and the vendor's own open deal both produce the same "Needs review", on purpose.
2. **Decide.** A fixed decision table gives each registration a verdict. The table has 7 rules, covers every combination of inputs, and the first match wins.
   - A clear domain is accepted automatically, with a 90-day window by default.
   - A conflict with an open deal is assigned to the deal's owner, who is @-mentioned.
   - A conflict with another partner goes to the partner manager.
3. **Live read.** The issue panel compares what the partner was told with the graph now. It shows the account, deals and owners, rival registrations, co-sell messages, the agreement and the audit trail. The agent accepts the registration as sourced or as co-sell (influenced), or rejects it with a reason. The partner only ever sees a fixed sentence.
4. **Protect.** Accepted registrations are protected for the window. Reminders go out at 14 and 3 days before it ends. A partner manager can extend a window once, on evidence. When a window expires, any rival registration waiting behind it gets a prompt.
5. **Credit.** When a linked deal closes won in the CRM, a credit line is written: 10% for a sourcing partner and 5% for an influencing partner by default. If the deal reopens or is marked lost, a reversal line is added. The ledger page exports the payout CSV and the attribution CSV, and can replay a period to prove the stored lines.
6. **Ask.** The Rovo agent "Partner desk" answers four questions from the same SQL rows the ledger page uses, and cites each request key as a link:
   - credit this period;
   - protections expiring this week;
   - why a request was decided;
   - what is waiting on an account executive.

## Tests

`npm test` runs **163 tests**, all passing (Node test runner). Among them:

- **Verdict table (B1):** all **192 input combinations** are checked against an independent oracle. Each gets exactly one verdict, and every verdict is reachable.
- **Partner-leak fuzz (B6):**
  - **1,500 portal checks and 600 portal detail reads**, with seeded secrets (rival names, owners, stages, amounts, dates), from a deterministic generator.
  - None of the secrets ever reaches a portal response.
  - Answers in the same class have the same shape and do the same repository work.
  - Every resolver refuses calls from the wrong surface.
- **Domain normalisation:** a 28-case corpus.
- **Credit and the rest:** credit, reversal and replay; CSV exports; connector payloads and graph mapping; CRM push; the Rovo actions.
- **Judge walkthrough:** the numbers quoted in the walkthrough, computed from the demo data through the real services.

## Honest limits

- **The graph refuses PII-classified fields.** Deal `accountName` and account `industry` are refused for apps. So Batsy links demo deals to accounts with an `acct:<domain>` token, and to owners with an `owner:<accountId>` token, both in the deal description. **Real Salesforce deals written by Atlassian's connector carry no such tokens, so through this API they can't be linked to an account.** On such a site, deals reach the index through the CRM push web trigger or the CSV import instead.
- **The graph read API does not return every field the connector writes.** Deal `amount`, `owners` and `entityExtendedValues`, customer-org `websiteUrl` and document `labels` are not readable. Workarounds:
  - **Amount:** taken from Batsy's own feed record of what it wrote (demo, push or CSV). If that is missing too, it is estimated from the partner's amount band. Estimated lines are tagged "estimate" and noted in the payout CSV.
  - **Owners:** read through the `atlassian_user_owns_deals` relationship, otherwise from the `owner:<accountId>` token.
  - **Domain:** taken from the account's URL host, the `acct:<domain>` external id, or the name.
  - **Partner on a deal and agreement labels:** carried as a `partner:<id>` token in the description and the title.
- **Connector permissions are workspace-wide.** A connector without an auth provider must scope objects to `ATLASSIAN_WORKSPACE`, so every licensed user on the site can see the demo CRM objects in Rovo search. Partners are protected by the app, not by graph permissions, because they never read the graph.
- **Indexed-object allowance.** Objects written by connectors count against the site's indexed-object allowance. Atlassian's pricing page and support page give different figures (1,000 and 100 per user per month for Standard), and we have not measured which applies. The demo writes 73 objects. The benchmark writes as many as you choose and deletes them again.
- **A CRM index that was never refreshed** downgrades every "No conflict" and "Existing customer" answer to "Needs review" until an agent refreshes it.

## Project structure

```
manifest.yml            Forge modules, scopes, functions
src/index.js            Resolver definitions (each bound to its surface) and event handlers
src/core/               Pure logic: domain normaliser, verdict table, partner-safe answers, rules, credit, CSV
src/services/           Portal, registrations, issue panel, ledger, admin, Jira and JSM REST
src/graph/              Connector writes, persisted queries, graph reads, demo sources, push, probes, benchmark
src/db/                 Forge SQL schema, migrations and repository
src/rovo/               Rovo agent actions (read-only)
static/app/             Custom UI (Vite + React) for all five UI modules
scripts/registerQueries.mjs   Registers the persisted Cypher queries
test/                   Node test runner suites
```
