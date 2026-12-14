# Design decisions and research

[Decision 0032](decisions/0032-scoped-migrations.md) explains how two operators can agree on the resource, direction and signed releases of a transfer.

[Decision 0031](decisions/0031-shared-vectors.md) covers comparing implementations with identical behavior cases and separate signed evidence.

[Decision 0030](decisions/0030-signed-suites.md) explains how an additional publisher can supply behavior tests for existing signed contracts.

[Decision 0029](decisions/0029-authoring-catalog.md) describes how authors can review signed contracts and publish a part that expects its parent to supply an input.

[Decision 0028](decisions/0028-witness-policy.md) describes withdrawal and replacement of a checkpoint witness.

[Decision 0027](decisions/0027-staged-handoff.md) separates publishing a pair of project blueprints from writing local service policies.

[Decision 0026](decisions/0026-portfolio-checkpoints.md) records how a separate examiner preserves a pending notice and a rejected ticket while another project joins the portfolio.

[Decision 0025](decisions/0025-combining-checks.md) explains how several publishers can cover a design and why a recipient verifies reviewer independence across all reports.

[Decision 0024](decisions/0024-portable-harnesses.md) explains how to reuse signed test blueprints while keeping each recipient in charge of local files and reviewer trust.

[Decision 0023](decisions/0023-evidence-checklist.md) explains how to derive behavior checks from all selected component outputs, including internal ports and shared providers.

[Decision 0022](decisions/0022-activation-review.md) explains how an operator binds a Hub project and its active revision to a reviewed blueprint, package selection and local execution policy.

[Decision 0021](decisions/0021-blueprint-installation.md) describes how an operator compares observed component outputs with an entire blueprint before installing shared providers.

[Decision 0020](decisions/0020-blueprint-intake.md) covers dependency discovery across registries, operator-selected sources and offline review.

[Decision 0019](decisions/0019-release-evidence.md) separates catalog review of an endorsed behavior report from installation checks.

[Decision 0018](decisions/0018-delivery-review.md) explains how a Hub checks pending deliveries when a deployment changes a workflow.

[Decision 0017](decisions/0017-portfolio-audit.md) follows a reviewed portfolio into the worker and back to the original Gitea and Matrix records.

Recent decisions cover [delayed actions](decisions/0006-delayed-delivery.md), [portable blueprints](decisions/0007-blueprint-transfer.md), [withdrawals during recovery](decisions/0008-withdrawal-recovery.md), [adapter generation](decisions/0009-adapter-starter.md), [resource snapshot contracts](decisions/0010-snapshot-contracts.md), [Hub recovery](decisions/0011-hub-recovery.md) and [catalog-only design](decisions/0012-design.md).

OrgKit tests one proposition. A consumer should be able to combine a new publisher's business capability with an existing application, without a platform release. To test that proposition, the resolver, execution policy, registry and editor have separate inputs.

```mermaid
flowchart LR
  A[Publisher A] --> RA[Signed directory A]
  B[Publisher B] --> RB[Private HTTPS directory B]
  RA --> V[Catalog verification]
  RB --> V
  O[Local operator policy] --> V
  O --> G[Provider authorization]
  S[Studio or CLI] --> P[Expand and validate]
  V --> P
  P -->|Design| Bp[Blueprint with dependency pins]
  P -->|Plan| L[Reviewed plan and lock]
  G --> L
  L --> R[Reconciler]
  G --> R
  R --> D[Local state and health]
  R --> X[Installed adapters]
  X --> E[Applications and data]
```

## Alternatives considered

