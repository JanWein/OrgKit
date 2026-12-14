# 0036 · Reuse projects with recipient-owned codes and complete worker paths

Accepted for runtime 1.31.0.

## Evidence

In 1.30.0 a signed project can be consumed within a newly prepared parent. Trying to export any of the 16 project roots directly fails the transfer requirement for reviewed dependency pins. Those roots leave the repository's project code at its component default when used as a child. The checked writer for a single project only accepts `tracker` or `desk/tracker`. An imported parent adds a path segment. A second parent adds another. Successful static design alone cannot demonstrate that the writer will accept that path or correctly isolate two projects.

## Decision

Keep the existing setup and its 1.0.0 definitions. Add an opt-in family of 1.1.0 project and desk releases. Each project requires a project code. A release must expose that code at every level. The [builder](../../examples/project-directory/build.mjs) verifies each layer before the next author prepares a wrapper. The receiver chooses the code. Projects, IT departments and organisations use the existing v1 schema, pins, listings and transfer format. The desk remains usable as a part with its own required parent revision.

An [OCI image layout](https://github.com/opencontainers/image-spec/blob/main/image-layout.md) provides content-addressed storage and an index. Adding a second transport would still leave the same questions about graph bindings, ownership and local approval. Reuse the current signed indexes and the independent [Python reader](../../examples/interop/README.md) for this trial. For ongoing updates, [TUF metadata](https://theupdateframework.io/docs/metadata/) separates roles for targets, snapshots and freshness. A reviewed local policy digest identifies one operator decision. It supplies no continuing freshness guarantee. Keep the existing expiry and revocation checks and evaluate maintained TUF clients for long-lived discovery.

## Deployment boundary

The [activation profile](../../examples/project-directory/activate.mjs) accepts one exact structural design. A separately approved offline policy can select new keys. Check the policy bytes before loading it. Reject non-local sources, missing pins, execution grants, revoked records and repeated signing identities. Rebuild the expected twelve definitions from the installed public contracts, project templates and current signer pins. A correctly signed replacement that hardcodes a different project still fails. Allow no executable from the import. Materialize only the selected definitions, preserving the original signatures.

The recipient signs a local selection containing team IDs. Project codes stay in private inputs and worker rules. The Hub sees all four namespaces. The worker receives only the contracts and components from `forge`, local program inventories and one credential assignment per complete resource path. The tracker checks all configured rules and the exact team, code, destination, CI context and creator. Restrict its accepted path to `projects/TEAM/imported/imported/desk/tracker`. Keep the earlier portfolio writer and its audit identity unchanged.

## Consequences

The [directory exercise](../../qualification/project-directory.mjs) is read-only toward registries. It joins three sample publishers under a single administrator. The [service trial](../../qualification/projects.py) tests the new nested deployment with two repositories, separate rooms and observer accounts through a failed status, retry and restart. The independent Portfolio Audit 1.2 path format is outside this new profile. No state migration or unattended trust update is implied. Multi-operator adoption, independent assessments and recovery under concurrent upstream changes remain open.
