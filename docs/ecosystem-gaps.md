# Ecosystem acceptance ledger

Starting point [1.1.0](https://github.com/JanWein/OrgKit/tree/v1.1.0). Run `npm run check:schemas` and `npm test`. All 43 baseline tests passed on Windows with Node 25 and Python 3.12. The Docker client had no local daemon. The [tag workflow](https://github.com/JanWein/OrgKit/actions/runs/49114406735) exercised Linux containers. See [the evidence index](acceptance.md) for what those checks cover. Qualification runs by one maintainer are controlled tests.

An experiment with two `create testing/sample` installations produced six signed packages. The two profiles displayed four releases, omitted both standards and reported no naming conflict despite two different keys. The CLI accepts local profile documents. Studio compares an uploaded file but cannot use a verified match directly. The first dependency for a cross-organization trial is a way to find the standard and its implementations without merging trust domains.

## Evidence and next checks in priority order

| Priority and goal | Foundation inspected | Next evidence needed |
| --- | --- | --- |
| P0 · 1 Discovery | Registry HTTP and static reads, private namespaces, key-based profiles, locked updates and explicit grants | Search independently hosted indexes, detect conflicting identities, verify an exact offer against the local policy and import it into Studio. Keep working when a mirror fails. |
| P0 · 7 Execution | Ed25519 registry checks, policy and release pins, secret aliases, OAuth, restricted Wasm, offline Docker, native and remote execution, rotation and revocation tests | Require digest and key agreement at the discovery boundary. Check worker identity, network boundaries, key retirement, dependency evidence and compromised-publisher recovery across deployments. Independent assessment remains external. |
| P0 · 12 Independent reuse | Federation test shares one process and creates two publishers. The external Python test uses another provider protocol implementation. | Exercise A, B, C and both consumers with distinct repositories, registries, credentials and deployments. Record all ten steps including rejection, adoption and replay. Obtain separate evidence of external uptake. |
| P1 · 2 Interoperability | Capability ports, examples and lifecycle verification check shape and selected actions | Portable behavioral suites for independent implementations, negative vectors, contract evolution checks, migration and ownership, signed third-party evidence bound to exact releases. |
| P1 · 3 Contributors | One combined scaffold, SDKs, CLI publish, staged bundles and provenance claims | Start from an existing standard or external interface in a clean repository. Generate mappings, tests and a versioned release with useful diagnostics. |
| P1 · 4 Generic integrations | HTTP, Git, DAV, SCIM, MCP, containers and adapters in three languages | Demonstrate a generic interface importer and a reusable governed adapter against two distinct services. |
| P1 · 5 Composition | Explicit graph expansion, binding suggestions, SemVer and locks | Compare candidate architectures against requirements and hard constraints, surface gaps and alternatives, pass each solution through normal planning and review. |
| P1 · 6 Semantics | Domain metadata and explicit converters | Interoperate across namespaced models, expose ownership, roles, object identifiers, relationships and mappings to tools without a mandatory ontology. |
| P1 · 8 Operations | Reconciliation, retries, journaling, provider transfer, local standby, SQLite checkpoints and a recovery drill | Rehearse long-running external operations, fault recovery, upgrades and rollback with real retained data. Measure capacity and availability under failure. |
| P1 · 9 Studio | Editable graph, nested components, locks, proposals, delivery approvals and operational views | Review discovered releases, model requirements, inspect semantics and security, diagnose failures and prepare shareable releases while keeping signing authority separate. |
| P1 · 10 Agents | MCP lists catalog, plans, proposals, status, events and granted reads | Test policy-filtered discovery, semantics, architectural guidance and diagnostics with revocation. No AI dependency or authority escalation. |
| P1 · 11 Integrated proof | Isolated Gitea and Matrix, Nextcloud and Radicale workflows. SCIM uses a fixture. | Carry a real subsystem through independent sourcing, nested reuse, authenticated access, replacement, update and controlled failure in one trace. |
| P1 · 13 Community | Public MIT source, guides, governance, schemas, releases, provenance and security policy | Publish interop fixtures, external implementation instructions, issue templates, decision records and a repeatable external onboarding protocol. |

P0 work establishes the identity and publication boundaries used by the P1 checks. Each iteration records the decision, repeatable experiment and remaining limit here or in a linked report. Independent authorship, production operation and external security review require evidence from outside the controlled environment.

## Iteration 1 · Discovery and operator control

[Decision 0001](decisions/0001-independent-indexes.md) and [operating guide](market.md). The [market tests](../tests/market.test.js) now exercise three registry servers within one Node application, two HTTP indexes, public and private reads, signed capability and adapter discovery, deduplication, conflict detection, independent failure and the snapshot upgrade path. The [browser test](../tests/browser.js) inserts and removes a matching release in Studio. The [MCP test](../tests/mcp.test.js) discovers the standard using a scoped tool. Windows passed 48 tests. The services in the demo share one operator and process. The protocol is bounded, subject to omission and has no independent adoption evidence yet. Next use distinct repositories and service processes in a reusable cross-organization trial.

## Iteration 2 · Two organizations and a shared standard

The [controlled exchange](exchange.md) passed on Windows with five separate local Git repositories, five registry processes, independent signing keys and two deployment stores. All ten protocol steps and the extra recovery exercise passed. Two injected checkout failures exposed that testing a single shared path did not prove which provider failed. Each reader now has its own operator binding and a targeted negative check. The replacement and offline replay retained two distinct observations. The [Python publisher](../examples/exchange/vocab/publish.py) exercises independent serialization. Independent adoption, separate OS identities and external security review remain unverified. Next compare the behavior of implementations and help a consumer choose a valid graph from stated requirements.

## Iteration 3 · Architecture proposals

[Decision 0002](decisions/0002-recommendations.md), [guide](requirements.md) and [checks](../tests/recommend.test.js). The deterministic planner resolves shared requirements into a reviewed catalog, checks nested constraints, produces a lock and exposes alternatives through Studio, CLI, project API and MCP. The default CLI sample generated 32 candidate graphs and 28 passed validation in the initial demo. A clean deployment produced five drafts and five export rows. The agent test verifies that recommendation alone creates neither a proposal nor a deployment. Windows passed 53 tests and the mobile and desktop workflow. The search is bounded. It cannot certify publisher claims, optimize arbitrary business requirements or replace operator approval. Next make contract behavior and semantics independently reproducible.

## Iteration 4 · Contract behavior and evidence

[Portable suites](behavior.md) check port values, read-only requests, emitted events, replay, health and teardown. The five-repository run passed with two Git implementations and the same two independent contract cases. Three focused tests passed on Windows, including altered digests, expired evidence, denied writes, unexpected events and changes to expected business values. Scoped reports can be signed separately and matched against a fresh resolution. There is no independent assessor yet. A meaningful next step is to generate an adapter and its mapping from an external API and test the result against these contracts.

## Iteration 5 · Generate providers from existing interfaces

The [OpenAPI importer](openapi.md) turns fixed GET operations into standalone bundles with explicit field mappings and an optional shared contract. [Local trials](../tests/openapi.test.js) projected two differently shaped service responses into the same behavior suite. The bearer-protected list exercise rejected wrong types, excess records, redirects and a changed path. It retained only mapped output fields. The [integration trial](../qualification/openapi.mjs) runs on the real services in CI. The importer covers a limited read profile. Semantic equivalence and safe execution require separate review. Next expose publisher-defined meanings and provenance across connected applications.

The [CI qualification](https://github.com/JanWein/OrgKit/actions/runs/49124947439) passed with Gitea 28.4.0 and Nextcloud 35.0.4. Both reported suite digest `05964b917200c17b7229cbaee6cd725158a4c44aa39f32686a15075bfde7d817`. A Nextcloud fixture stopped before readiness on the first attempt. The failed job passed on rerun at the same commit. The original cause is unknown. The fixture now reports lifecycle state without printing container logs or secrets.

## Iteration 6 · Operating model and independently defined semantics

[JSON-LD model](semantics.md), [graph checks](../tests/semantics.test.js) and [project permissions](../tests/projects.test.js). The graph preserves separate publisher and blueprint claims, including competing field meanings, and passes an N-Quads conversion. Studio displays the two Git delivery approvals, concrete bindings and related business objects. Mobile download and the desktop walkthrough passed. All 61 Windows tests passed. These are design-time descriptions. They cannot prove that a real organization accepts the stated responsibilities or that two fields can be exchanged safely. Next close the gap between a working design and a reproducible release for another organization.

## Iteration 7 · Signed blueprint handoff

The [release workflow](sharing.md) and [decision 0003](decisions/0003-portable-selections.md) cover nested version, digest and signer constraints. A local consumer deployed the reviewed 1.1.0 CRM through a nested package with 1.2.0 available, used its own region input and denied the same blueprint when its provider grant was removed. Mobile Studio downloaded the exact reviewed manifest. The CLI refused a change after review. One full Windows run encountered a reset while reading project status. The [transport test](../tests/http.test.js) now checks bounded recovery and ensures that POST requests receive no automatic application retry. All 64 tests then passed. One synthetic team controlled the keys and the applications.

## Remaining priorities after 1.2

1. **Independent acceptance** · Use the [participation protocol](exchange.md#participate-independently) with external key holders, codebases and deployments. None of the controlled fixtures establishes independent uptake. Record real results separately.
2. **Execution and operations** · Separate worker identity and storage across organizations, test revocation under load, long-running service recovery and upgrade rollback, and obtain an independent review of the threat model. The current native execution model relies on operator trust.
3. **Consumption and diagnostics** · Test larger catalogs, improve conflict explanations, extend the measurements beyond the present local qualification window, and verify a retained-data upgrade across separate operators. The generic read importer, semantic profile and planner are intentionally bounded.

## Iteration 8 · Operational evidence after 1.2

The [1.2.0 release run](https://github.com/JanWein/OrgKit/actions/runs/49127714271) passed all ten jobs with 64 tests. Its 180-second mixed workload completed 10,836 requests without errors. RSS grew from 116 MiB to 321 MiB in a process containing the Hub and clients. The [separate Hub trial](https://github.com/JanWein/OrgKit/actions/runs/49128581006/job/151126068085) ran for 420 seconds on Linux with four projects and eight clients. All 20,220 requests succeeded. Hub RSS began at 104 MiB and varied between 261 and 263 MiB in the second half. The final window's used heap varied from 23 to 98 MiB. This isolates the measurement and shows a plateau in this run. It does not establish a general memory ceiling or continuous availability.

The [upgrade rehearsal](../qualification/upgrade-v1.mjs) retained an edited SQLite contact through a locked upgrade from 1.1.0, rejected the new sample under the old lock and verified recovery into separate storage. [Renewable worker access](workload-identity.md) passed a local test using two service identities, separate policies, concurrent status checks during revocation, credential renewal, invalid claims and teardown. Windows passed all 65 tests. Approval by independent operators, a managed identity provider, separate organizational security boundaries and longer production workloads remain external checks.

A [second run](https://github.com/JanWein/OrgKit/actions/runs/49129409141/job/151128706818) completed 17,190 requests without errors in 420 seconds. Hub RSS grew from 107 to 249 MiB, including growth from 234 to 249 MiB in the second half. The earlier plateau did not repeat. A longer soak and retained-object analysis are needed before estimating memory limits.

## Iteration 9 · Distinct sources for shared capabilities

The [IT exercise](../examples/it-kit/README.md) combines two generated OpenAPI readers with nested Git review, ticket and local messaging components. A 503 from the simulated Nextcloud endpoint affected only its own health check. Reapplying the design after restoring the endpoint observed the changed version and retained exactly one ticket and one message. One operator controlled all four namespaces. The real Gitea, Matrix and Nextcloud qualifications run separately.

In the original planner, four of the first five results for two directory outputs reused the same port. The optional [output source constraints](requirements.md#choose-output-sources) allow independent selection. The new tests cover two executed stores, denial by project routes, invalid overrides, MCP and a targeted lookup with 3,000 synthetic extra in-memory offers. The memory fixture measures candidate selection only. It does not measure large remote catalogs or signature verification. Windows passed all 67 tests and the mobile and desktop workflow. Physical data isolation still depends on the operator's grants and actual services.

## Iteration 10 · Exchange beyond the original machine

The [1.3 transfer](../qualification/handoff/README.md) moves nine signed records between two clean installations with separate data, approvals and provider files. Local runs exercised both phases, two commits, retained ticket history and an upgrade from blueprint 1.0.0 to 1.1.0. The CI jobs require different boot identifiers. Both are still under one maintainer's control. The [public sample](mirrors.md) combines three signed namespaces and the [standalone Python implementation](../examples/interop/README.md) reads the same registry files. A separate [contract comparison](evolution.md) flags potential migration risks. Windows passed all 78 Node tests. The Python trial accepted 15 releases from the CLI and rejected eight malformed cases. No outside operator participated.

## Iteration 11 · Publisher onboarding and verified catalogs

The [1.3.0 tag run](https://github.com/JanWein/OrgKit/actions/runs/49134543106) passed 12 jobs including the 78 Node tests, the separate-host handoff, the live Git and Matrix flow and provenance. The Hub served 27,180 requests over 420 seconds without errors. A fresh Windows installation from the named release assets read the three public sample listings over HTTPS, rebuilt both adapters and recovered the five-system IT example after a simulated outage. The three namespaces share one operator.

After 1.3.0, [a Git checkout test](../tests/checkout.test.js) reproduced two failures under `core.autocrlf=true`. New starters preserve registry objects and adapter bytes. Existing projects need the [attribute rules](../CONTRIBUTING.md) and reviewed original bytes. The [fingerprint command](market.md) computes the same publisher identifier for public PEM keys with LF or CRLF. Verification still requires a trusted channel.

The [catalog trial](../qualification/catalog/README.md) traversed 21 pages of 1,022 small synthetic releases from two loopback registries. A previous read fetched 511 manifests before discovering a bad signature at the end of the first index. The new reader validates selected index signatures first. That rejection now costs zero manifest requests. A Windows run with Node 25.2.1 read all 1,022 in 4,056 ms, then 1,023 after recovery in 3,582 ms. Two locked releases needed 50 ms online and 12 ms from the verified offline cache. Revocation still blocked a cached release. These observations cover one client on one machine.

## Iteration 12 · Changing keys and withdrawing installed code

A publisher can [prepare signatures](resign.md) over existing verified bytes. A consumer can [change keys](rotation.md) with a deadline for specific historical releases. The [live policy exercise](../tests/live-policy.test.js) withdrew the same adapter separately at a running Hub and worker. The affected deployments retained their data and a third project stayed healthy. Earlier proofs failed after key retirement. New proofs and an independently reviewed replacement grant worked.

The [optional TUF client](../examples/revocations/README.md) handled a root transition, expiry, altered downloads and replay under two local caches. After confirmation the new policy blocked the same cached selection that the original still allowed with the registry offline. A client that has never seen an update can still accept older, unexpired metadata. The 95 Node tests and four TUF tests passed on Windows. The separate Studio exercise checked the project ticket and related notice in desktop and mobile layouts. All test operators remain under common control.

## Iteration 13 · Contributions outside the core checkout

The [starter trial](starter.md) separates the contract, component and blueprint. Three locally controlled signing keys publish the releases. The consumer must still review executable code, and a nested package can preserve parent bindings. The value adapter rejects capabilities with actions or events. The [runtime decision](decisions/0005-runtime.md) and [separate consumer test](../qualification/portable/README.md) cover distribution and offline updates. The [IT demo](../examples/it-kit/README.md) provides a prefilled project with two local approvals, a Git commit, one ticket and the corresponding team notice. A second project remains empty for manual use. All fixtures share one administrator.

## Iteration 14 · Workflow authorization and delayed completion

Previously an approval could survive operator removal or a different resource behind the same blueprint port. The HTTP task example also reported completion for a 202 response. [Authorization tests](../tests/delivery-grants.test.js) now exercise account changes, signer rotation, rejection and redeployment. The [queue suite](../tests/delivery-queue.test.js) traverses 137 waiting jobs, checks cursor behavior during insertion and tests fairness for repeatedly deferred actions. Earlier open deliveries need [operator attention on upgrade](deliveries.md#upgrade-to-15).

The [interruption exercise](../qualification/delivery-restart.mjs) stopped two CLI processes between requests on Windows. The same delivery completed with one approval, one POST and one GET. The [task adapter](task-receiver.md) also preserves the earliest check time across a lost response. The [Gitea exercise](commit-status.md) uses a controlled CI account to publish a pending result followed by success. Human review remains necessary when a branch or result changes. A controller-issued status cannot establish that an independent build actually ran.

The first 0.3.0 upgrade run caught an overly broad restriction. A manual request awaiting its first decision lost eligibility on the original project revision. The [migration test](../tests/delivery-queue.test.js) now preserves only untouched manual requests matching the sole deployed revision at first verification. The original 0.3.0 test then passed with the edited record and isolated restore. In a separate [1.4.0 project upgrade](../qualification/upgrade-project.mjs), a previously approved notice could not be sent. A new commit and two new approvals produced a second ticket and exactly one notice. Both tickets remained after restart.

## Iteration 15 · Reuse the status contract outside Gitea

The [1.5.0 release run](https://github.com/JanWein/OrgKit/actions/runs/49146517624) passed all 14 jobs. A separate main-branch run failed in the Matrix test account setup when the CLI expected a password argument. A generated password beginning with a dash reproduces that parsing failure. A [fresh run of the fixture](https://github.com/JanWein/OrgKit/actions/runs/49146517569/job/151186262643) passed. Subsequent exercises use hexadecimal values with the same 32 random bytes.

The [project lab](../examples/project-lab/README.md) runs its own local read adapter with the Gitea reader's contract. A failed test and a pending observation produced no request. A successful test of the second commit led to one waiting review. A separate project used the signed blueprint as its engineering department and recorded a ticket and team message. The other project still had empty stores and an open review. A Windows browser run confirmed both decisions, the commit, the operating model and the result at 390 pixels. The operator assigns the root's domain model explicitly. This is a controlled exercise using two local publisher keys.

The [during-write drill](deliveries.md#reproduce-the-interruption) interrupted the Hub after a local receiver committed the POST and before sending a response. On Windows the restored copy sent a second POST with the original key, then a GET. The receiver kept one effect. The exercise reuses the same host, policy, account mappings and receiver database.

## Iteration 16 · Transfer exactly one multi-publisher project

The earlier two-host trial reconstructed packages from parsed objects. This could change a publisher's signed bytes and required custom code in the receiving organization. A registry mirror also included unrelated releases. [Decision 0007](decisions/0007-blueprint-transfer.md) describes the new selection and transport boundaries.

On Windows, the [portable exercise](../qualification/portable/transfer.mjs) used three Git repositories and public CLI commands, removed the publishers' directories, rejected planning before approval and then deployed two instances. The [project receiver](../examples/project-transfer/README.md) imported twelve releases, verified both programs against the local runtime and required separate approval for a ticket and a team notice. The Python reader verified the same file. A fresh export from the receiving side reproduced the exact bytes. Static checks now share the planner's workflow mapping validation after a mismatched field and an unknown condition passed the first implementation. Real inputs, grants and service behavior still require a local plan and execution tests.

## Iteration 17 · Keep withdrawal decisions through recovery

An offline adapter could still run for status or teardown after its component was withdrawn. Restoring a pre-incident policy could also re-enable the release. A [live regression](../tests/live-component-revoke.test.js) exposed both Hub and worker paths. Denials now cover the component separately from the adapter. A guarded client checks remote removals before the first destroy call. The worker binds subsequent calls to its last verified apply target. [External denials](revocation.md) preserve approved withdrawals outside the deployment checkpoint. A separate defect surfaced when a healthy empty reports directory disappeared on restore. New backups record and verify empty leaves.

In one controlled Windows run the [Git project exercise](../qualification/withdrawal.mjs) observed its first denial 70 ms after the approval command returned. An old checkpoint with unchanged policies and an offline registry retained one ticket and one report. No notification was sent. The access-review project still worked. In the [TUF trial](../examples/revocations/README.md) two local operators took 4.10 and 3.56 seconds from download start to their first rejected lock, including process startup and simulated review. Both rejected that lock after recovery. These measurements describe individual runs under common control. Operator response time, cross-domain adoption, distributed races, external rollback protection and long-term availability remain open.

## Iteration 18 · Implement an existing contract outside the platform

The value starter rejected a ticket queue with actions and events. Generating from the queue contract alone also lost the component's Git input and the port names in the project workflow. The [new adapter starter](adapter-starter.md) supports either a standard or an exact component. In the [portable exercise](../qualification/portable/adapter.mjs), a Python author reused the Git and messaging interfaces, signed a new queue implementation and published a desk blueprint. Two revisions reached the team log after four approvals. A modified handler and unauthorized requests were refused. A [second test](../tests/repeated-flows.test.js) exposed duplicate grants for the same contract on two ports. Installation and replacement now keep both connections and grant the shared flow once.

The [round trip](../tests/starter-migration.test.js) preserved text edits and both retained copies between generated Node and Python implementations. The queue's `opened` count cannot transfer the underlying history, receipts or pending messages. Moving a live queue still requires a separate data contract and a recovery rehearsal. Studio and CLI generate code under one maintainer's control. The local authors and consumers provide no evidence of external adoption.

## Iteration 19 · Preserve work across a component replacement

A ticket could be durable before its event reached the Hub. Its original queue exported only a count. The [companion contract](decisions/0010-snapshot-contracts.md) separates the normal port value from reviewed migration data. The [engineering blueprint](../examples/ticket-history/engineering.json) uses the unchanged Git and team interfaces. The [portable trial](../qualification/portable/history.mjs) checks one pending announcement across a provider change, the opposite transfer after another ticket, four consecutive ticket numbers and two retained source stores. The [Studio guide](ticket-history.md) covers a manual transfer and recovery.

The first replay experiment accepted a different project after a successful import. The [adapter tests](../tests/ticket-history.test.js) now require project membership on replay and verify the 1,024-record boundary. Two further checks cover a [new delivery after review](../tests/transfer-deliveries.test.js) and an [incorrect target readback](../tests/snapshot.test.js). A failed copy can leave pending state and earlier side effects. The trial keeps Git stable during each transfer. Other writers, services on different hosts and external organizations are outside this result.

## Iteration 20 · Review an interrupted deployment after a restart

The Hub used to keep a pause reason and the last successful revision. Neither could recover the approved design after a process restart. A failed revision write could also leave a new route active with work that the previous revision did not recognize. The [Hub](decisions/0011-hub-recovery.md) now stores one interrupted attempt per project, checks the current bindings and requires a fresh review under current permissions. A [failed success audit](../tests/ledger-recovery.test.js) leaves the same recovery path available. The [route tests](../tests/recovery-routes.test.js) cover stale approvals even when the resource state stays identical.

In the [Git project exercise](recovery.md) the Python worker imports two tickets before stopping. The Hub cannot verify the copy. A coordinated backup preserves both sides. A fresh proposal resumes the interrupted change, and the next commit produces ticket 3. The exercise uses stopped writers and the same loopback endpoints. It does not cover simultaneous changes in an external service or independently administered backups.

## Iteration 21 · Let another team publish a larger architecture before installation

After importing a signed Git project in 1.10, a second team could scaffold a company blueprint but `prepare` stopped at the denied Git provider. The [design check](decisions/0012-design.md) can now resolve signed dependencies, inspect connections and prepare the same pinned bytes as an equivalent authorized plan. It works in [Studio, CLI and Hub](design.md). An agent can request a reduced report. The recipient still chooses the trusted sources, values, adapters and permissions.

The [controlled exchange](../qualification/portable/design.mjs) turns a review project into a portfolio, signs two versions and adopts each inside a company after removing the author directory. The old snapshot remains usable. In the [optional deployment](../qualification/portable/operate.mjs) the operator verifies adapter bytes and prior grants before the upgrade. Existing approvals, a rejection and the resulting records survive a restart. The three projects read the same test commit. This proves neither separate administration nor readiness for arbitrary native code.

## Iteration 22 · Run the same signed project against separate repositories

The 1.11 trial selected one credential map for every instance of a provider. All Git readers lost access together. [Resource connections](decisions/0013-resource-connections.md) now let the operator select references by full path and package. Review, execution, stored resources, delivery checks and remote workers use a digest per selected connection. Changing the contents of a secret file did not change its reference in the [rotation test](../tests/connection-runtime.test.js). For a repository or report, the operator can now pin the path directly. The filesystem and the meaning of credentials remain under operator control.

The [three-project trial](../examples/project-transfer/VERBINDUNGEN.md) uses three real Git repositories in separate local directories, with one Hub, a shared blueprint, separate records and a change to Mobile alone. Studio labels repeated cards and nested entries with the local IDs used in these paths. The original shared-connection trial remains available. The [interop examples](../examples/interop/README.md#check-worker-connection-pins) let another implementation check the wire digests.

## Iteration 23 · Operate and transfer a persistent project portfolio

The original multi-repository exercise ended with teardown and used a fixed project name. [Portfolio](../examples/portfolio/README.md) preserves outcomes between sessions. Its [check component](../examples/portfolio/check/component.json) implements the existing Git status contract for operator-supplied project codes. The add-on uses the published runtime through CLI commands and the Hub API. The [offline editor](../examples/portfolio/index.html) separates public project identifiers from private paths. A checkout replacement invalidates the installation review or blocks startup, subject to the limits of filesystem identities. Changes during an active session are outside this check.

The receiving organization verifies the sender's key and digest, imports twelve signed releases without execution rights and proposes deployment under a local wrapper. Its operator signs local adapter bytes separately. The [test scenarios](acceptance.md#portfolio-with-runtime-1120) include a restart, a recipient ticket and forwarding the original portfolio. The packaging and simulated handoff remain under shared administration. Signer continuity for subsequent releases, revocation after handoff, monitoring active checkouts and a measured migration with live customer data remain open.

The receiver trial uses a private revocation list when no operator list is configured. A withdrawal of the ticket package after preview must block either transfer before any destination appears. An unrelated withdrawal stays in the receiver policy and out of the re-export. This test simulates policy changes locally. It does not measure delivery of revocations to operators.

## Iteration 24 · Connect a signed portfolio to separate Gitea repositories and Matrix rooms

The local portfolio shared a design while each receiver supplied private paths. For remote services, provider-wide addresses still forced every project to use the same endpoint. [Per-resource destinations](decisions/0014-resource-destinations.md) now let a reviewer see the exact repository and room, and a worker reject a changed binding. Existing policies keep their original pins. The [connected portfolio](project-destinations.md) packages four capability definitions, four components and three nested blueprints. Each receiver chooses CI rules, grants and actual services under a local wrapper.

The [verification procedure](acceptance.md#runtime-1130) distinguishes a twelve-project design, simulated HTTP delivery and two projects on disposable services. These installations share an administrator. The local and connected portfolios use separate templates.

An approved request could wait long enough for a new commit or a failed build. The [portfolio ticket writer](../examples/projects/checked-issues.mjs) now uses the issue account's existing read permission to check the revision and CI before creating a ticket. It records the attempt only after the checks pass. After an uncertain attempt the writer can only look up the issue. This avoids a second creation when a response is lost. No transaction spans those reads and the Gitea write. Preserving an operator's decisions across a service migration and proving third-party adoption remain open.

The first attempt to share implementation code with the existing project adapter changed the file digest expected by the signed transfer fixture. A portable installation caught the mismatch. The portfolio now installs its own writer using the Node SDK and the monitor's status validator. The [compatibility check](../tests/project-portfolio-release.test.js) retains the original adapter hash. No earlier signature, authority or trust decision changes.

## Iteration 25 · Check a ticket adapter before accepting a published release

The starter could detect a changed handler but could not tell whether it reopened a ticket on retry. The capability exercise covers reads and events. [Adapter Checks](../examples/adapter-checks/README.md) adds an optional suite for a generated project with synthetic dependencies, writes, refusals and operation replays. A standalone tool keeps the existing capability profile and runtime unchanged. The included Node.js and Python implementations gave 27 accepted results and five expected refusals each. Reversing the sort order in an otherwise valid handler failed at `tickets-newest-first`.

Two signed test releases produced identical file lists in the install preview while selecting different entry points. A recipient can now check the selected signed bytes, runner and entry point against a reviewed project before granting access. The [acceptance procedure](acceptance.md#adapter-checks-100-with-runtime-1130) follows the selected release into a nested Git project. The Python verifier accepts a locally supplied plan. It cannot establish the catalog state or origin of the test run. Signing and verification remain separate from deployment authority.

## Iteration 26 · Review component and blueprint updates in an existing design

Two signed test portfolios had three resources and two workflows each. Upgrading one reference made a team notification automatic. Counting resources missed the change. The new [review](updates.md) follows resolved routes, forwarded inputs, approval rules and release identities. Recipients can compare two verified catalogs before saving a separate draft. The local Git trial preserves an earlier refusal and Web records while adding Support. The comparison covers design dependencies only. A deployment lock, service credentials and the actual adapter installed by another operator may differ.

## Iteration 27 · Match an update to an operator plan

With the same `^1.0.0` request, design review selected 1.1.0 and the previous deployment retained 1.0.0. A [pinned handoff](updates.md#pin-resolution) now keeps the initial catalog's selections in unchanged branches. An incompatible deployment preference blocks planning until the operator explicitly replans. A second trusted signer for the same package bytes fails at apply. The three-repository exercise checks eleven requests, the active lock and prior workflow decisions. An offline Python client also compares the proposal with the reviewed file. [Acceptance steps](acceptance.md#runtime-1150).

## Iteration 28 · Check the delivery record against the installed portfolio

The previous service trial looked up recent issues and messages under the same accounts that created them. The recent actions also stop at twenty receipts. The [separate auditor](../examples/portfolio-audit/README.md) follows one approved revision through the full local receipt tables, event sequence and operator decisions. It checks the reference worker files, Git check rules and destinations. Review and receipt digests travel separately from the evidence. A reader uses locally approved endpoints to look up each exact issue and event, including after decommissioning. [Decision and limits](decisions/0017-portfolio-audit.md) · [reproduction](acceptance.md#portfolio-audit-100-with-runtime-1150).

The [controlled service job](https://github.com/JanWein/OrgKit/actions/runs/49204571234/job/151369736934) matched both tickets and both notices with separate observer accounts after restart and teardown. It refused a live capture, changed adapter, edited receipt and incorrect review digest. The first workflow audit flagged missing descriptions for the tag signing permissions. The descriptions were added and the same audit passed locally. This trial uses one administrator and disposable data.

## Iteration 29 · Keep control of outstanding work across revisions

The deployment review covered the resource graph but a planner could propose removing a workflow and an operator could then approve a delivery on that workflow without invalidating the proposal. [Decision 0018](decisions/0018-delivery-review.md) binds open work on retiring routes to the Hub review. Operators can enable a project guard for ordinary changes and teardown. [Studio and API procedure](deliveries.md#review-a-workflow-change) · [reproduction](acceptance.md#runtime-1160).

In the three-repository Windows trial the Hub blocked teardown, preserved the waiting Web notice and the original Mobile rejection, then completed the original Web request after Support joined. The separate Python comparison accepted both handoffs and rejected the altered lock. A legacy test reproduced a spurious conflict when reading metrics created an empty confirmation table. Missing confirmation rows now compare identically before and after that read. A two-team fixture rejected two stale plans after approval and verified the retained ticket and notice pairs. Each trial used one administrator.

## Iteration 30 · Assess an adapter before installation

Two approved signing keys could sign identical package bytes. An unpinned test harness accepted the old behavior v1 proof after switching the trusted publisher. Recomputing the deployment lock did not detect the difference. A recipient also needed a local installation to make the comparison.

[Decision 0019](decisions/0019-release-evidence.md) introduces an opt-in predicate. A reviewer can now compare the exact component, capability, nested dependencies and adapter signers with a catalog without execution grants. Each vector must also satisfy the schemas of the nested components. An installation check still has to recompute the case locks. The separately packaged Python verifier can compare an endorsement offline with a previously approved statement and digest.

In the [controlled exchange](exchange.md#follow-a-signed-review), two different Git readers passed the same two cases. Both proofs matched catalogs without providers and the original installations. A different reviewer pin failed. Updating just one reader invalidated its previous installation comparison. The other reader's proof still passed. The [reproduction](acceptance.md#runtime-1170) uses separate keys under a single administrator. Human independence, trust in the test observations and production suitability remain unverified.

## Iteration 31 · Bring an unbundled blueprint into a recipient workspace

The [public sample](mirrors.md) advertised two outputs and no required bindings. In a clean 1.17 consumer the first design attempt reported only the missing version contract. Once that publisher was accepted, the second reported the missing Nextcloud component. Even after all three imports the consumer still needed a local parent to avoid trying to publish the same release twice.

The [intake command](intake.md) now reports missing branches in one pass, verifies the signed manifests and preserves the exact dependency choices in an optional local parent. The [qualification](acceptance.md#runtime-1180) loaded six releases from three indexes locally and over HTTPS. Both trials withheld execution, detected a changed mapping and reused the same published project twice. The first adapter trial exposed an incorrect argument position that treated the expected kind as a dependency pin. Correcting it restored both valid selections and the wrong-kind rejection. A separate Git exercise verified a behavior proof using the recipient's grant-free catalog.

## Iteration 32 · Install the reviewed components of a blueprint together

The 1.18 single-component installer accepted the ticket release and refused the channel release at the same provider. Combining the names and digests by hand made the evidence comparison pass. [Decision 0021](decisions/0021-blueprint-installation.md) records why a fresh policy is preferable to adding releases to a previously privileged grant.

[Blueprint installation](install-blueprint.md) groups the exact releases and connected input contracts. The checked mode verifies the leaf output behind every tested export. A signed sibling with the same contract cannot supply the missing observation. On Windows the [trial](acceptance.md#runtime-1190) exercised three components, two providers and six cases. A second trial using the same program under two signer identities rejected a swapped mapping and recovered a pending team notice across a Hub restart. The operator approved two separate deliveries. The Hub created one ticket and one message. These are local observations with disposable identities.

## Iteration 33 · Review execution rights at the receiving organization

The [activation review](activation.md) rechecks the completed installation, inventories and claims before comparing local permissions. The [German exercise](aktivierung.md) changes a URL path and then a secret reference without contacting either service. An unnecessary credential can still pass structural checks. Operators must decide whether it belongs there.

Two [Hub tests](../tests/activation-hub.test.js) exposed gaps. An interrupted first deployment can leave resources before a revision exists. A changed policy approved against identical code and draft could also change rights on an older deployment. The Hub now checks interrupted work and binds each activated revision to its own approval. [Decision 0022](decisions/0022-activation-review.md) records the opt-in boundary.

In the [controlled Windows trial](acceptance.md#runtime-1200) the Studio operator saw two direct reads and two workflow writes. Deployment and two delivery decisions produced one ticket and one message for the tested commit. The automated variant refused a changed grant across a restart. One earlier attempt reported an unspecific Git failure. Two repeat runs and 15 separate Git reads passed. The cause remains open. All identities and services in this trial have one administrator.

## Iteration 34 · Show recipients which output checks are missing

The [checklist](plan-checks.md) follows aliases to physical ports and includes internal outputs. Studio and the optional agent view describe requirements. The offline CLI verifies the recipient's files with the same verifier as installation. A repeated component version can share a proof across instances. A distinct output or release cannot. [Decision 0023](decisions/0023-evidence-checklist.md) explains the trust boundary.

The [Windows exercises](acceptance.md#runtime-1210) advanced from zero to two to three verified Git project outputs. A controlled restart retained a waiting notice and the two approvals led to one ticket and one message. The two OpenAPI readers shared a contract and required separate reports. Studio exported the unchanged design and a template with two distinct export names. Gitea and Nextcloud responses were simulated. Test roles and keys had one administrator. The Git exercise now distinguishes a missing executable, timeout and unsuccessful setup, and observes HEAD separately on later failures. This does not explain the earlier intermittent failure.

## Iteration 35 · Share signed test blueprints between publishers and recipients

A hidden output, a shared provider or a duplicated export made it difficult to select the right tests. [Signed test blueprints](harnesses.md) reuse the verified local catalog. A local parent pins the publisher's child and all dependencies. The recipient controls file names, adapter mappings and reviewer decisions. [Decision 0024](decisions/0024-portable-harnesses.md) explains the subject and authority boundaries.

The [Windows exercises](acceptance.md#runtime-1220) selected the three-output Git desk and both OpenAPI readers. Replacing the commit or swapping the version fixtures invalidated the proof. A waiting team notice survived restart and separate approvals produced one ticket and one message. The Gitea and Nextcloud responses were simulated. Test roles shared an administrator. A large-suite regression forced the page to stop early and verified that all eight matches remained reachable. Studio and the agent client follow the returned cursor.

## Iteration 36 · Prepare separate tests and verify their reports together

The recipient of a Git, ticket and chat blueprint had to choose tests individually and merge local file references by hand. [Ordered selection](combine-checks.md) shows gaps and overlapping assignments. Each test can run with only its own pinned providers. The initial split trial failed on a missing test-only publisher in the deployment. Three separate test environments now cover six cases. The signed reports survive rebasing into a combined list even when the local filenames coincide. Changing an input path after review or swapping the fixtures fails. The [controlled exercises](acceptance.md#runtime-1230) cover separate keys under one administrator.

Verification also exposed a role conflict. A valid endorsement for one output could use the publishing key of another test. The installer, planner and combination command now compare reviewer keys against all selected releases. Both submission orders fail in the regression test. [Decision 0025](decisions/0025-combining-checks.md) records why we keep the endorsements separate. A match cannot establish that the suite supplies all mandatory inputs. Observing an output cannot establish write idempotency, external delivery or configuration equivalence across instances.

## Iteration 37 · Preserve a team decision as the next project joins

[Two signed checkpoints](../examples/portfolio-audit/STAGES.md) now cover the first deployment and a planned expansion. The [local exercise](acceptance.md#portfolio-audit-110) preserved a rejected request with zero attempts and an approved ticket whose notice was waiting. After restart the notice completed and the new team obtained its own ticket and notice. The original single-revision mode still requires completed pairs. A second operator can use the standalone examiner with separate reader accounts after teardown.

The first version of the check let a reserved team's credential reference change if the operator also updated its connection pin. The examiner now commits to every provisioned reference and checks the full second lock before recommending approval. The [planning test](../tests/stage-continuity.test.js) rejects a changed reserved connection pin. The separate end-to-end exercise refuses fourteen inconsistencies. The commitment does not detect a change to the token behind a fixed reference. [Decision 0026](decisions/0026-portfolio-checkpoints.md) describes the custody boundary.

The first connected run exhausted the trial Synapse server's login budget while setting up the extra observer accounts. The [connected exercises](../qualification/projects.py) now use separate, freshly provisioned Gitea and Synapse instances with their default limits. This also keeps preexisting tickets and rooms out of the expansion test.

## Iteration 38 · Let another operator adopt both signed releases

A complete portfolio could already be adopted without the private signing key. An operator starting with a subset still needed to sign a new release. The [publisher](portfolio-handoff.md) now needs only project IDs and codes. Another machine can verify the initial and full transfers before it writes local adapter grants. A controlled test removed the publisher and handed public files to two recipients. Each configured its own connections. A separately signed initial design with swapped team exports passed general transfer verification. The reference profile caught the wrong mapping. [Decision 0027](decisions/0027-staged-handoff.md) describes the two checks.

This profile still assumes one publisher for the connected stack. The [five-repository exchange](exchange.md) exercises separate publishers in a controlled setting. Combining those boundaries with an independently maintained service integration remains a priority. The two-team exercise alone cannot establish that the issuer and recipient are independent.

## Iteration 39 · Withdraw a checkpoint witness

An unchanged signature and its original key pin survived an administrative withdrawal. [Portfolio Audit 1.2.0](../examples/portfolio-audit/KEYS.md) supports a protected local list. The local two-stage trial rejected three uses of withdrawn keys and two byte changes to the policy before service readback. A newly authorized second witness can sign the same checkpoint after independent review. Changing the first witness breaks the downstream link. [Decision 0028](decisions/0028-witness-policy.md) records the limits.

## Iteration 40 · Reuse contracts and incomplete blueprints across catalogs

A ticket author needed a deployment blueprint and an adapter decision to bring a signed contract into a new workspace. The ordinary design command then refused the existing desk blueprint because it expected the enclosing project's Git revision. The portfolio publisher had a custom workaround for just this blueprint.

[Authoring intake](authoring.md) now collects individual verified contracts, components and blueprints without code. A part can use a preview of the parent interface. The full project still has to connect the actual port. Reviewing two projects exposed a second problem. A shared child's dependency could appear only once even when each parent pinned a different version. The review now identifies the originating root on every link. A regression test checks both orders.

The controlled four-publisher trial reaches a complete pinned design with two approval workflows. Its adapter starters still need implementations. The connected IT portfolio continues to use the established publisher profile. A trial with separate keys under one operator establishes neither independent maintenance nor independent adoption.

## Iteration 41 · Test the original signed releases

The trial in iteration 40 could finish a design without supplying any data for the required behavior checks. Reissuing the contracts would have broken existing pins. A new [test Blueprint](../examples/projects/blueprints/behavior.json) carries the Git, ticket and team channel vectors. Selecting it leaves seven original pins intact. The policy records the test issuer and export. A test publisher cannot introduce another component or replace an embedded suite. A failing native provider could also echo test inputs through its error text. A regression case now checks redaction on release exercises.

The [controlled exchange](signed-suites.md) separates test execution, endorsement and receipt. It exercises read operations and initial events. A separate activation checks the two writes and restart behavior. All roles use the same local operator and the native implementations share source. An approved read example says nothing about write safety or different implementations. The current one-assignment-per-contract rule needs evaluation with multiple implementations deployed together.

## Iteration 42 · Compare two ticket implementations

The same queue contract can now be checked against both an existing Node.js component and a separately packaged Python component. Each test publisher signs its own wiring. The [operator](shared-tests.md) chooses the assignments explicitly. Alias resolution, matching vectors and matching fixture digests prevent results from being credited to the other release or compared on different inputs. Studio and MCP project the exact component output. The default single-assignment path is preserved.

The two-team trial covers initial reads, a Git event and separate approvals for ticket and message delivery. Both test queues start empty. The trial supplies its own keys and runs trusted native code under one administrator. It leaves concurrent writes, data migration, production isolation and independent adoption unproven.

## Iteration 43 · Transfer Billing while Stock is waiting

The [team blueprint](../examples/ticket-history/teams.json) uses the same tracker release for both projects. A contract-wide permission could cover either one. [Directional approvals](migration-routes.md) bind the resource, port and signed releases. The trial moves Billing's unannounced ticket to Python while Stock keeps the original pending delivery in the Hub. Resolve work on affected routes before an [in-place upgrade](../tests/history-upgrade.test.js).

Two additional failure cases changed the implementation. A tracker could consume an outstanding event without a replay ID. The 1.1 reference handlers now require one. A pending transfer could discover changed route consent only after re-export. The journal now checks a separate route digest before execution. The [remote exercise](../qualification/portable/recovery.mjs) tests a refused preflight and interruption after import. One local administrator controls keys, stores and workers throughout.

## Iteration 44 · Keep ports in place while connecting components

An [intermittent failure](https://github.com/JanWein/OrgKit/actions/runs/49318399857/job/151754581300) in the 1.28.0 editor test led to a reproducible timing case. In the packaged desktop example the target moved about 137 pixels during a press after opening the inspector. A successful planner response does not imply a settled view.

Studio now starts its scheduled fit directly from measured node bounds. A port press or manual zoom cancels a pending fit or stops its animation. The [browser checks](../tests/browser.js) cover the stationary target, the original drag and manual fitting. Repeat with screen readers, other browsers and touch input before drawing wider conclusions.

## Iteration 45 · Recover while the Git tip advances

Adding two local commits while the imported ticket history was paused caused a recovery request to return HTTP 400. The new Git head was absent from the transferred history. Manually selecting the old commit and replaying the two new revisions in order worked on the released runtime. [Decision 0033](decisions/0033-source-checkpoints.md) records why changing the checkout or weakening snapshot checks was unsuitable for users.

The [optional source profile](spec.md#source-checkpoints) holds a confirmed observation during review and replays an unfinished one on retry. Its [Git reader](git-cursor.md) follows first parents without switching the working copy. A second fault between the reader and the tracker exercised the original observation and operation ID on restart. The two later commits reached the tracker in order. All four tickets and four notices had individual approvals. An unrelated notification could remain outstanding.

The [paired restore tests](../tests/checkpoint-retry.test.js) also check disagreements between the controller and event store. Resolving a job during a failed apply must not let the source overtake a replaying consumer. The [negative case](../tests/checkpoint-backpressure.test.js) exercises that transition. The legacy head sample remains available.

## Iteration 46 · Distinguish Git read failures and verify a full backlog

A local 1.29.0 reader stopped after at least 384 verified commits in a 1,024-commit backlog. The [second Windows trial](https://github.com/JanWein/OrgKit/releases/tag/v1.29.0) took 22 minutes 49 seconds and needed nine external retries. The old message did not distinguish a child timeout from an inaccessible checkout or SQLite failure.

The [reader now shares one retry across its Git commands](decisions/0034-git-read-timeouts.md) and records recoveries with the original operation. A [stalled command test](../tests/git-cursor-timeouts.test.js) moves the tip before retrying the walk. A [storage test](../tests/git-cursor-diagnostics.test.js) checks retained state and rejects damaged statistics. The [portable trial](../qualification/portable/git-cursor.mjs) compares Git's first-parent list to the adapter's output and events without retrying rejected calls. The original, unspecific failures cannot be classified retrospectively.

## Project setup in 1.30.0

The [offline configurator](../examples/projects/configure.html) selects a single flat or nested project. The [browser suite](../tests/browser-projects.js) compares signed roots to all 16 previews and installs their local policies. The [checkout test](../tests/project-ordered.test.js) covers a stopped controller, two commits during an open review and a refused teardown. [Configuration tests](../tests/project-layout.test.js) check signing, credential separation and refusal of a changed rule.

The [checked project](../tests/project-checked.test.js) rechecks the default branch and the selected CI result before the first issue write. The [hosted trial](../qualification/projects.py) exercises recovery after a failed check in a nested desk under shared administration. A change can still land between the last read and the write. A prior write with an unknown outcome requires reconciliation. [Review the limits](decisions/0035-project-dispatch.md) before adopting a new worker. Existing installations retain their own policies.

## Reusable project directory in 1.31.0

The [organisation form](../examples/project-directory/configure.html) exports private team settings for the installer. Its [browser test](../tests/browser-organisation.js) checks destination collisions and passes the exported file to the installer with separate synthetic credentials. This covers two teams in a controlled environment.

The 1.30.0 project roots could only be transferred in a prepared parent. They had no project parameter for an enclosing organisation. The CI issue writer required the original short paths. The [project directory](../examples/project-directory/README.md) contains separately pinned projects and desks that preserve a required project code through two more publication layers. The [catalog exercise](../qualification/project-directory.mjs) accepts a desk on its own and a complete organisation. The [receiver](../examples/project-directory/activate.mjs) checks the imported definitions and binds the recipient's local team IDs, credentials and service destinations.

The [twelve-team check](../tests/organisation-rule.test.js) covers configuration and grant separation. The [two-team service trial](../qualification/projects.py) covers the specific engineering, Gitea, CI and Matrix combination. Twelve simultaneous live teams and independent administrators remain unverified. The other designs have different requirements. Their availability in a catalog does not demonstrate operation as a nested deployment.

## Team handoff in 1.32.0

The first offline handoff carried 48 complete designs. The four desks lacked their required revision input. The [new profile](part-transfer.md) carries the exact parent contracts separately from the desk's own pins. The receiver can use a different approved Git reader via `bind-part`. The [Python reader](../examples/interop/transfer.py) checks the selected contracts independently of the Node implementation. The [operating trial](../qualification/part-transfer.mjs) adds Git, signs the resulting project under a second key, moves it to a clean operator and exercises approvals, restart and refusal. All identities are controlled. Running migrations and third-party operation remain open.

## Pre-approved updates in 1.33.0

The first installer discarded its local signing key after preparing one selection. The [optional profile](organisation-updates.md) verifies three editions before setup and signs all three local selections in one session. The source definitions, worker programs and role assignments remain under separate control. Changes to exported aliases can alter a resource revision even when its executable and delivery route stay fixed.

[Two controlled transitions](https://github.com/JanWein/OrgKit/blob/v1.33.0/qualification/edition-review.mjs) exercise real planner and operator calls, an outstanding ticket and notice, protected routing, a restart and separate readback. The [Studio comparison](../studio/proposal-diff.js) uses the concrete locked releases because changes between exact requests may leave the range-upgrade list empty. This evidence concerns a prearranged sequence under common administration. It does not cover changed implementations or independently timed releases.

## Releases arriving after setup in 1.34.0

The [optional late publication workflow](late-updates.md) separates publisher signing, local catalog confirmation, deployment and delivery approvals. The [controlled exercise](../qualification/edition-review.mjs) now publishes each additional release only while work is waiting. The receiver verifies new data against the earlier pins and original signers, admits it without changing the worker policy, and keeps the previous selection available. The [recovery tests](../tests/refresh-edition.test.js) check partially written data and reconstruct a missing private candidate from the latest approved catalog.

This exercise does not establish independent ownership, protection against a full disk rollback, arbitrary new releases, zero downtime under load or recovery of an active deployment after data loss. See the [decision](decisions/0039-late-updates.md).

## Recover an interrupted organisation in 1.35.0

The [two-project exercise](../qualification/edition-failure.mjs) checks two different decisions with outstanding reviews in the other team. First restore the prior selection with separate approval. Later a durable resource operation prevents the same choice. Finish the exact recorded operation, including its original delivery identity. The [Hub check](spec.md#hub-deployment-recovery) connects the selected historical source and private preview to submission. Studio and the [portfolio client](organisation-recovery.md) use this check. Existing clients can still submit without it.

The drill uses disposable service credentials and intact local journals. It does not show recovery after loss of those journals or reversal of an external write. See [the decision](decisions/0040-history-review.md).

## Publish each layer separately in 1.36.0

The earlier demonstration publisher could read three private keys. The [new CLI and offline form](publisher-layers.md) let a team and project author, a department and an organisation sign on their own machines. A recipient can review the combined catalog using one policy digest plus independently checked fingerprints. Existing deployment checks still require all three namespaces, their exact templates, approvals and provider bindings. The [controlled exercise](acceptance.md#runtime-1360) separates publication jobs and admits the resulting editions one at a time. It does not show that unrelated authors or operators took part.

The controlled workflow has two complementary trials. One publishes updates at runtime under shared key custody. The second isolates the signing jobs, prepares all three editions ahead of time and hands the public files to another host. See the [decision and limits](decisions/0041-layer-publishers.md).

## Check a channel from source to a nested organization

The original ticket demonstration hard-coded a local receipt format and the signed checker targeted runtime 1.13.0. A channel using opaque receipts could satisfy the contract and fail that fixture. [Adapter Checks 1.1.0](../examples/adapter-checks/README.md) pairs with the released 1.36.0 runtime. The [decision](decisions/0042-channel-checks.md) covers receipt comparison, exact Git inputs and why the test stays outside the runtime. The [acceptance procedure](acceptance.md#adapter-checks-110-with-runtime-1360) separates conformance, endorsement, public definition transfer and operator grants.

The organization exercise is deliberately limited to the reviewed synthetic channel and four specific layers. The reusable checker can examine an external starter at a chosen commit. The next test needs a separately maintained implementation with an independently reviewed profile. Exercise a supported channel update with waiting approvals and existing receipts, then measure how publication, withdrawal and identity changes reach a disconnected consumer. A signed report by itself cannot establish a trusted execution environment.

## Hand off a new channel without running it at the recipient

[Adapter Checks 1.2.0](../examples/adapter-checks/HANDOFF.md) adds an export and receipt procedure for an operator-selected channel. Previously a publisher could review a Git commit, then package different working files. The controlled exercise also used fixed names and automated test grants. The [new integration test](../examples/adapter-checks/handoff.test.mjs) changes the uncommitted handler, checks separate publication of a custom component and adapter, transfers the signed team, reviews the containing project and rechecks the staged code. The receipt ties the selected report and reviewer to the actual catalog signatures, transfer and destination. [Acceptance](acceptance.md#adapter-checks-120-handoff) · [Decision](decisions/0043-channel-handoff.md).

## Keep delivery receipts across a change of channel provider

Two implementations can agree on the latest messages while losing earlier receipts. [Adapter Checks 1.3.0](../examples/adapter-checks/HISTORY.md) adds an optional snapshot contract, two implementations and a controlled Hub trial across team, project, division and organisation. A pinned operator list can block a withdrawn reviewer even when the previous signature still verifies. The trial compares both releases, blocks migration with an outstanding notification, retains the first receipt through the switch, verifies a second delivery and rechecks both handoffs after withdrawing one reviewer. [Acceptance](acceptance.md#adapter-checks-130-channel-history) · [Decision](decisions/0044-channel-history.md).

The next evidence is a change between independently operated providers with verifiable data ownership and a tested recovery path. Measure failure and retry against a hosted destination. Validate authenticated distribution, freshness and rollback protection of the reviewer list at disconnected recipients. The bounded snapshot supports 512 local receipts and requires both implementations to support the history profile from the start. A legacy store, external message log and independently authorised policy refresh each need separate evidence.

## Verify the accounts reading the tickets and notices

Previously a token file could be replaced by a writer's token and still read every expected record. [Portfolio Audit 1.3.0](../examples/portfolio-audit/READERS.md) adds an operator-approved mapping from service destinations to Gitea and Matrix reader accounts, an offline editor and separate verification commands. The [qualification](acceptance.md#portfolio-audit-130) checks that writer access and same-account token renewal have different outcomes. It covers the original portfolio and the two-stage portfolio. The [decision](decisions/0045-reader-accounts.md) records why a witness key or successful GET alone cannot establish reader identity.

Next, independently verify service privileges and account continuity after a host migration. Test recovery of the local reader list and how quickly withdrawn credentials stop working. An independently administered deployment must establish provenance and separation of duties outside the controlled trials.

## Distinguish Git initialization from provider rejection

An intermittent qualification failure masked the expected rejection before a test provider could record its call. Delaying the parent before closing standard input on a disposable checkout reproduced a zero-length write to a closed pipe after a successful Git exit. The [regression test](../tests/git-qualification.test.js) now distinguishes an empty write from a close for `init` and `rev-parse` while requiring real `fast-import` input, one provider call and its exact sanitized diagnostic. The [qualification driver](../qualification/portable/git-cursor.mjs) still fails on any process or input error. Historical CI output alone cannot identify its underlying system error.

## Compare signed editions in Studio 1.37.0

A recipient with a trusted transfer and no registry index could use the CLI to unpack it. Studio needed an installed catalog and a different workflow for draft updates. The [local reviewer](edition-review.md) now compares two signed closures directly. It shows parent contracts even for a detached team, detects provider and approval changes, and exports a pinned parent without opening the deployment workspace.

The generated four-level exercise compares new output aliases over the same Gitea and Matrix components. The earlier Adapter Checks 1.3.0 exports cover a different change. The team, project, division and company archives contain 7, 9, 10 and 11 signed definitions respectively. The nested channel changes provider and signer at every level. Both exercises use controlled keys. A separate issuer and consumer still need to demonstrate usability and provenance outside this project.

## Next evidence after 1.37.0, Adapter Checks 1.3 and Portfolio Audit 1.3

Have independently managed authors publish later layers after the initial deployment with their own registries and identities. Exercise an externally named team channel against an independently maintained behavioral suite, including a retry after restart. Carry the exact verified component through a signed team handoff with explicit local execution grants.

Rehearse independently authorized key rotation with a separately secured recovery identity. Check live replacement of a team under the same organisation, recovery of the recipient's private selection and independent verification of deep paths. The current receiver requires a fresh installation and an exact template family.


The ordered reader follows a local checkout. Exercise it with an independently operated Matrix room and moderate interruptions over a sustained backlog. Rehearse a project handover while reviews are pending. Keep the approved ticket destination and retained history verifiable through the transition.

Exercise simultaneous updates to upstream ticket data, remote administration and a jointly rolled-back queue and cursor. Exercise controlled resynchronization after a history rewrite or a repository move. First-parent traversal is not a record of every push or side-branch commit.

Test the same handoff across separate worker operators with distinct client identities. Check tenant separation where resource names coincide and ensure that an approved source cannot be redirected by a compromised controller. Measure recovery under concurrent upstream events. A private team log cannot establish end-to-end deduplication at a hosted destination.

Have independently managed providers implement the imported contracts and verify the resulting behavior against a common suite. Evaluate an opt-in connected portfolio with several publishers while preserving existing signer and destination checks. Repeat the reader check with separately managed accounts and extend it to nested organisation receipts.

Collect a handoff between independent operators with separately managed credentials. Check observer identity after a service migrates, distribution of a new witness policy to a disconnected reader and recovery of an uncertain write. Restoring a policy and its old digest together can restore access. A local list alone cannot prevent that rollback. Replacing a team destination or adding a third revision requires a different migration procedure.

1. Obtain real maintainer-independent contributions and deployment evidence using [the participation guide](exchange.md#participate-independently). An additional internally generated key or runner cannot establish this.
   Ask a contract author to supply an independently maintained suite, a separate operator to reproduce one approved run and a consumer to match the proof to an installed release. Observe how consumers handle a withdrawn reviewer key, a changed contract and an update with retained tickets.
2. Verify key changes, revocation distribution, workload identities and isolation across independent administrative domains. Measure notice delivery including actual human response and verify the external recovery record under a separate administrator. Seek independent security review before using untrusted native code.
3. Exercise larger manifests over higher latency links, simultaneous consumers, longer service workloads, failure recovery and lifecycle migration with independently owned data. Test concurrent writers and mismatched restore points across hosts. Check provider receipts against the retained source and audit trail before allowing a retry. Validate any migration under each operator's policy.
4. Repeat the interrupted write across separately managed hosts. Establish the recipient's deduplication retention, rehearse a receiver restore from an older checkpoint and measure how quickly a withdrawal takes effect.
5. Try the portfolio across separately administered repositories with distinct service credentials, branch policies and release schedules. Check target identity when a token or a filesystem object behind a stable reference changes. Compare the design report with an operator's plan when values, available implementations or trust decisions differ. Validate external usability with authors who do not have deployment access.

6. Observe an independent recipient using a previous policy after key rotation, choosing the parent binding and adopting a reviewed edition in a different deployment. Compare the design changes with the actual state and migration plan. Before offering shared upload review in Hub, qualify tenant separation, permissions, quotas and stale approvals.