| Question | Existing approach | Decision and cost |
| --- | --- | --- |
| Where should discovery live? | [Backstage catalog descriptors](https://backstage.io/docs/features/software-catalog/descriptor-format/) give software entities a common envelope and kind-specific data. | Use an envelope, namespaced identities and explicit relationships. A verified catalog is assembled at the consumer. There is no shared search index or global namespace arbitration. |
| How can definitions evolve? | [Kubernetes custom resources](https://kubernetes.io/docs/concepts/extend-kubernetes/api-extension/custom-resources/) extend an API through resource types. [Crossplane compositions](https://docs.crossplane.io/latest/composition/compositions/) assemble reusable resources from smaller ones. | Keep deployable resources and composite graphs behind one port interface. Put domain types in data packages and implementation types behind provider IDs. A cluster is optional. Hub periodically reapplies a locked revision. It has no cluster scheduler or admission controllers. |
| How should providers integrate? | [Terraform's plugin design](https://developer.hashicorp.com/terraform/plugin/how-terraform-works) separates planning and provider implementations using RPC. | Share JSON requests across Node, Python and Wasm. A remote worker can host adapters near the managed system. Per-operation launch costs latency and simplifies recovery. Operators explicitly authorize code. |
| What should be reused from package management? | [Semantic Versioning](https://semver.org/), [npm's range implementation](https://github.com/npm/node-semver#ranges) and [lock files](https://docs.npmjs.com/cli/v11/configuring-npm/package-lock-json/) separate compatibility intent from a selected dependency tree. | Use the npm semver library with a small range grammar. Resolve per request, allow parallel major versions and lock the selected content. No dependency solver chooses alternatives based on downstream failures. |
| How should artifacts move? | [OCI Distribution](https://github.com/opencontainers/distribution-spec/blob/main/spec.md) defines a general protocol for distributing content. [TUF](https://theupdateframework.io/docs/security/) examines compromise, rollback and freeze risks. | Signed file descriptors allow an ordinary static host and an offline folder to interoperate. Reviewed key changes and optional TUF delivery of withdrawal notices are supported. The v1 registry has no universal freshness proof, signing delegation or automatic key rollover. |
| How should interfaces be expressed? | [JSON Schema 2020-12](https://json-schema.org/draft/2020-12) describes typed values. [OpenAPI](https://openapis.org/what-is-openapi/) describes HTTP APIs. [CloudEvents](https://github.com/cloudevents/spec/blob/main/cloudevents/spec.md) standardizes an event envelope. | Implement a constrained structural schema profile and action signatures. Link external API documents from metadata. Validate event payloads and store CloudEvents with a pull cursor. A local append log cannot coordinate external transactions. |
| How much semantics belong in core? | [JSON-LD](https://www.w3.org/TR/json-ld11/) supports globally meaningful identifiers and linked data. | A capability author owns meaning, identifiers and relationships. Metadata can point at a vocabulary. Core performs nominal version checks and structural validation. It cannot infer semantic equivalence or run JSON-LD reasoning. |

## Why a small custom layer

A package manager can locate a version. An infrastructure controller can drive a specific resource. A catalog can index a service. Here a publisher needs to export a business port from a nested graph, and a different publisher needs to consume it across the same boundary used for a single application. This layer defines those references and how they resolve under local policy. Existing implementations handle the database, cryptography, schemas, version ranges and graph editor.

### 1. Explicit binding beats provider guessing

A requirement such as `atlas/contacts@^1.0.0` can be fulfilled by a database or a supplied list. Selecting a source also selects which organization's data flows into an integration. The author states the binding. Studio proposes compatible choices and may fill a unique source or the selected source. The operator can inspect or replace it before deployment. Tests verify both substitution and rejection.

### 2. Boundaries survive expansion

A nested node exposes only named ports. Its children can consume declared parent requirements. The resolver follows each export to a concrete leaf and emits a topological execution order. Stable aliases let a caller target an exported interface. A reviewed move can preserve storage across internal renames unless the resource has a connection pinned to its ID. Changing implementations requires cooperation from both adapters and a matching contract.

### 3. Publication and execution have separate permissions

The resolver verifies each selected registry entry against a key provisioned by the operator. [Ajv's schema security guidance](https://ajv.js.org/security.html) treats schemas as trusted inputs. The profile therefore excludes regexes, dynamic references and arbitrary external schemas and imposes size and depth limits. Authorized publishers still need review. A malicious authorized party can exhaust resources or misdescribe semantics.

An author can [review a design](design.md) with no provider grants. The [static graph walk](../core/closure.js) follows nested exports to their concrete sources and checks workflows against the selected contracts. Design also checks each shared parameter across all branches. For example, two consumers can each accept the root's declared type yet require disjoint ranges. The release preserves the nested graph. A recipient supplies its own inputs and obtains a separate deployment plan.

In a new workspace without providers, [`workspace.authoring`](spec.md#catalog-only-design) lets Studio offer **Prepare design** and skip automatic planning. Studio checks `canDesign` separately. Removing all provider grants from a project with an existing revision or pausing a deployment keeps the operational view available.

A second decision binds a reviewed executable to particular packages. Unsigned local roots may choose from that verified catalog. They cannot upload a provider or override policy through the graph. Native workers inherit OS account privileges. The [Wasm guest model](https://webassembly.org/docs/security/) permits limiting imports to bounded memory for data-only transformations. Workloads with different trust domains need separate execution environments.

Two instances of the same Git reader can use different repositories. The operator assigns [resource connections](spec.md#resource-connections) by full leaf ID and package within the provider grant. This keeps local paths and credential references out of shared blueprints. Each selected digest follows the resource into the deployment lock, state and affected workflow routes. [Decision 0013](decisions/0013-resource-connections.md) explains what can change during credential rotation.

The same operator can assign a different Gitea repository or Matrix room to each resource. [Decision 0014](decisions/0014-resource-destinations.md) ties the public URL to the local credential reference, the worker call and the delivery review.

### 4. Recovery depends on durable local state

The resource state machine follows `absent → pending → ready`. A second apply goes through pending again. A failed apply retains the journal entry for inspection or retry. A successful destroy removes the entry.

The Hub uses a single writer per store. It separately records the last committed revision and any interrupted deployment. A provider can finish before the revision commits. Reapplying the last revision automatically could overwrite the new state or retire a route with waiting deliveries. The Hub pauses reconciliation and lets an operator [review the interrupted design](recovery.md) against the current resources. [Decision 0011](decisions/0011-hub-recovery.md) describes the two local transactions. There is no distributed lock or rollback across providers.

During [resource transfer](providers.md#resource-transfer) the runtime passes a bounded snapshot between adapters in memory and journals a digest for recovery. A [separate schema](spec.md#resource-snapshot-profile) lets a ticket service expose a count to other components while preserving delivery receipts during replacement. The runtime verifies the target's readback before publishing its events or retiring the source. Provider writes, event storage and deployment state commit independently.

### 5. Open distribution is a protocol choice

No one has to maintain a global account. The same signed files can be hosted on a private HTTPS endpoint, a public static site or a local directory. Consumers independently configure their trust relationships. Signatures cover the digest of exact served bytes so publishers can serialize using any language. [RFC 8785](https://www.rfc-editor.org/rfc/rfc8785) is a candidate for canonicalizing future cross-language lock files. The current root fingerprint follows ECMAScript property order.

## Unresolved challenges

The [independent indexes decision](decisions/0001-independent-indexes.md) records the first follow-up on discovery, namespace conflicts and snapshot policies. The [acceptance ledger](ecosystem-gaps.md) tracks the remaining evidence.

See also [deterministic proposals](decisions/0002-recommendations.md), [portable package selections](decisions/0003-portable-selections.md) and [publisher key changes and withdrawals](decisions/0004-publisher-rotation.md).

* Signed, mirrorable directories support discovery. Credibility, independent build evidence and publisher identity still need external verification.
* Which changes to a business object are semantically compatible? Require domain-specific test vectors and migration policies from contract communities.
* How can secrets, subject identity and tenant-specific authorization travel across nested workflows? Hub grants are project-scoped. The worker trusts the calling service and lacks end-user delegation. Stronger workload identity and execution isolation remain open.
* How should long-running operations, compensation, partial data migrations, event delivery and drift be represented? Test a controller-backed provider before extending the core lifecycle.
* Locked operations use verified selections, but broad discovery still fetches every release. A large catalog needs signed index snapshots and selective retrieval.
