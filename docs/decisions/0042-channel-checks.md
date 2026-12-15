# 0042 · Check adapter behavior across receipt formats and Git revisions

Accepted for the standalone Adapter Checks 1.1.0 package.

## Problem

The two ticket implementations return the same predictable ticket number for the same test. A channel can return a random identifier or a local database key. A literal reply copied from one implementation would reject other valid channels. Ignoring the reference would hide duplicate delivery or a report for the wrong message.

The previous directory review also left the publisher to establish which source revision supplied the reviewed bytes. An uncommitted edit or two commits containing the same files made that distinction important.

## Decision

Keep the existing literal suite format. The [v2 suite](../../examples/adapter-checks/channel.json) can capture a string receipt on a successful write and compare it on later calls. The schema must accept the step ID as an example value and the returned receipt as the actual value. Different successful deliveries in one case require different receipts. Reads can refer to an earlier write on the same port. Requests are fully known before approval. The checker has no expression language and never uses provider output as input to another operation. The profile does not test APIs requiring dynamic requests or eventual delivery.

A separate tool keeps these test privileges outside production capability checks. A directory remains sufficient for a draft. Where a publisher identifies a Git commit, resolve only a complete object ID in an operator-managed local repository. Use [Git object access](https://git-scm.com/docs/git-cat-file) with [replacement objects and on-demand fetching disabled](https://git-scm.com/docs/git). Verify the commit, tree and blob identities. Copy only the starter manifest, contract snapshot and five adapter files. This avoids checkout filters and makes the test independent of the current branch. It does not establish who authored or approved the commit.

Keep the two [in-toto statement subjects](https://github.com/in-toto/attestation/blob/main/spec/v1/statement.md) for the normalized component and bundle inventory. Bind the raw component file digest and commit in the predicate when requested. A verifier comparing a published bundle also checks its declared revision. The contract snapshot, test suite and checker are already bound by digest. Consumers must select the intended revision, trusted tool, policy and reviewer themselves. The Python verifier checks the supplied plan against the signed report. It does not inspect a repository or rebuild the plan.

## Consequences

The [new package](../../examples/adapter-checks/README.md) embeds the published 1.36.0 runtime. The [original release](https://github.com/JanWein/OrgKit/releases/tag/adapter-checks-v1.0.0) retains its 1.13.0 pairing. Changed tools or runtime require a fresh approval. Tests use synthetic inputs with a process per call. Native execution still has the permissions of the invoking account. The optional pinned container mode is a separate execution profile. Only the fixed local exercise approves its own synthetic deliveries. Reviewing or signing an adapter report adds no production permission.

A controlled five-key exchange checks the same team inside a project, department and organization. The workflow tests transfer, separate installation, two restarts, retained approvals and changed-file rejection. Independent administration, external message delivery and migration of a populated channel require their own evidence.
