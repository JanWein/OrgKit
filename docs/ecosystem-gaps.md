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

## Next evidence after 1.6

1. Obtain real maintainer-independent contributions and deployment evidence using [the participation guide](exchange.md#participate-independently). An additional internally generated key or runner cannot establish this.
2. Verify key changes, revocation distribution, workload identities and isolation across independent administrative domains. Measure how long a withdrawal takes to reach operators and how a restored site detects superseded policy. Seek independent security review before using untrusted native code.
3. Exercise larger manifests over higher latency links, simultaneous consumers, longer service workloads, failure recovery and lifecycle migration with independently owned data. Retain the previous snapshot, approvals and application checkpoint. Validate any migration under each operator's policy.
4. Repeat the interrupted write across separately managed hosts. Establish the recipient's deduplication retention, rehearse a receiver restore from an older checkpoint and measure how quickly a withdrawal takes effect.
