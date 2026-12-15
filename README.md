# OrgKit

OrgKit is a self-hosted **Enterprise as Code** toolkit. A blueprint connects versioned components through named capability contracts. The same blueprint can be published and used inside another one. Contributors host signed packages in their own directories or web registries. Operators decide which publishers and executable adapters to trust.

**[1.37.0](https://github.com/JanWein/OrgKit/releases/tag/v1.37.0) · Stable v1 contracts · [MIT](LICENSE)**. Run Studio on a laptop or split the authenticated Hub, registry and execution worker across hosts. Keep your own keys, policies and infrastructure. No sign-up or central registry is required.

**Portable installation** · [Download OrgKit with prebuilt Studio](https://github.com/JanWein/OrgKit/releases/download/v1.37.0/orgkit-runtime-1.37.0.zip). [Verify the ZIP and open it](START.md) with Node.js 24. With Git installed, run `node examples/it-kit/studio.mjs --example` from the extracted directory. Follow a commit into a ticket and a team message, or make both approval decisions yourself in a fresh project. The demo uses local services and disposable data.

**New in 1.37.0** · [Review signed transfers in Studio](docs/edition-review.md). Run `node examples/project-directory/review.mjs my-review` from the runtime to try all four levels. Use `orgkit studio --transfer-policy trust.json` for your own signed files. You can export a parent draft pinned to the reviewed version without installing anything. [Anleitung auf Deutsch](docs/edition-review.md).

**Separate publishers** · [Publish an IT organisation with three separate keys](docs/publisher-layers.md). Each publisher reviews signed inputs and signs only its additions. The recipient can [adopt updates](docs/late-updates.md) and [recover after an interruption](docs/organisation-recovery.md). [Anleitung auf Deutsch](docs/getrennte-herausgeber.md).

**Reusable teams** · [Share just a team desk](docs/part-transfer.md) and supply your own Git source. Run `node qualification/part-transfer.mjs` to try the handoff, signing and restart with a disposable local project. [Teamvorlage übernehmen](docs/team-uebergabe.md).

**Project directory** · [Browse 16 signed project templates](examples/project-directory/README.md), pass a project code through a team, IT department and organisation, or [connect an imported organisation](examples/project-directory/README.md#connect-one-to-twelve-projects) to private Gitea repositories and Matrix rooms. [Deutscher Einstieg](examples/project-directory/START-DE.md) · [Teams einrichten](examples/project-directory/configure.html#de).

**Project setup** · Open [the project configurator](examples/projects/configure.html) from the extracted runtime. Save a private connection file in English or German. [Combine a Git checkout, tickets and a team channel](docs/projects.md#choose-one-project-and-keep-intermediate-revisions). For Gitea with a CI rule the worker [checks the approved revision again](docs/commit-status.md#before-the-first-issue-write) before creating the issue. [Deutsche Anleitung](docs/git-nachlauf.md#eigenes-projekt-mit-ticketdienst-und-teamprotokoll).

**Git reader** · [Test a Git reader](docs/git-cursor.md#test-the-reader-separately) with a short or full backlog. Inspect the recovery count and [check the upgrade boundary](docs/git-cursor.md#upgrade-an-existing-reader) before changing an installed adapter.

**New in 1.29** · [Keep up with Git during a ticket migration](docs/git-cursor.md). Run `node qualification/portable/recovery.mjs . --ordered --studio` with Node.js 24, Git and Python 3.12. Resume an interrupted transfer and review two commits that arrived during the pause. The optional Git reader leaves your working copy alone. [Deutsche Anleitung](docs/git-nachlauf.md).

**Scoped migration** · [Move one team's tickets](docs/migration-routes.md) while another team keeps a waiting notice. Run `node qualification/portable/history.mjs . --teams --studio` with Node.js 24, Git and Python 3.12. Try transferring Stock, then review the permitted change for Billing. [Deutsche Anleitung](docs/migrationswege.md).

**Shared tests** · [Compare Node.js and Python ticket components](docs/shared-tests.md). Run `node qualification/authoring.mjs --compare` with Node.js 24, Git and Python 3.12. Two teams use the same test cases, separate proofs and four local approvals from Git to team chat. [Deutsche Anleitung](docs/gemeinsame-tests.md).

**Signed tests** · [Test an existing signed project](docs/signed-suites.md). A separate publisher supplies cases for the Git revision, ticket queue and team channel. Run `node qualification/authoring.mjs --operate` with Node.js 24 and Git to verify the evidence, approve two local steps and check for duplicate delivery after restart. [Deutsche Anleitung](docs/signierte-tests.md).

**For contributors** · [Build a reusable part from several catalogs](docs/authoring.md). Import signed contracts and components, generate ticket and chat adapter starters and publish a blueprint that the receiving project connects to Git. Try `node qualification/authoring.mjs` with Node.js 24 and Git. [Deutsche Anleitung](docs/bausteine.md).

**Share a portfolio** · [Hand off a staged IT portfolio](docs/portfolio-handoff.md). Publish two signed blueprints using only team IDs and project codes. Another operator can adopt both versions with local Gitea repositories and Matrix rooms while the signing key stays with the publisher. Try `node qualification/staged-audit.mjs --adopt` with Node.js 24 and simulated endpoints. [Deutsche Anleitung](docs/portfolio-uebergabe.md).

**Combine test reports** · [Combine tests from several publishers](docs/combine-checks.md). Run `node qualification/install-blueprint.mjs --split` with Node.js 24 and Git. Three test blueprints check the commit, ticket list and team channel. Studio shows uncovered outputs and overlaps. The CLI verifies the signed reports together before installation. [Deutsche Anleitung](docs/mehrere-tests.md).

**Review permissions** · [Check what each adapter can do](docs/activation.md). Run `node qualification/install-blueprint.mjs --studio` with Node.js 24 and Git. Inspect the proposal for a Git reader, ticket tracker and team log. Approve the deployment, then decide separately whether to open the ticket and post the message. [Deutsche Anleitung](docs/aktivierung.md).

**Install a blueprint** · [Review all adapters together](docs/install-blueprint.md). A ticket tracker and team log can share one provider. Check every component output against a signed report before staging. Try `node qualification/install-blueprint.mjs --operate` to test a permissions change and recover a pending notice across a Hub restart. [Deutsche Anleitung](docs/installation.md).

**Reuse a design** · [Bring a blueprint from several registries into Studio](docs/intake.md). Run `node qualification/intake.mjs` to find missing publishers, verify six signed releases and build a two-team design without executing adapters. [Anleitung auf Deutsch](docs/uebernahme.md).

**Evaluate a component** · [Check a signed behavior report before installing an adapter](docs/behavior.md#releases-v1). Compare two Git readers against the same contract with [the five-repository trial](docs/exchange.md). A recipient can check releases, publisher keys and expected behavior without granting execution rights. [Anleitung auf Deutsch](docs/verhaltensnachweis.md).

**Operating a project** · [Protect open deliveries during an update](docs/deliveries.md#review-a-workflow-change). Studio shows which requests would lose their route. The Hub checks them again at approval. To try it locally with Git and Node.js 24, run `node qualification/portable/design.mjs . --separate`. A waiting team notice blocks teardown, survives an update and reaches its original destination. [Anleitung auf Deutsch](docs/auftraege.md).

**Hand a reviewed update to an operator** · [Pin the eleven dependencies of a portfolio](docs/updates.md) and compare the blueprint SHA-256 with the deployment proposal. [Deutsche Anleitung](docs/aktualisierungen.md).

**Check who reads the evidence** · [Portfolio Audit 1.3.0](https://github.com/JanWein/OrgKit/releases/tag/portfolio-audit-v1.3.0) includes an offline form, `accounts.html`, to assign one Gitea and one Matrix reader per team. [Verify the accounts](examples/portfolio-audit/READERS.md) before and after reading delivery records, even after the tokens change. [Deutsche Anleitung](examples/portfolio-audit/LESEKONTEN.md).

**Withdraw a witness key** · [Portfolio Audit 1.3.0](examples/portfolio-audit/KEYS.md) can check both checkpoint signers against a protected local list. Pin its SHA-256 separately. A withdrawn or unlisted signer stops verification before service access. This option requires the separate auditor. [Deutsche Anleitung](examples/portfolio-audit/SCHLUESSEL.md).

**Add a team while a notice is waiting** · [Verify the two deployments](examples/portfolio-audit/STAGES.md). From the extracted runtime, run `node qualification/staged-audit.mjs`. Billing keeps its original rejection and pending notice as Stock joins. The exercise uses local HTTP fixtures. The [separate auditor](https://github.com/JanWein/OrgKit/releases/tag/portfolio-audit-v1.3.0) needs only Node.js 24. [Deutsche Anleitung](examples/portfolio-audit/STUFEN.md).

**Check delivery after teardown** · [Portfolio Audit 1.3.0](examples/portfolio-audit/README.md) runs separately with Node.js 24. Save a connected portfolio proposal before approval. Compare its deployment with the installed adapters, approvals and worker records. A second reader can check the original Gitea issues and Matrix events after OrgKit disconnects. [Deutsche Anleitung](examples/portfolio-audit/ANLEITUNG.md).

**Connect several teams** · [Run 1–12 Gitea projects with separate Matrix rooms](docs/project-destinations.md). Each team has its own repository, CI rule and accounts. Review destinations in Studio, approve each ticket and message separately and share the signed blueprint without credentials. [Deutsche Anleitung](docs/projektziele.md).

**Keep and share a Git portfolio** · [Download Portfolio 1.0.0](https://github.com/JanWein/OrgKit/releases/tag/portfolio-v1.0.0) with the 1.12.0 runtime. Open `index.html` to configure 1–12 projects offline in English or German. Each project has a Git checkout, check report, ticket queue and team log. Decisions survive a restart. Another organization can [adopt the signed design](examples/portfolio/README.md) with its own local adapters and repositories. [Deutsche Anleitung](examples/portfolio/ANLEITUNG.md).

**Separate repositories** · [Give each project its own repository and check report](docs/connections.md) while keeping a shared, signed blueprint. With Node.js 24 and Git, run `node qualification/portable/design.mjs . --separate --studio`, open **company** as Operator and review the Support ticket in **Operations → Deliveries**. Studio identifies repeated instances by their local names. [Anleitung auf Deutsch](examples/project-transfer/VERBINDUNGEN.md).

**Design without execution access** · [Build a portfolio from signed project blueprints](docs/design.md) without installing adapters. Run `node qualification/portable/design.mjs . --studio`, sign in with the private demo file and choose **Prepare design → Review design**. Compare two teams with three. Operators can run a separate local deployment test with `--operate`. [Anleitung auf Deutsch](examples/project-transfer/ENTWURF.md).

**Interrupted deployments** · [Recover an interrupted deployment](docs/recovery.md) in Studio. Run `node qualification/portable/recovery.mjs . --studio` with Git and Python 3.12. The exercise stops a local worker after it imports two tickets, restores the Hub and worker together and leaves the decision to resume with two reviewers. [Anleitung auf Deutsch](examples/ticket-history/README.md#wiederanlauf-nach-einem-ausfall).

**Ticket history** · [Switch the ticket tracker from Node.js to Python](docs/ticket-history.md) without renumbering tickets or losing a pending notice. Run `node qualification/portable/history.mjs . --studio` with Git and Python 3.12. Use two Studio tabs to propose and approve the change. [Anleitung auf Deutsch](examples/ticket-history/README.md).

**Adapter development** · [Build a Node.js or Python adapter](docs/adapter-starter.md) from a verified component or capability. Choose **Create adapter** in Studio or use `starter adapter` from the CLI. [Implement the ticket queue with SQLite](examples/adapter-author/README.md) and run `node qualification/portable/adapter.mjs .` with Git and Python 3.12 to test two commits through separate ticket and team approvals.

**Switch the channel in a working Git project** · [Keep the original delivery receipts](examples/adapter-checks/HISTORY.md) · [Deutsche Anleitung](examples/adapter-checks/VERLAUF.md). Try two implementations of one history contract. Verify both signed editions from the team through the organization, finish a pending delivery and change the message provider. Export all eight blueprints without any private data or executable packages.

**Test your own implementation** · [Download Adapter Checks 1.3.0](https://github.com/JanWein/OrgKit/releases/tag/adapter-checks-v1.3.0). Run the same 32 steps against two ticket adapters or test two team channels that use different receipt formats. Check a local Git commit, replay deliveries and compare the signed report with a published adapter. Use a [verified channel in a signed team](examples/adapter-checks/HANDOFF.md) or try the Python channel inside a four-level organization with local Git and SQLite. [English guide](examples/adapter-checks/README.md) · [Deutsche Anleitung](examples/adapter-checks/ANLEITUNG.md).

**Recovery** · [Keep withdrawals in force after recovery](docs/revocation.md#recover-with-an-independent-denial-list). Try `node qualification/withdrawal.mjs` with Git installed. Restore an older project while its registry is offline. See a queued notice blocked, a ticket retained and a second project remain healthy. [Read the upgrade steps](docs/revocation.md#upgrading-to-17) before enabling the optional setting.

**Share a blueprint** · [Transfer a signed project](docs/transfer.md) with its exact dependencies across registries. Try `node examples/project-transfer/try.mjs` from the runtime to [review a local Git commit, ticket and team message](examples/project-transfer/README.md) inside a second organization. Check the same file with [Python](examples/interop/README.md). Recipients keep their own trust and execution decisions.

**Upgrading from before 1.5** · [Require a Gitea commit check](docs/commit-status.md) before requesting a ticket. [Follow longer tasks](docs/task-receiver.md), inspect the entire queue and withdraw future attempts. **Before upgrading**, [finish interrupted workflow applies and inspect open deliveries](docs/deliveries.md#upgrade-to-15). Older approvals cannot be reused.

Try the [German project lab](examples/project-lab/README.md) with two local Git commits. A second implementation of the commit check reads a local test report. Reuse its signed project blueprint inside a company and make the two approval decisions yourself in a separate workspace.

Publish [one contract, component or blueprint](docs/starter.md) from your own repository. The CLI can build a draft from an exact, verified release. It leaves keys and execution permissions with the publisher and operator.

**IT and project delivery** · Connect a Git revision to a reviewed issue and a team notice using [Gitea and Matrix](docs/projects.md). Or explore [sales, access reviews and reporting](docs/office.md) across two departments. The default packs add 15 components, nine capabilities and ten blueprints. The optional Gitea check adds its own capability and component. Existing deployments keep their installed adapters and publisher keys.


The onboarding example reads contacts from SQLite, segments them, prepares welcome drafts and writes a CSV. You can [swap in an existing service](docs/providers.md#connect-an-existing-system), [publish a new capability](CONTRIBUTING.md) or [connect an agent with project permissions](docs/hub.md#agent-access).

**Discovery and composition** · Run `npm ci` and `npm run market` to [search across independent indexes](docs/market.md), compare release digests and add a verified match to a draft. The [ecosystem acceptance ledger](docs/ecosystem-gaps.md) separates reproducible tests from open questions and external validation.

Try [the five-repository exchange](docs/exchange.md) with `npm run exchange`. A separate Python publisher signs two contracts. Two implementations share one of them, a project team publishes a blueprint and a second organization reuses it. The trial is fully local and controlled by one operator.

In Studio choose **Design from requirements** in the project menu to [compare executable architectures](docs/requirements.md). The same search works from a [requirements file](examples/requirements.json), the Hub API and MCP.

Contributors can [generate a read adapter from OpenAPI](docs/openapi.md) and [exercise a shared contract](docs/behavior.md) against different implementations.

Publishers can [re-sign a reviewed snapshot](docs/resign.md). Operators can [schedule a key change](docs/rotation.md), [deny releases offline](docs/revocation.md) and optionally [receive withdrawal notices using TUF](examples/revocations/README.md). Each organization keeps its own activation decision.

Open **Operating model** in Studio to [inspect responsibilities, workflows and data flows](docs/semantics.md) or export the design as JSON-LD. Use **Prepare release** to [share the blueprint with reviewed dependencies](docs/sharing.md).

**Offline catalogs** · After `npm ci`, run `npm run catalog:try` to consume [six signed releases](docs/mirrors.md), rebuild both adapters and run a nested blueprint from a verified local mirror. Add `-- --online` to download the same offers from the public sample. All sample keys are controlled by one operator.

Use the [standalone Python reader](examples/interop/README.md) to check a signed snapshot without OrgKit. [Compare two capability versions](docs/evolution.md) before publishing and [hand off an engineering blueprint](qualification/handoff/README.md) across two machines. Operators can use [renewable worker identities](docs/workload-identity.md), rehearse a [retained-data upgrade](qualification/upgrade-v1.mjs) and measure [Hub memory independently](docs/acceptance.md).

Run `node examples/it-kit/try.mjs` after `npm ci` to [combine Git, tickets, a team log and two generated readers](examples/it-kit/README.md). [Choose distinct sources](docs/requirements.md#choose-output-sources) for outputs that share a contract.

![OrgKit Studio showing the four-node onboarding graph and its audience configuration](docs/studio.png)

## Run the project workflow

Install Node.js 22.13 or newer, npm and Git. The local demo runs on loopback with an isolated Git repository and SQLite. A second operator approves changes and reviews each outgoing action. Nothing is posted to an external service by default.

```sh
git clone --branch v1.37.0 https://github.com/JanWein/OrgKit.git
cd OrgKit
npm ci
npm run projects
```

Open [127.0.0.1:4344](http://127.0.0.1:4344). Use the temporary planner and operator tokens from your terminal in separate tabs. Choose **project** for the [Git walkthrough](docs/projects.md) or **enterprise** to deploy thirteen components from five local publishers. To explore the standalone company diagram without tokens, run `npm run office:studio` and open [127.0.0.1:4343](http://127.0.0.1:4343).

![Project components in the visual builder](docs/projects.png)

See [verification and upgrade from 0.3](docs/one.md), the [operator walkthrough](docs/preview.md) and [release evidence](docs/acceptance.md). For version 1.37.0 verify the [named downloads](https://github.com/JanWein/OrgKit/releases/tag/v1.37.0) with the matching tag.

```sh
gh attestation verify orgkit-runtime-1.37.0.zip --repo JanWein/OrgKit --source-ref refs/tags/v1.37.0 --signer-workflow JanWein/OrgKit/.github/workflows/verify.yml
gh attestation verify orgkit-1.37.0.zip --repo JanWein/OrgKit --source-ref refs/tags/v1.37.0 --signer-workflow JanWein/OrgKit/.github/workflows/verify.yml
gh attestation verify orgkit-interop.zip --repo JanWein/OrgKit --source-ref refs/tags/v1.37.0 --signer-workflow JanWein/OrgKit/.github/workflows/verify.yml
gh attestation verify orgkit.cdx.json --repo JanWein/OrgKit --source-ref refs/tags/v1.37.0 --signer-workflow JanWein/OrgKit/.github/workflows/verify.yml
```

## Run Studio

Use Node.js 22.13 or later with npm. The example uses [Node's SQLite module](https://nodejs.org/api/sqlite.html). Some Node releases print an experimental feature warning.

```sh
git clone --branch v1.37.0 https://github.com/JanWein/OrgKit.git
cd OrgKit
npm ci
npm start
```

Open [127.0.0.1:4317](http://127.0.0.1:4317). The first start initializes the local example under `.orgkit/`. The three demo publishers are simulated locally with separate signing keys. No public service is contacted during deployment.

1. Select **Audience filter**. Set **Lifecycle stage** to **Lead**.
2. Select **Deploy**, inspect the four expanded resources and confirm deployment. The SQLite database contains five fictitious contacts. You should see two drafts and a two-row CSV summary. Returning the filter to **Customer** selects three. Nothing sends email.
3. Use **Deployment status** in the header to probe the live resources. **Save report** includes local resource directories. The export directory contains `contacts.csv`. The welcome directory contains `result.json`.
4. Add **Contact list** from the library. Select the filter and change **Source** to the new list. Or drag a connection between compatible ports. Double-click a wire to disconnect it. **Interface** shows the contracts and lets you expose outputs to a parent blueprint.
5. Choose **Code** to edit or download the JSON. The title menu opens an existing file, starts a new graph or restores the starting graph. Studio saves one draft per starting blueprint in browser storage. Download separate copies before switching projects.

Studio and the CLI share the default local deployment. Studio previews replacements and removals. **Deploy and remove** can delete data unless a retention policy covers the removed resource. Use a separate state directory for each organization.

## Try a team deployment

After `npm ci`, run `npm run team` and open [127.0.0.1:4320](http://127.0.0.1:4320). The launcher prints temporary demo tokens in your local terminal. Keep them private. Sign in as the planner to propose a change, then use a separate tab as the operator to review the exact configuration, approve the deployment and inspect the resulting event. This uses separate state from standalone Studio.

In a fresh team project, open [Sales follow-up](examples/follow-up.json) through the blueprint title menu, deploy it and select **Workspace operations → Deliveries**. The first export creates a task request. Inspect the payload and approve it to write one task to the worker's local SQLite database. The [walkthrough](docs/preview.md#approve-one-delivery) covers retries and updates.

The [Hub guide](docs/hub.md) covers running each service independently, OAuth access tokens, two-person approval, drift repair, API access, revision history and MCP. The demo runs all three listeners in one process on loopback.

## Run the same workflow from a shell

Run these commands from the repository root. `demo` is idempotent and keeps existing trust settings. On a fresh checkout, install dependencies first.

```sh
node bin/orgkit.js demo
node bin/orgkit.js catalog contacts
node bin/orgkit.js plan examples/onboarding.json
node bin/orgkit.js lock examples/onboarding.json onboarding.lock.json
node bin/orgkit.js apply examples/onboarding.json --locked onboarding.lock.json
node bin/orgkit.js status
node bin/orgkit.js actions
node bin/orgkit.js invoke sales contacts search examples/search.json
```

The checked-in blueprint selects three customers and the search returns Emilia Chen. The CLI emits JSON on stdout and diagnostics on stderr. A failing command exits with 1. An unhealthy status exits with 2. Run `node bin/orgkit.js --help` for all commands.

To try two nested blueprints, use a different deployment directory.

```sh
node bin/orgkit.js apply examples/enterprise.json --state .orgkit/europe
node bin/orgkit.js status --state .orgkit/europe
```

The sales hub passes European contacts to the outreach kit through a single port. To decommission only that second demo, run `node bin/orgkit.js destroy --state .orgkit/europe --yes`. To decommission the default deployment, omit `--state .orgkit/europe`. Destroy removes provider-managed data.

## Publish something new

```sh
node bin/orgkit.js create acme/notice ../my-publisher
node bin/orgkit.js plan ../my-publisher/blueprint.json --policy ../my-publisher/policy.json
node bin/orgkit.js apply ../my-publisher/blueprint.json --policy ../my-publisher/policy.json
```

This creates a local adapter and three signed releases in a fresh directory. The run writes `message.txt` and exports `"Hello from acme"`. The [contributor tutorial](CONTRIBUTING.md) covers packaging the adapter, issuing an update and publishing to a second installation.

| For | Read |
| --- | --- |
| Package authors | [Manifest, contract, version and registry specification](docs/spec.md) · [Manifest JSON Schema](spec/manifest.schema.json) |
| Adapter authors | [Provider protocol and conformance](docs/providers.md) |
| Operators | [Trust, governance, update and recovery guide](docs/operations.md) · [Policy JSON Schema](spec/policy.schema.json) |
| Teams and agents | [Hub, worker, registry and API](docs/hub.md) · [Security](SECURITY.md) |
| Contributors | [Start a publisher](CONTRIBUTING.md) · [Governance](GOVERNANCE.md) |
| Architects | [Research, design decisions and open questions](docs/architecture.md) |
| Reviewers | [Milestone evidence and test map](docs/acceptance.md) |

## Verify

```sh
npm run check:schemas
npm test
npm run test:ui
```

The integration suite uses a Python 3.9+ interpreter on `PATH` as `python` for the independent adapter test. The browser test uses a local Chrome, Chromium or Edge executable. Set `CHROME_PATH` if it is in a nonstandard location. Both suites create fresh local fixtures and use loopback networking.

Use `npm run drill` for an isolated backup and recovery rehearsal. Use `npm run qualify` for three minutes of mixed traffic across four projects. The [verification guide](docs/acceptance.md) includes the two-host exercise, open-source calendar tests and the limits of these measurements.

For a local CLI package, run `npm pack` and install the resulting tarball into your project. This repository distributes source directly. The package is marked private to prevent accidental registry publication.

**Trust boundary.** Standalone Studio is unauthenticated and for trusted single-user machines. Native adapters inherit their execution account's OS rights. Use test data and isolate workers. Keep signing keys, real secrets, deployment state and customer data outside source control and synced folders. Review the [operator guide](docs/operations.md) and [validation limits](docs/acceptance.md) before adding publishers.
