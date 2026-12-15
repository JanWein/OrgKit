# Verification and release scope

## Runtime 1.37.0

1. Run `node --test tests/edition-review.test.js tests/editions.test.js` with Node.js 24. The [workflow](../.github/workflows/verify.yml) repeats these tests in the read-only Linux installation and in the same ZIP on Windows. Require matching CLI and Studio results, validation of both policies, rejection after revocation, conflict detection, detection of nested output redirection and forwarded default changes, unchanged existing files and redaction of private values.
2. Run `npm run test:ui` in a source checkout with Chrome. The [browser checks](../tests/browser-editions.js) compare every generated Gitea and Matrix pair. Require the additional aliases, unchanged routes and 6, 10, 11 and 12 releases in the four candidate archives. A separate fixture must warn when an approval disappears and a provider changes. Check both downloads, a parent port, the narrow layout and the lack of writes to the original workspace.
3. Follow the [bilingual walkthrough](edition-review.md) from the extracted runtime. Verify that a draft can be resolved after a separate reviewed unpack. A part must still require the upstream Git contract. The trial runs on a single operator's machine. Production rollout, external assessment and independent adoption remain separate.

## Runtime 1.36.0

1. Run `node --test tests/publish-layer.test.js`. Require nine keyless previews followed by nine reviewed signing operations across the three publishers. Compare all inherited release proofs, reject a signed project that drops approval, and refuse partial chains for deployment. Confirm that wrong keys, changed policies, altered trust settings and a redirected output cannot complete a prior review.
2. Run `node --test --test-name-pattern="three separate publishers" tests/project-destinations.test.js` from the extracted runtime with Node.js 24. This runs the actual CLI and Hub against two local service substitutes. Require the existing admission, pause, recovery and delivery checks for the received catalog. The [browser test](../tests/browser-publish-layer.js) checks every publisher and edition in both languages and invalidates confirmations after edits.
3. In the [verification workflow](../.github/workflows/verify.yml), inspect the three [publisher jobs](../.github/workflows/edition-publisher.yml). Each builds three cumulative directories and exposes one signer fingerprint. Verify `publisherJobs: 3`, `receivedEditions: 3` and `issuerKeysAtRecipient: 0` in the additional Gitea and Matrix trial. Check two issues, two messages and both waiting approvals through recovery. The [recipient](../qualification/layer-inbox.mjs) checks the transferred file set. The zero describes the absence of issuer keys in that handoff. These services still share an administrator. The original separate trial creates both updates after the initial deployment.

## Runtime 1.35.0

1. Run `node --test tests/history-review.test.js tests/edition-recovery.test.js`. Require refusal before sharing a stale review, redaction for reviewers without history and operator confirmation for the selected project, digest and ticket. Check the [wire contract](spec.md#hub-deployment-recovery).
2. Run `node --test --test-name-pattern="two nested projects" tests/project-destinations.test.js`. The [disposable interruption drill](../qualification/edition-failure.mjs) withholds one Stock credential during each of two approved updates. Check the journal and queue across both restarts. Require `restoredRevision: 1`, `blockedUnsafeRestore: true`, `resumedAfterFailure: true`, all eight resources ready, preserved Billing reviews and exactly one issue and notice for each team. Run the existing [service qualification](../qualification/projects.py) with Gitea and Matrix separately.
3. Build Studio and run `node tests/browser.js`. Require the [browser trial](../tests/browser-recovery.js) to reject a stale preview without sharing it and restore revision 2 as revision 4 with a separate operator. Keep the edits at the destination. Review [the limits](decisions/0040-history-review.md) before applying the procedure to a service.

## Runtime 1.34.0

1. Run `node --test tests/publish-edition.test.js tests/refresh-edition.test.js`. Require three cumulative public catalogs of 12, 16 and 20 signed releases. Check recipient key separation, rejected tampering, interrupted installation, identical retry, writer exclusion and recovery of a missing private candidate. See the [decision and limits](decisions/0039-late-updates.md).
2. Run `node --test --test-name-pattern="two nested projects" tests/project-destinations.test.js`. The [live Hub trial](../qualification/edition-review.mjs) starts with 13 records. Require 18 and then 23 verified records only after each confirmed refresh. Verify the preceding deployment, unmodified worker policy and one waiting review through each change. Exercise both operator approvals.
3. Require `latePublications: 2`, `activeUnchanged: 2` and all prior delivery checks in the [Gitea and Matrix trial](../qualification/projects.py). Verify a CI regression, restart, exact issue and notification counts and separate observer readback. The three publisher identities and recipient remain under common administration.
4. Check the [offline form](../examples/project-directory/configure.html) in both languages and on a narrow screen. Switching among the three update choices must preserve the exported team configuration. Follow [the publisher and recipient guide](late-updates.md) for a manual rehearsal.

## Runtime 1.33.0

1. Run `node --test tests/project-editions.test.js tests/organisation-updates.test.js tests/adopt-edition.test.js tests/proposal-diff.test.js`. Require separate drafts, signed prerequisite checks, 20 verified records, unchanged grants for two and twelve teams, rejected retargeting and stale approval, and an unavailable comparison for stale locks.
2. Run `node --test --test-name-pattern="two nested projects" tests/project-destinations.test.js`. The [live Hub trial](../qualification/edition-review.mjs) uses loopback HTTP fixtures. Require one blocked project-code change and two approved updates with the original pending delivery IDs. Verify every version, worker connection, action route and both counters. The first update uses the command line, the second the same client functions directly.
3. Run `npm run test:ui` after building Studio. Check [the proposal dialog](../tests/browser-pinned-update.js) at phone width, including a nested dependency, exact release names and hashes. The editor must leave the active revision intact until the operator approves it.
4. In the isolated [Gitea and Matrix workflow](../qualification/projects.py), require `nestedUpdates: 2`, `preservedReviews: 2`, `blockedRetarget: true`, the negative CI check, two retained issues and two notifications read back independently after restart and teardown. Check the [release limits](organisation-updates.md#limits). These are controlled services and identities.

## Runtime 1.32.0

1. Run `node --test tests/part-transfer.test.js tests/part-transfer-cli.test.js tests/bind-part.test.js tests/transfer.test.js`. Require all four desks to forward unchanged, mode separation, rejected conflicting bindings and unsuccessful writes after policy, destination or parent changes. Exercise higher compatible versions and extra signed records.
2. Run `python -B qualification/part-reader.py` and `node qualification/project-directory.mjs --python` with the [reader dependencies](../examples/interop/README.md). Check four Node part archives against Python and the unchanged complete organisation. Existing signed catalogs remain at the addresses in the 1.31.0 release.
3. Run `node qualification/part-transfer.mjs` with Git in a clean local environment. Require six desk releases, seven releases including Git at the author and eight after signing the project. Verify that neither import grants execution. Only the local operator enables the trusted example adapter. Check two approvals, a waiting notice after restart, one ticket, one notice and a rejected follow-up.

The [new transfer profile](part-transfer.md) preserves the boundary between the signed interface and the implementation chosen by the recipient. The trial is a controlled exercise.

## Runtime 1.31.0

1. Run `node --test tests/project-templates.test.js tests/project-directory.test.js tests/organisation-rule.test.js tests/project-destinations.test.js`. Require byte compatibility of 16 original project definitions and four desks, 16 exportable organisation designs, forwarding of local project codes and rejection of an approved signer that replaces a forwarding edge with a literal. Inspect the offline twelve-team case for 48 separate connections and 24 approval routes. The two-project fixture exercises failure and recovery.
2. Run `node qualification/project-directory.mjs --python` with the [Python reader dependencies](../examples/interop/README.md). Require a selected desk, twelve signed records from three keys, an unchanged project parameter, rejection of a stale review, two approvals and zero grants. After publication repeat with `--online` against the tagged HTTPS sample. Verify the four layers in the [browser suite](../tests/browser-projects.js).
3. Run `python3 qualification/projects.py` on a disposable container host. Look for `nestedOrganisation`, two distinct issue and room receipts from the observers, zero writes while the status has regressed, the same retry identity and successful readback after teardown. Preserve the existing single-project and staged portfolio trials.

The [activation profile](decisions/0036-project-directory.md) is narrower than the [directory](../examples/project-directory/README.md). The sample keys, container services and approval simulation have common administration.

## Runtime 1.30.0

1. Follow [project setup](projects.md#choose-one-project-and-keep-intermediate-revisions). Run `node --test tests/project-ordered.test.js tests/project-layout.test.js tests/project-checked.test.js tests/checked-issues.test.js tests/ci-status.test.js`. Require ordered delivery, a held checkout while a review is open, refusal of teardown with a pending review, rejection of a modified issue rule and separate ticket and notification approvals. The HTTP fixtures exercise a newer commit and a changed status between proposal and delivery.
2. Run the [browser suite](../tests/browser.js) with its development dependencies. The [offline exercise](../tests/browser-projects.js) compares both languages, blocks unexpected HTTP requests and installs all 16 exported combinations. Match every signed root and, where present, its nested desk to the preview.
3. Run `python3 qualification/projects.py` against its temporary services. Check `singleProjectDispatch`, zero issues and notices during a regression, retry of the same delivery after recovery and one issue and one verified Matrix message after teardown. The Gitea and Matrix services share test administration. Read [the dispatch limitations](decisions/0035-project-dispatch.md) before using an existing repository.

## Runtime 1.29.1

1. Run the [reader trial](git-cursor.md#test-the-reader-separately) from the runtime ZIP. The Linux workflow requests 1,024 unseen commits. The Windows workflow requests 16 from the same package. Both then check refusal of 1,025 commits, an unchanged prior observation and an untouched checkout. There are no caller retries. A pass at 16 covers a short backlog only.
2. Run `node --test tests/git-cursor-timeouts.test.js tests/git-cursor-diagnostics.test.js tests/git-qualification.test.js` with Node.js 24 and Git. The tests use a local checkout, terminate a deliberately stalled child, inject additional failures, exercise a real SQLite writer lock and check that local data stays out of diagnostic messages.
3. Repeat the ordered exercise below. Check the separate pins on `forge/cursor-adapter@1.0.1` and `forge/git-cursor@1.0.0` in the [installer](../qualification/portable/history.mjs). No change to a previously installed adapter is implied.

The backlog trial covers the native reader directly. It does not measure Hub throughput, queue latency or the capacity of an external ticket system. [Review the scope of timeouts and counters](decisions/0034-git-read-timeouts.md) before comparing runs.

## Runtime 1.29.0

Follow [ordered recovery](git-cursor.md) or the [German walkthrough](git-nachlauf.md) using the released ZIP with Node.js 24, Git and Python 3.12.

1. Run `node qualification/portable/recovery.mjs . --ordered`. Require two restored stores, a held observation while two commits arrive, a refused stale approval, replay of the same transfer, a second interruption before the tracker receives the next input, an identical retry after restart, a hold for approval and ordered processing of both commits. Expect four tickets, four notices, eight approvals, an unchanged checkout and zero duplicates.
2. Repeat with `--ordered --studio`. Inspect the held source alongside the original transfer under both roles. Verify the reader stays at C while its ticket review is open and advances to D after approval. The manual path omits the second fault.
3. Exercise [first-parent boundaries](../tests/git-cursor.test.js), [controller recovery](../tests/checkpoint-retry.test.js), [worker checks](../tests/worker-checkpoint.test.js) and [approval changes](../tests/checkpoint-backpressure.test.js). Include an older queue, a newer queue, and a crash between the event transaction and journal update. Repeat the previous ordinary migration cases with `checkpointSources` absent.

The additional tests cover one local repository under a single administrator. They do not establish safe copying under concurrent ticket edits, remote Git hosting semantics, continuous availability or independent adoption.

## Runtime 1.28.1

Repeat the 1.28.0 checks below. In Studio, open the inspector and press an output port while the view is adjusting. Hold the pointer still. The destination must stay in place until the press ends. Choose **Fit canvas** and confirm that the view fits the available width again. Check mouse zoom and the zoom controls separately.

The [browser test](../tests/browser.js) runs the existing drag with real input and a separate timed check on a new page. The latter holds the source port through the scheduled fit, measures the target position and exercises the explicit Fit button. It covers the desktop example. Touch gestures and other browsers still need separate testing.

## Runtime 1.28.0

Using the portable ZIP with Node.js 24, Python 3.12 with SQLite and Git, follow the [route exercise](migration-routes.md) or [deutsche Anleitung](migrationswege.md).

1. Run `node qualification/portable/history.mjs . --teams`. Require one transfer across two teams, Stock refused before and after the change, preservation of its waiting job, recovery of Billing's pending event, two tickets, two notices, four delivery approvals and no duplicates after reconciliation. Repeat with `--studio` to inspect the two roles manually.
2. Run `node qualification/portable/history.mjs .`. Verify the separately granted return direction and both retained stores. Run `node qualification/portable/recovery.mjs .` and require refusal before pause, interruption after import, restored stores, a new review, the same operation ID and verified digest-only readback.
3. Exercise [worker policies](../tests/remote-migration-routes.test.js), [controller retry](../tests/snapshot.test.js) and an [in-place tracker update](../tests/history-upgrade.test.js). Confirm that changed pins or downgraded retry permissions block execution before export. Inspect the proposal and recovery screens using the browser tests.

The trial uses one administrator, a temporary Git checkout, local SQLite stores and a team log. It supplies no evidence for concurrent writes, independent operators, a hosted messaging service or isolation of native adapters.

## Runtime 1.27.0

Follow [shared tests](shared-tests.md) or [gemeinsame Tests](gemeinsame-tests.md). In the extracted runtime with Git, Node.js 24 and Python 3.12 with SQLite, run `node qualification/authoring.mjs --compare`. Require `compared-projects`, 11 simulated publishers, 15 signed releases, seven original pins, four matching outputs, eight cases and three rejected submissions. The test host must verify its installed bytes and the recipient must verify the public evidence without running the adapters.

On activation require four checked outputs and eight adapter files. Require four distinct approvals, two tickets and two notices after a Hub restart with no duplicates on reconciliation. Repeat the previous single-project procedure separately. Run the signed suites and intake regression tests to check mismatched sources, duplicate outputs and differing vectors. A successful native trial covers the sampled cases and local restart only. All identities and approvals are controlled locally.

## Runtime 1.26.0

Follow [Signed behavior suites](signed-suites.md) or [Signierte Tests](signierte-tests.md). In the extracted runtime with Git and Node.js 24 run `node qualification/authoring.mjs --verify`. Require 12 signed packages across nine synthetic publisher identities, seven original selections preserved, six cases and three matched proofs. Reject a missing check, a changed signature and a changed Git fixture before staging. Only the test host should run the three known adapters during verification.

Run `node qualification/authoring.mjs --operate` for a fresh exchange followed by installation with all three checks. Require two approvals, a Hub restart with the notice pending, one ticket and one team message after reconciliation. No external service is contacted. Review `tests/suite-intake.test.js`, `tests/signed-suites.test.js` and `tests/mcp-design.test.js` for negative cases. Distinct directories and keys on a controlled host cannot establish independent adoption, reviewer honesty or a security audit. See [decision 0030](decisions/0030-signed-suites.md).

## Runtime 1.25.0

Follow [Build from signed parts](authoring.md) or [Bausteine aus signierten Katalogen](bausteine.md). From the extracted runtime with Node.js 24 and Git, run `node qualification/authoring.mjs`. Require four controlled publishers, two adapter starters, seven pinned releases, three resources and two approval workflows. The enclosing project supplies the revision port. A wrong binding, a withdrawn dependency and an outdated approval must fail. Expect zero provider grants and no execution.

Run `node --test tests/authoring-intake.test.js tests/blueprint-part.test.js tests/intake-cli.test.js tests/staged-portfolio.test.js`. Require the registry trace to omit executable packages, separate roots to retain their own signed selections and the original ticket blueprint to reproduce the same bytes. The browser suite must exercise connecting a parent slot, a refused preview and a reviewed download. Reuse the complete project checks below for deployment. These exercises establish local interoperability among controlled roles. Independent creation and adoption remain open.

## Portfolio Audit 1.3.0

Run `node --test tests/portfolio-readers.test.js tests/portfolio-stage-readers.test.js` with Node.js 24. Confirm that invalid receipts, access digests and withdrawn witnesses cause no service requests. Check all expected identities before reading records. An invisible replacement of a token file must never redirect a request to the new credential. A changed identity after reading must prevent success. The [browser test](../qualification/reader-accounts.mjs) verifies the downloaded file and digest in both languages and rejects writer accounts, duplicate identities and invalid destinations. It runs from source and from the extracted ZIP.

In [Git issues and Matrix delivery](../.github/workflows/verify.yml), inspect the `readerTrial` lines for `verify-as` and `verify-stage-as`. Require two Gitea readers and two Matrix readers after teardown. For each service, the original writer token must be able to read the retained data through the legacy check. It must fail the identity check, and a new token from the original reader account must succeed. The first signed stage should check one Gitea account and no Matrix account. The separate nested organisation trial uses its own observer. It does not exercise this reader profile.

[Operator procedure](../examples/portfolio-audit/READERS.md) · [Decision and limits](decisions/0045-reader-accounts.md). The service accounts and witnesses are controlled test identities. A service-reported account does not establish read-only permissions, control of its administrator or external approval.

## Portfolio Audit 1.2.0

Read [Manage witness keys](../examples/portfolio-audit/KEYS.md) or [Signaturschlüssel verwalten](../examples/portfolio-audit/SCHLUESSEL.md). The separate auditor needs only Node.js 24. For the qualification exercise use source tagged `portfolio-audit-v1.2.0` with `npm ci --ignore-scripts`. Run `node --test tests/stage-witness.test.js tests/stage-continuity.test.js`. Require the prior signer to remain trusted when the second signer changes. Confirm that an invalid policy, an unlisted or revoked signer, or a stale digest blocks access to the evidence.

Build the auditor with `python scripts/portfolio-audit.py NEW_DIRECTORY`. Extract the ZIP and set `ORGKIT_AUDIT_ENTRY` to the absolute path of the extracted `audit.mjs`. Run `node qualification/staged-audit.mjs --adopt --policy` from the source directory. Expect 14 ordinary refusals, five additional policy refusals before service readback and two completed pairs. This exercise creates temporary policies. The connected job must reject a withdrawn first signer, then verify both pairs with the approved keys after teardown. The keys and policies are controlled fixtures. See [decision 0028](decisions/0028-witness-policy.md).

## Runtime 1.24.0

Follow [the staged portfolio handoff](portfolio-handoff.md) or [die deutsche Anleitung](portfolio-uebergabe.md). Run `node --test tests/project-portfolio-config.test.js tests/project-portfolio-release.test.js tests/staged-portfolio.test.js tests/stage-adoption.test.js tests/stage-publish-cli.test.js`. Require both the old full transfer and the new pair to work with independently chosen connections. Change a single archive digest, switch signers, or supply a correctly signed initial root that swaps team exports. Every mismatch must fail before any provider policy or Hub configuration is created.

In the extracted runtime, run `node qualification/staged-audit.mjs --adopt` with Node.js 24. Check the recipient has no signing key and uses both original manifests. Require fourteen rejected audit variants, a retained decision with no dispatch, and two issue and message pairs. This path uses simulated endpoints. Run the same command without `--adopt` to check local issuance.

The connected CI exercise issues two signed portfolios from [public project IDs and codes](../examples/projects/portfolio-teams.json) on the publisher runner. Only three named files travel to the Gitea and Matrix job. The public key fingerprint and two file digests travel as separate job outputs. Require verification of both releases before delivery and observer readback after teardown. The jobs share a repository and workflow administrator. See [decision 0027](decisions/0027-staged-handoff.md).

## Portfolio Audit 1.1.0

Follow [the staged guide](../examples/portfolio-audit/STAGES.md) or [die deutsche Anleitung](../examples/portfolio-audit/STUFEN.md). Use source tagged `portfolio-audit-v1.1.0` with Node.js 24 and `npm ci --ignore-scripts` for the deployment exercise. The separate [examiner ZIP](https://github.com/JanWein/OrgKit/releases/tag/portfolio-audit-v1.1.0) needs only Node.js 24. Build a comparison copy with `python scripts/portfolio-audit.py NEW_DIRECTORY`. Extract it and set `ORGKIT_AUDIT_ENTRY` to the absolute path of its `audit.mjs`. Keep each review, file digest and witness fingerprint outside the installation.

Run `node --test tests/stage-continuity.test.js tests/stage-witness.test.js tests/staged-portfolio.test.js tests/portfolio-*.test.js` and `node qualification/staged-audit.mjs`. Expect two signed checkpoints, one refusal with zero attempts, one pending notice carried forward, two final pairs and fourteen blocked inconsistencies. Check that changing a reserved team's credential reference fails at planning and that a substituted witness key fails before service access. This exercise runs the Hub and worker locally with simulated service endpoints.

With Docker available on Linux run `python3 qualification/projects.py`. Keep the original single-deployment test. The additional Gitea and Matrix Synapse exercise must preserve the waiting notice, retain the refusal, complete four jobs once each and read back both pairs using separate observer accounts after disconnecting the deployment. Require rejection of the changed checkpoint and substituted prior key. One test administrator controls all roles. The trial does not establish independent custody or human receipt.

## Runtime 1.23.0

Follow [the multi-publisher guide](combine-checks.md) or [die deutsche Anleitung](mehrere-tests.md). In a fresh runtime with Git, run `node qualification/install-blueprint.mjs --split`. Expect `preparedChecks` and `combinedChecks` to show `[1, 3]`. Confirm six cases across three test installations, rejection of duplicate claims and a changed fixture, then one ticket and one team message after separate approvals. Run `node qualification/plan-checks.mjs`. Require `combined: true`, coverage from zero to one to two, verification with distinct reviewer keys and rejection of changed paths or swapped fixtures. The two reader services use simulated responses. These tests run under one administrator.

Run `node --test tests/prepare-checks.test.js tests/combine-checks.test.js tests/checks-batch-cli.test.js tests/install-blueprint-checks.test.js`. Require the same assignment across aliases, explicit overlaps, exact provider sets and safe handling of stale reviews and output paths. Try a reviewer that publishes another test's dependency. Both submission orders must fail, including when a single list reaches the installer directly. A previously accepted combination with that role conflict now requires a new endorsement from an independent key.

In a built Studio, run `npm run test:ui` to exercise selection across three pages, the 16-item boundary, gap and overlap display, narrow screens and clearing a stale selection. Neither a full assignment nor an unsigned template should count as a verified result.

## Runtime 1.22.0

Follow [the harness guide](harnesses.md) or [die deutsche Anleitung](testentwuerfe.md). Run both 1.21 exercises below. The Git trial now selects `forge/desk@1.0.0` from the signed catalog, checks its pinned wrapper, tests six cases and rejects a different commit fixture. The OpenAPI trial selects `operations/tools@1.0.0`, tests each exported reader with a distinct version and rejects swapped fixture files. Both trials start with empty reviewer fields. Check the returned `harness` references and the same output counts as in 1.21. Test roles and publishers share administrative control.

Run `node --test tests/harnesses.test.js tests/harnesses-cli.test.js tests/design-api.test.js tests/mcp-design.test.js`. Require exact release and port coverage, filtering of nested workflows, retention of the child's signer and digest, rejection of stale approvals and local file protection. Check page boundaries including eight large matches, an empty first page, and aliases of a repeated component. In the built Studio run `npm run test:ui` to cover explicit discovery, navigation, a changed review, narrow screens and earlier servers. Discovery itself must neither run code from a package nor count any verified test.

## Runtime 1.21.0

Follow [the checklist guide](plan-checks.md) or [die deutsche Anleitung](pruefliste.md). With Node.js 24 and Git, run `node qualification/install-blueprint.mjs`. Require `matchedChecks` of `[0,2,3]`, six cases, one ticket, one notice, two duplicate deliveries suppressed and no execution at the recipient. Add `--operate` to repeat with the receiving Hub and its restart exercise below. A separate Git HEAD observation on failure is diagnostic only.

Run `node qualification/plan-checks.mjs`. Require two distinct outputs, `matched` of `[0,1,2]`, rejection of a changed proof and an incomplete installation, and no recipient execution. The test host compares both regenerated OpenAPI reader bundles with their signed files and exercises them against simulated loopback responses. The examples share one administrator.

Run `node --test tests/checklist.test.js tests/plan-checks-cli.test.js tests/design-api.test.js tests/mcp-design.test.js tests/install-blueprint-checks.test.js`. Cover distinct versions, internal ports, aliases, signature and fixture checks, incomplete sets, size limits, read-only design, older servers and agent output filtering. With Studio built, `npm run test:ui` also checks downloads on narrow screens, a disabled template for missing suites and an unchanged release digest.

## Runtime 1.20.0

Follow [the Studio exercise](activation.md#try-it-in-studio) with Node.js 24 and Git. Confirm that two reads are direct and two writes require workflow approval for the demo operator. Compare the ticket and message with the same commit in the private file. Rejecting the deployment should leave both absent. End the session and verify that the access file is gone.

Run `node qualification/install-blueprint.mjs --operate` for an automated test. Require `activationApproved`, four operator aliases, a rejected permission change after restart, the same pending notification, two separate operator approvals and exactly one ticket and one notice. The trial runs native code in a controlled local environment. It uses no independently administered identity.

Run `node --test tests/activation*.test.js tests/stage.test.js tests/mcp-recovery.test.js`. Cover nested aliases, extra actions, substituted files, stale evidence, a changed registry with zero requests, operator withdrawals, interrupted deployment, replacement policy and caller-specific previews including the 100-action limit. From a built checkout, run `npm run test:ui` to exercise desktop and narrow-screen proposal review. The [German walkthrough](aktivierung.md) compares destinations and secret references without needing real credentials.

## Runtime 1.19.0

From the [portable runtime](../START.md) run `node qualification/install-blueprint.mjs` with Git and Node.js 24. Expect six behavior cases for three ports, two provider grants, no execution at the recipient, and rejection of swapped mappings, incomplete evidence and a wrong approval. The test host's SQLite replay is a separate write test. Each duplicate must leave one record.

Repeat with `--operate`. The [Hub exercise](../qualification/installation-hub.mjs) uses two differently signed adapter releases with identical program bytes. Check that the ordinary installed policy refuses workflow writes, that the planner cannot approve either delivery and that the second Hub process finds the same waiting notification. Verify the approved notice contains the tested Git commit and that all three resources are removed.

Run `node --test tests/install-blueprint*.test.js tests/catalog-evidence.test.js tests/stage.test.js`. Tests include nested aliases, proof coverage for two ports and two versions, withdrawn releases, duplicate inputs, a modified staging tree, existing grants, unexpected files and changed reviews. The [guide](install-blueprint.md) describes the distinction between trusted observations and activation. All roles run under one administrator in these trials.

## Runtime 1.18.0

Run `node qualification/intake.mjs` from the extracted runtime with Node.js 24. Repeat with `--online` for the public HTTPS sample. Expect three publisher keys, six signed releases, a blocked stale review and four nested resources. The new policy grants no execution. A fresh `plan` must fail before an adapter is authorized. The [operator walkthrough](intake.md) explains how to retain a workspace for review.

Run `node --test tests/intake*.test.js`. Check partial discovery, an unavailable index, conflicting signers and listings, pinned older dependencies, revoked or missing releases, modified approvals and withheld credentials. The [Git test](../tests/intake.test.js) deliberately installs code under a separate test policy, exercises the actual checkout twice with different project inputs and compares the resulting signed proof with the catalog that still has no grants. The [Studio regression](../tests/browser-intake.js) opens a nested draft using the generated catalog.

These are controlled tests using the existing v1 sample publishers and fresh disposable keys. They do not establish adoption by independent maintainers or compatibility of an arbitrary adapter mapping.

## Runtime 1.17.0

Run `node --test tests/behavior.test.js tests/release-bindings.test.js tests/release-evidence.test.js tests/release-evidence-cli.test.js`. The tests cover the original profile, identical bytes under a replacement key, signer retirement, changed entry points, shared inventories, forwarded inputs, read grants, reviewer separation, ambiguous encodings and unsupported profile changes. A different signed case lock can pass catalog review with `executionPinsChecked: false`. The same claim must fail the installation check.

Run the [exchange with Python enabled](exchange.md#optional-python-check) and inspect `behaviorEvidence`. Each Git reader must pass two cases, a catalog check with no provider grants, an installed comparison and a Python signature comparison. Expect both wrong reviewer pins to fail. After adopting the new GitOps release the old proof must fail on that installation while the unchanged Chronicle proof still verifies. Repeat the [offline replay](exchange.md#replay-one-proof-offline) with the services stopped. Run `python -B -m unittest discover -s examples/interop` with the pinned Python dependencies and OpenSSL 3.

This is a controlled exchange. A local reviewer key and a second implementation cannot establish third-party adoption. See [the profile and limitations](behavior.md#releases-v1).

## Runtime 1.16.0

Run `node qualification/portable/design.mjs . --separate` with Git and Node.js 24. In `deployment.deliveryProtection` expect `destroyBlocked: true` and `retained: "source/web/notify"`. The operator can inspect the risk, the planner cannot see the counts, and the same waiting request completes after the upgrade. The rejected Mobile ticket remains rejected. A new approved commit produces a separate ticket and notice. Add `--compare-python` to repeat the offline comparison.

Run `node --test tests/delivery-impact.test.js tests/delivery-queue.test.js tests/mcp-recovery.test.js tests/project-destinations.test.js`. Check late arrivals, replacement with identical counts, changes to a different route, 120 outstanding requests, a legacy queue, delayed confirmation and operator permissions. The [two-team qualification](../qualification/project-destinations.mjs) tests two stale teardown reviews after approval, once for a repository and once for a room. Repeat with disposable Gitea and Synapse using `python3 qualification/projects.py` on Linux with Docker. Expect `staleTeardownsBlocked: 2` and the same two completed pairs after restart and teardown.

From a source installation with Chromium run `npm run test:ui`. The [Studio trial](../tests/browser-delivery-impact.js) checks an advisory, a protected deployment, a limited planner, a narrow operator view, rejection and a fresh approval. See [the operating procedure](deliveries.md#review-a-workflow-change). These are controlled trials. The standalone audit below still covers one revision with completed pairs.

## Portfolio Audit 1.0.0 with runtime 1.15.0

From a checkout with Node.js 24 and dependencies installed, run `node --test tests/portfolio-*.test.js tests/project-destinations.test.js`. The two-project fixture checks a refused deployment attempt, failure and retry after a CI change, a changed room, live-writer exclusion, a changed adapter, stopped capture, restart, teardown, mismatched digests and six independent GET requests with synthetic credentials. The other tests cover the original proposal, roles, audit ordering, changed workflows, signatures, more than twenty retained receipts and mismatched or unavailable remote records.

The Linux [service trial](../qualification/projects.py) requires Docker, Node.js 24 and Python 3.12. Run `python3 qualification/projects.py` from the checkout. The workflow runs the [disposable portfolio](../qualification/project-destinations.mjs) with the extracted [standalone package](../scripts/portfolio-audit.py) and separate observer accounts for each private repository and room. Expect `auditedPairs: 2` and `separateObserverAccounts: true`. Record the original service IDs before deployment and compare both results after teardown. Credentials, repositories and containers remain under common administration. The [operator procedure](../examples/portfolio-audit/README.md) describes the additional trust decisions for an outside reader.

## Runtime 1.15.0

Run `node qualification/portable/design.mjs . --separate` with Node.js 24 and Git. The [recipient](../qualification/portable/operate.mjs) compares the design, operator plan, approval proposal and actual deployment. Expect eleven pinned requests, a rejected incorrect pin with no change to the revision or pending work, and a matching active lock. Add `--compare-python` with the [Python dependencies](../examples/interop/README.md#compare-a-pinned-blueprint-with-a-plan) installed. A second implementation checks both responses before approval and rejects a changed digest. This trial uses disposable credentials, native local adapters and synthetic data.

Run `node --test tests/pinned*.test.js tests/update.test.js tests/mcp-pinned-update.test.js`. Check conflicting resolutions of an unchanged range, a changed signing key after proposal, multiple successive reviews and rejections before writes. The [browser checks](../tests/browser-pinned-update.js) follow two downloads, undo and a separate operator approval. See [the walkthrough](updates.md#hand-a-pinned-blueprint-to-an-operator) and [the v1 contract](spec.md#update-review).

## Runtime 1.14.0

Run `node qualification/portable/design.mjs .` with Node.js 24. [Review the portfolio update](updates.md) with no execution grants. Expect four new resources, two new approval rules, unchanged exports and rejection of an edited draft under an earlier review. Use `--studio` to inspect both signed versions in **comparison**. The separate `--separate` exercise uses Git and runs local adapters. Check the existing Web records, retained Mobile rejection, isolated Git outage and recovery, three tickets and three team notices.

Run `node --test tests/update*.test.js tests/mcp-update.test.js` for catalog identity conflicts, redirected bindings, removed approvals with unchanged counts, input forwarding, stale reviews, API permissions and restricted agent responses. The [browser test](../tests/browser-updates.js) previews, cancels, stages and undoes an update and checks a changed publisher identity. These are controlled examples. Release review cannot establish migration safety or independent interoperability.

## Adapter Checks 1.3.0 channel history

1. In a clean extracted kit, follow the [trial](../examples/adapter-checks/HISTORY.md). Review `node history-demo.mjs --export editions` and pass its exact approval to the same command with `--approve` only in an isolated test account. The [workflow](../.github/workflows/adapter-checks.yml) rehearses this with disposable data and keys on Ubuntu and Windows. Require 32 checks per handler and 7, 9, 10 and 11 signed definitions respectively per team, project, division and organisation in each version. Recheck the exported manifest and compare the two organisations without granting provider access.
2. Require two Git commits, two tickets, two notifications, four approvals, three Hub restarts and zero remaining resources. A pending notification must block the change. Verify the original receipt on the new provider, the second receipt and the return to the canonical signed destination. After withdrawing the first reviewer, require rejection of the first receipt and acceptance of the second.
3. Run `node --test history-channel.test.mjs history-suite.test.mjs reviewer-policy.test.mjs handoff.test.mjs`. Check both directions beyond the 20-message view, recovery from interrupted writes, retained delivery IDs, rejection of a 513th entry and rejection of changed or stale approval inputs. Keep the six-definition handoff covered for a channel without history.

The [decision](decisions/0044-channel-history.md) explains the limits. The trial controls every role, runs trusted native code and uses local test stores. It does not import an older store lacking the history contract, exercise a hosted message archive or establish independent operation.

## Adapter Checks 1.2.0 handoff

In the [standalone package](../examples/adapter-checks/HANDOFF.md), run `node --test handoff.test.mjs` with Git and Node.js 24 in an isolated test account. The test runs a reviewed native example with a new component identity and exercises separate test keys for its reviewer, component, adapter, team and project. Expect a changed working file to stay out of the committed export. Confirm rejection of a different verifier, a changed source URL or destination under an old approval, a changed receipt and a changed file in the stage.

The transfer contains the team's six signed definitions and no adapter. The signed project contains eight definitions. A fresh audit can check the same code against the enclosing project. A strict audit with `--received` must reproduce the earlier receipt. Only the explicit installation step can create a provider policy. That policy has no action grants.

The [workflow](../.github/workflows/adapter-checks.yml) reconstructs the same [synthetic Git commit](../examples/adapter-checks/fixture.mjs) locally for the Node channel at execution, endorsement and both consumer jobs. Compare the approval digests, the exact commit and the exported handler on Windows and Ubuntu. This is a controlled exercise. See [the decision](decisions/0043-channel-handoff.md) for what the report does and does not bind.

## Adapter Checks 1.1.0 with runtime 1.36.0

Run `node --test *.test.mjs` and `python -B -m unittest test_verify` from the [separate kit](../examples/adapter-checks/README.md) with Node.js 24, Python 3.12 and the listed Python dependency, a local Git supporting `--no-lazy-fetch` and loopback. Native execution requires trusted code. The [Git test](../examples/adapter-checks/channel.test.mjs) changes the uncommitted handler and checks the exact approved commit. It also checks a signed bundle that claims the wrong revision. The [receipt tests](../examples/adapter-checks/receipts.test.mjs) cover wrong values, retries, scope, output schema and ordering.

The [workflow](../.github/workflows/adapter-checks.yml) compares two builds. Each of four examples has 32 steps, including five expected refusals. Two Node examples also run with a separate approval in a network-disabled container. Another job signs the native reports. Ubuntu and Windows consumers reconstruct the plans and compare both the Node and Python verification results with the expected fingerprint. The [organization exercise](../examples/adapter-checks/channel-demo.mjs) verifies the Python channel proof and checks published adapter bytes. Require 6, 8, 9 and 10 definitions across the transfers, five signing identities, two Git commits, two tickets, two notices, four delivery approvals, two restarts, denial of changed code and zero resources after teardown. These are controlled trials. The synthetic identities share administration.

## Adapter Checks 1.0.0 with runtime 1.13.0

From the [separate ZIP](https://github.com/JanWein/OrgKit/blob/adapter-checks-v1.0.0/examples/adapter-checks/README.md) with Node.js 24, Git, Python 3.12 and the listed Python dependency, run `node --test *.test.mjs` and `python -B -m unittest test_verify`. The integration test executes reviewed examples natively and needs loopback. The [ticket suite](https://github.com/JanWein/OrgKit/blob/adapter-checks-v1.0.0/examples/adapter-checks/queue.json) has 27 successful responses and five expected refusals per implementation. The [CLI test](https://github.com/JanWein/OrgKit/blob/adapter-checks-v1.0.0/examples/adapter-checks/checks.test.mjs) also checks a stale approval, incorrect ordering, a plausible wrong count, a second signed entry point with identical files, a withdrawal and the [Git workflow](https://github.com/JanWein/OrgKit/blob/adapter-checks-v1.0.0/examples/adapter-checks/workflow.mjs) with the accepted release.

The [workflow](https://github.com/JanWein/OrgKit/blob/adapter-checks-v1.0.0/.github/workflows/adapter-checks.yml) compares two builds, runs synthetic Node.js and Python cases, exercises a separate Docker plan for Node.js and transfers only native reports to a signing job. Ubuntu and Windows consumers regenerate plans and compare both verifiers with the job's reviewer fingerprint. The infrastructure and role keys are under common administration. This measures compatibility within the controlled examples. Independent reviewers must establish the origin of a report before signing it.

## Runtime 1.13.0

Run `node --test tests/project-destinations.test.js tests/project-portfolio-release.test.js` with Node.js 24. [Handoff](../tests/project-portfolio-release.test.js) checks a fresh recipient with different credentials and URLs, refusal of a signed change to an approval rule and a twelve-project design with 48 resources and 24 workflows. [Local HTTP doubles](../tests/project-destinations.test.js) exercise two projects. A changed Matrix destination must stop a reviewed delivery. Restoring the original destination and retrying requires another decision. [Browser coverage](../tests/browser-destinations.js) checks how reviewers see those bindings. The [interoperability vectors](../examples/interop/test_connections.py) include the previous pin format.

With Linux Docker, Node.js and Python 3.12, `python qualification/projects.py` runs the [same two-project exercise](../qualification/project-destinations.mjs) against Gitea and Synapse. A CI regression after approval must stop the first Billing issue before creation. When CI recovers, an explicit retry can proceed. Billing should receive an issue and a message while Stock is still waiting for a successful check. After approving the second pair, verify the upstream contents and senders again after teardown. The [writer tests](../tests/checked-issues.test.js) check a newer commit and readback after an uncertain write. No external tenant is required. The twelve-project design test does not measure throughput. The two-project exercise uses synthetic data and coordinated accounts under one administrator.

## Portfolio with runtime 1.12.0

From the [standalone Portfolio package](../examples/portfolio/README.md), run `node --test check/test.mjs`, `node restart.mjs` and `node configured.mjs`. The [restart test](../examples/portfolio/restart.mjs) exercises two logins, separate approvals, retained data and an offline design review without execution grants. The [configured test](../examples/portfolio/configured.mjs) removes the original installation before a second operator binds the signed portfolio inside a larger blueprint. It checks an incorrect digest, mismatched key, changed project, stale review, modified archive, replaced checkout and a report belonging to the other project. It also checks that the receiver can approve one ticket, leave its notice pending, keep both checkouts unchanged and pass on the original release with the same digest.

The [Portfolio workflow](../.github/workflows/portfolio.yml) builds the package twice from the tracked add-on files and the pinned public runtime archive. An Ubuntu job sends the signed transfer to fresh Linux and Windows jobs. The workflow supplies digests separately from the transfer artifact. The jobs share an administrator. This tests operating-system and workspace boundaries. The same workflow cannot establish independent adoption, publisher identity in the real world or operator separation.

## Runtime 1.12.0

For [instance connections](connections.md), run `node qualification/portable/design.mjs . --separate` with Node.js 24 and Git. The same signed project runs against three local checkouts and three test reports within one Hub deployment. A temporary outage affects only Mobile. Its second commit cannot reuse the first revision's report. Check for four commits, six approvals, the retained rejection, three tickets and three notices. [Open Studio](../examples/project-transfer/VERBINDUNGEN.md) by adding `--studio` to stop at the pending Support decision and inspect the three revisions yourself.

The [policy tests](../tests/connection-policy.test.js) check paths, aliases and runner constraints. [Local execution](../tests/connection-runtime.test.js), [worker checks](../tests/connection-worker.test.js) and [delivery tests](../tests/connection-delivery.test.js) cover changed bindings, rotation and refusal to reuse approvals. The [Python vectors](../examples/interop/test_connections.py) verify digest calculation outside OrgKit. These tests use one administrator. They establish neither filesystem isolation nor control over independently managed identities.

For [design review](design.md), run `node qualification/portable/design.mjs .` with Node.js 24. The [exercise](../qualification/portable/design.mjs) signs two versions of a project portfolio, removes the author directory and verifies that the receiving team can pin both designs with no providers. It rejects a missing publisher and a mismatched archive digest. The [graph tests](../tests/design.test.js) check conflicting pins, forwarded values and agreement with an authorized plan. [API](../tests/design-api.test.js), [MCP](../tests/mcp-design.test.js) and [browser](../tests/browser-design.js) checks cover permission changes, outputs and the explicit choice to review a design.

With Git, add `--operate` for [deployment by a separate local role](../qualification/portable/operate.mjs). Two reviewed native programs implement four component types. The upgrade retains eight resources and adds four for Support. A rejected Mobile ticket stays rejected. Web and Support each produce one ticket and one notice. Removing the shared Git connection affects three readers. After restoration all twelve resources pass the health check and are removed. A single test controls every identity and one synthetic repository.

For [recovery](recovery.md), run `node qualification/portable/recovery.mjs .` with Node.js 24, Git and Python 3.12. The [exercise](../qualification/portable/recovery.mjs) stops a local worker after a real import, returns a failed readback through a local relay and restores two stores into fresh directories. It checks the rejected old review, a retry with the same operation identifier, provider readback, the pending notice and a third commit. [Hub tests](../tests/recovery.test.js), [audit failures](../tests/ledger-recovery.test.js), [route changes](../tests/recovery-routes.test.js), [MCP](../tests/mcp-recovery.test.js) and [browser checks](../tests/browser-recovery.js) cover permissions, reviewed designs, old pauses and the difference between the original transfer and remaining work. This uses synthetic data on one machine.

For [ticket history](ticket-history.md), run `node qualification/portable/history.mjs .` with Node.js 24, Git and Python 3.12. The trial signs four local publishers' contributions, installs two tracker implementations, transfers an unannounced ticket to Python and returns to Node.js. It checks the team log, eight delivery decisions and the retained database hashes. The [Hub tests](../tests/transfer-deliveries.test.js) check changed routes at plan and apply, the [worker tests](../tests/worker-snapshot.test.js) validate separately pinned contracts, and the [failure tests](../tests/snapshot.test.js) withhold events on failed readback. The [browser transfer](../tests/browser-transfer.js) independently exercises an edited SQLite contact store. These are coordinated, single-operator trials.

For [adapter authoring](adapter-starter.md), run `node qualification/portable/adapter.mjs .` with Git and Python 3.12. This signs and installs a separate Python implementation of the Git ticket queue and a reusable desk blueprint. Two commits require four human-role decisions, producing two tickets and two notices. The test checks unauthorized requests and changed code. The [browser checks](../tests/browser.js) compare both downloaded projects with CLI output. [Static review](../tests/review-adapter.test.js) covers changed dependencies and withdrawal. A [round trip](../tests/starter-migration.test.js) transfers edited text between two providers and retains both originals. These are controlled tests. The text transfer makes no claim about ticket history migration.

For [withdrawal during recovery](revocation.md#recover-with-an-independent-denial-list), run `node qualification/withdrawal.mjs`. It starts real local Hub, registry and worker processes with generated credentials, approves a Git ticket and queues a notice. The registry goes offline. The test activates a withdrawal, restores a pre-withdrawal backup, restarts and checks that dispatch remains blocked without losing the queue, ticket or report. A separate access review remains usable. The [two-cache TUF trial](../examples/revocations/README.md) measures download through first denial and checks rollback and key change. All identities and approvals are controlled fixtures.

For the [multi-publisher transfer](transfer.md), run `node --test tests/transfer.test.js tests/closure.test.js`. The [portable exercise](../qualification/portable/transfer.mjs) uses the public CLI and removes the sending directories before consumption. The [Git receiver](../examples/project-transfer/README.md) stages both adapters and compares their source with the trusted runtime. The [cross-host exercise](../qualification/handoff/README.md) uses the same commands to transfer two versions and preserve the receiving organization's records.

Use `npm ci`, `npm test` and `npm run test:ui` on a clean checkout. [Prerequisites and example commands](../README.md) include the interpreter and browser requirements. The test runner creates temporary deployment directories. Network fixtures bind to loopback. No external publication, cloud credentials or live customer records are required.

The [signed catalog trial](../qualification/catalog/README.md) exercises two registries near their per-namespace limits, remote discovery, reviewed updates, invalid signatures and revocation during an outage. Run `node qualification/catalog/verify.mjs` separately from the unit tests.

The [portable runtime exercise](../qualification/portable/README.md) tests the downloadable installation outside a core checkout. The [starter tests](../tests/starter.test.js) create a value contract, an adapter and a nested blueprint with separate keys. The [interactive project exercise](../examples/it-kit/README.md) checks two approval decisions and reads back both records for the same commit. The tests use disposable identities under common control.

| Goal | Reproducible evidence |
| --- | --- |
| 1. Publish a new component without a core patch | [CLI test](../tests/cli.test.js) runs the generator in a separate working directory, publishes a second component version and deploys a locked consumer. |
| 2. Introduce a new capability or integration | [Ecosystem test](../tests/ecosystem.test.js) creates a Python provider, a numeric metric contract and a counting component in a fresh namespace. It imports no platform SDK. |
| 3. Declare dependencies and compatible interfaces | The metric consumes another publisher's contacts. Its incompatible next release requires a different major version and fails planning. |
| 4. Discover, select, configure and connect | [Browser test](../tests/browser.js) edits a stage, adds a component, exercises undo and redo, disconnects a source, reconnects ports by dragging, exposes a new output and reloads the edited graph. It searches and adds a component on a narrow screen. |
| 5. Compose reusable blueprints | [Outreach kit](../examples/packages/north/outreach-1.0.0.json) connects two integrations to an external input. [Sales hub](../examples/packages/north/sales-hub-1.0.0.json) encapsulates a versioned database provider. |
| 6. Nest a blueprint inside a blueprint | [Enterprise](../examples/enterprise.json) wires the two packages together. The external publisher test nests a sales hub in a new company blueprint, then inserts that company into another organization. |
| 7. Deploy, connect and operate | [Operations tests](../tests/operations.test.js) verify actual SQLite data, CSV rows, generated drafts, action responses, health checks, missing-file repair, interrupted-run recovery and reverse teardown. |
| 8. Update independently | The registry fixture adds a new component minor release and a separate company patch. Locked output stays reproducible. Unlocked output changes from five contacts to three. A SQLite schema upgrade preserves an existing edit. |
| 9. Retrieve independent releases | Two HTTP paths in the test serve separate signed registries. One accepts anonymous reads, one requires a bearer token. A third publisher is a local directory. Wrong credentials fail and the token is absent from the provider environment. |
| 10. Identify and reject invalid or untrusted contributions | Negative cases cover corrupted blobs, forged signatures, wrong keys, namespace violations, overbroad transports, duplicate versions, changed executables, invalid settings, binding cycles, wrong outputs, stale plans, denied actions, concurrent application and cross-origin browser writes. |

## Additional release checks

| Area | Reproducible evidence |
| --- | --- |
| Independent distribution | [Publisher test](../tests/distribution.test.js) pushes signed releases to an authenticated registry and stages a verified executable before explicit authorization. |
| External systems and SDKs | [Developer tests](../tests/developer.test.js) detect an upstream change in a read-only HTTP directory and run Node and Python adapters through the same conformance cycle. |
| Execution | [Worker and Wasm tests](../tests/execution.test.js) check independent grants, scoped storage and restricted imports. [Three service processes](../tests/stack.test.js) run a complete deployment, event read, action, health check and teardown. |
| Team governance | [Hub tests](../tests/hub.test.js) cover signed OAuth access tokens, project separation, reviewer permissions, rejection, stale reviews, restoration, audit, metrics and repair after restart. The browser test covers planner and operator sessions. |
| Event consumption | [Event tests](../tests/events.test.js) reject malformed batches and exercise cursor pagination and source identity. |
| Agent integration | [MCP test](../tests/mcp.test.js) connects the official client over stdio, discovers tools, plans, proposes and exercises the allowed action. |
| Deployment evolution | [Evolution tests](../tests/evolution.test.js) check edits after nested renames, reversal, implementation swaps, protected storage, version selection, offline pins, key rotation and a schema-valid incorrect search. |
| Publisher transitions | [Publisher re-signing](../tests/resign.test.js) and [consumer rotation](../tests/rotation.test.js) exercise mixed signatures, deadlines, cache replacement, reviewed grants and direct offline cutover. |
| Withdrawal delivery and enforcement | [Optional TUF delivery](../examples/revocations/README.md), [offline denial](../tests/revocation.test.js) and [running Hub and worker](../tests/live-policy.test.js) check each operator decision separately. |
| Independent offers | [Federation test](../tests/federation.test.js) stages and runs two signed bundles from distinct loopback services. A third policy controls trust, release pins and revocation. |
| Delivery | [Workflow tests](../tests/workflows.test.js) exercise nested subscriptions, mapping, action denial, retries, rotation and duplicate suppression after a lost response. |
| Delivery authority | [Grant tests](../tests/delivery-grants.test.js) cover account removal, signer changes and redeployment. [Queue tests](../tests/delivery-queue.test.js) cover cursors, scope, fairness, upgrade, expiry and atomic scheduling. |
| Delayed completion | [SDK tests](../tests/pending-sdk.test.js), [receiver tests](../tests/task-receiver.test.js) and [remote delivery](../tests/deferred-delivery.test.js) exercise confirmation and withdrawal. Run `node qualification/delivery-restart.mjs` to terminate the Hub and worker between requests. |
| CI evidence for a ticket | [Status tests](../tests/ci-status.test.js) exercise the reader and [the Linux exercise](../qualification/projects.py) supplies a delayed status through Gitea and checks issue counts before and after success. No external build executes. |
| Recovery | [Stack test](../tests/stack.test.js) restores two stores and checks live queries. The Hub test also promotes a standby on the same host. |
| Isolation | [Container test](../tests/container.js) runs a provider as a non-root user and checks interfaces and mounts on Linux in CI. |
| Distribution quality | [CI](../.github/workflows/verify.yml) checks generated schemas, tests the release on Linux, packs the CLI and runs a deployment inside a read-only container. |

## 1.3 registry portability and contract evolution

| Area | Evidence |
| --- | --- |
| [Static mirrors](mirrors.md) | [CLI tests](../tests/mirror.test.js) check export and import without inherited authority, failure on changed bytes, migration between reviewed directories and continued access to the first snapshot. |
| [Contract evolution](evolution.md) | [Comparisons](../tests/capability-evolution.test.js) check requests and responses in their respective directions and test changes to examples, semantics and behavior suites. |
| [Two hosts](../qualification/handoff/README.md) | Separate jobs transfer public records and compare an independent job output digest before parsing. The receiving machine deploys a larger organization with its own local provider grants. |
| [Alternative toolchain](../examples/interop/README.md) | A standalone Python reader verifies static registries from the CLI and the Python publisher. The kit includes a test of signed, expired metadata. |
| [Public example](mirrors.md#try-a-complete-consumer) | [A fresh build](../tests/public-catalog.test.js) creates separate keys and reconstructs both adapter bundles. The tag workflow also checks the fixed signed sample from the release. |

## 1.2 discovery, composition and exchange

The [retained-data check](../qualification/upgrade-v1.mjs) uses a separate 1.1.0 checkout with `npm ci --omit=dev --ignore-scripts` installed. Run `node qualification/upgrade-v1.mjs ../OrgKit-1.1.0`. It edits an isolated SQLite record under 1.1.0, creates a checkpoint, applies the original root and lock under the current client, verifies health, rejects a changed root and restores into separate storage for readback using 1.1.0. This verifies recovery from the earlier checkpoint. Changes made after the checkpoint would require a separate transfer.

The [1.2 checks](https://github.com/JanWein/OrgKit/actions/workflows/verify.yml?query=branch%3Av1.2.0) add a five-repository exchange to the previous qualification jobs. The [acceptance ledger](ecosystem-gaps.md) distinguishes controlled runs, third-party products and outstanding external validation.

| Area | Evidence |
| --- | --- |
| [Discovery](market.md) | [Registry and index checks](../tests/market.test.js) cover collisions, restricted access, signer retirement, mirror failures, digest pins and cached reads. |
| [Cross-organization reuse](exchange.md) | [Exchange](../qualification/exchange.mjs) exercises separate keys, local repositories, registries and deployment stores including upgrades, substitution, failure and offline recovery under one operator. |
| [Composition](requirements.md) and [operating model](semantics.md) | [Planner checks](../tests/recommend.test.js) validate ranked alternatives. [Graph checks](../tests/semantics.test.js) verify N-Quads output and independent interpretations. [Browser checks](../tests/browser.js) cover mobile downloads and workflow review. |
| [Contract evidence](behavior.md) | [Suite tests](../tests/behavior.test.js) cover unexpected outputs and events, stale assessments, signature tampering and adapter changes. [Generated readers](openapi.md) share a version contract on disposable Gitea and Nextcloud. |
| [Blueprint releases](sharing.md) | [Consumer tests](../tests/pins.test.js) check nested versions, digests, signatures, reviewed publication and local authorization. |

Upgrade using a separate checkout with `npm ci` and `npm run build`. Preserve policies, private keys, provider files, configuration, deployment state and locks. Existing signed packages need no rewrite. Keep the original root file with an existing lock. The 1.2 onboarding sample adds domain annotations, which change the root digest. Use new demo directories to see the new examples. Upgrade consumers before using the optional dependency extension. Older runtimes can ignore the added metadata.

## 1.1 project and company packs

The [1.1 checks](https://github.com/JanWein/OrgKit/actions/workflows/verify.yml?query=branch%3Av1.1.0) extend the 1.0 suite.

| Area | Evidence |
| --- | --- |
| [IT and project delivery](projects.md) | [Local Git and service tests](../tests/projects.test.js) create a second commit, verify ticket and channel approvals, simulate a lost response and refuse a changed notice or an encrypted room. The integrated enterprise test expands 13 resources under five publishers. |
| Server interoperability | [Disposable Gitea and Synapse](../qualification/projects.py) use a private repository and room, test independent readback after teardown and remove the test services. |
| [Company components](office.md) | [Office tests](../tests/office.test.js) verify project separation, reviewer permissions, reporting history, two archives and a scoped MCP client. [Adapter checks](../tests/office-adapters.test.js) cover synthetic SCIM pagination, duplicate identities and conflicting writes. |
| DAV services | [Office trial](../qualification/office.py) reads real address books and confirms retained tasks on Radicale and Nextcloud. The Nextcloud job also verifies both stored WebDAV documents. |
| Visual builder | [Browser tests](../tests/browser.js) filter by layer, open a department to view its components, check card spacing and aggregate outputs, approve a ticket and a notice separately and read the channel. |

## 1.0 qualification

The [Verify workflow](../.github/workflows/verify.yml) runs separate jobs for the steps below. See the [tagged runs](https://github.com/JanWein/OrgKit/actions/workflows/verify.yml?query=branch%3Av1.0.0) for logs, timings and release evidence. No customer accounts or credentials are needed. The scripts provision synthetic data. Installing dependencies and downloading the pinned Nextcloud image require network access.

| Check | Expected observation |
| --- | --- |
| [Interrupted apply](../tests/workflows.test.js) | Abort an event append after the producer writes, then lose the acknowledgment of a committed batch. Retry the original operation and check one stored event and one delivery. |
| [Calendar integration](../qualification/caldav.py) | Run real Radicale and Nextcloud separately. A relay drops the response to a successful creation (201). A revoked credential returns 401. After rotation, another conditional creation returns 412. Read back the original task and count exactly one VTODO, even after teardown. |
| [Upgrade and rollback](../qualification/upgrade.mjs) | Start 0.3.0 at commit `4438aa2`, change a contact and leave a delivery awaiting review. Compare lock, audit chain, edit and untouched request on the current reader. Approve once and open a separate unmodified backup with 0.3.0. |
| [Upgrade an IT project](../qualification/upgrade-project.mjs) | Run `node qualification/upgrade-project.mjs ../orgkit-runtime-1.4.0 .`. Retain the first Git ticket, block the earlier approved notice, create a second ticket with a new approval and confirm only the second message after restart. |
| [Recovery](../qualification/recovery.mjs) | The first hosted Linux runner makes a stopped checkpoint, resumes, edits again and simulates loss. A second runner checks the archive and backup digests and verifies that the boot IDs differ. It recovers the checkpoint edit, both event records and five healthy resources. The later edit is absent. Approve the outstanding task and check two distinct stored tasks. |
| [Concurrent operations](../qualification/load.mjs) | Mix catalog access, planning, reconciliation, health checks, actions and events from two clients per project. Check row counts, isolation, errors and queue drainage. Report request counts, latency percentiles, event loop delay and peak sampled Hub RSS. |
| [Supply chain](../.github/workflows/verify.yml) | Check package signatures and available npm attestations, npm advisories, pinned Python requirements with [pip-audit](https://github.com/pypa/pip-audit), workflow configuration with [zizmor](https://docs.zizmor.sh/usage/) and selected Python adapter rules with [Ruff](https://docs.astral.sh/ruff/rules/). A separate tag job attests the source ZIP and npm production inventory. |

### Reproduce locally

After `npm ci`, run the following in a fresh Python 3.12 virtual environment. The Nextcloud command requires a Docker daemon running Linux containers. The last line expects a separate 0.3.0 checkout with its own `npm ci` already completed.

```sh
python -m pip install -r qualification/requirements.txt
python qualification/caldav.py radicale
python qualification/caldav.py nextcloud
npm run drill
npm run qualify
node qualification/upgrade.mjs ../OrgKit-0.3.0
```

The local drill uses the same machine. Only the two-job CI exercise checks a different Linux boot. The workload defaults to four projects and 180 seconds locally. CI runs 420 seconds. Set `ORGKIT_LOAD_SECONDS` and `ORGKIT_LOAD_PROJECTS` to vary the local trial. The test stops on assertion failure. It measures the selected runner at this concurrency.

The [load driver](../qualification/load.mjs) starts a separate [Hub process](../qualification/load-hub.mjs) with the synthetic operator credential. It collects request times using bounded [histograms](https://nodejs.org/api/perf_hooks.html#perf_hookscreatehistogramoptions) and reports approximate percentiles in milliseconds. After initial deployment the server samples [its own memory](https://nodejs.org/api/process.html#processmemoryusage) every 250 ms, grouped into at most twelve windows. Each window reports observed low and high RSS, low and high used JavaScript heap, and the final heap capacity and external allocation count in MiB. The last window includes requests draining beyond the requested duration. The sample excludes provider processes and the driver. Very short peaks can be missed. The server reports its own event loop delay. No forced garbage collection is used.

Through 1.2.0 the clients and Hub shared one process. Its reported RSS and event loop delay included the driver. Do not compare those numbers as if the scope were unchanged. Compare several steady-state windows at equal concurrency, Node version and hardware. Resident memory can include reserved heap space and native allocations. A rising RSS alone cannot establish a leak, and a short run cannot establish continuous availability.

The [independent trial](preview.md#independent-trial) describes how outside publishers can record their own results. The fixtures model separate publishers under independent signing keys. The external calendar servers use upstream software with disposable accounts. No independent adoption, commercial tenant, hostile multi-tenant isolation, independent human security audit or continuous availability has been established. [Architecture decisions](architecture.md) describe the remaining limits.
