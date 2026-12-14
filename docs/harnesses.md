# Find a signed blueprint for a behavior test

[Deutsch](testentwuerfe.md) · [Intake](intake.md) · [Checklist](plan-checks.md) · [Test and review](behavior.md#releases-v1)

A project can turn a Git commit into a ticket and a team message. Running that workflow during a component test could send a real message. Publish the connected components as a separate blueprint without the workflow. A recipient can then discover its testable outputs and prepare a pinned copy with OrgKit 1.22.

## Try both examples

Run these commands in the [verified runtime](../START.md) with Node.js 24 and Git. The exercises use disposable local workspaces and run bundled adapter code under your OS account. The same administrator controls the publishers, test hosts, reviewers and recipients.

```sh
node qualification/install-blueprint.mjs
node qualification/plan-checks.mjs
```

| Look for | Git project | OpenAPI readers |
| --- | --- | --- |
| Selected signed blueprint | `forge/desk@1.0.0` | `operations/tools@1.0.0` |
| Verified outputs over time | `matchedChecks` advances from 0 to 2 to 3 | `matched` advances from 0 to 1 to 2 |
| Changed input refused | Another commit | Swapped version values |
| Separate effects | One local ticket and one team message, two duplicates suppressed | Simulated Gitea and Nextcloud responses on loopback |

## Find matching exports

Complete [intake](intake.md) first. Use the same OrgKit directory and the sibling `receiver/tools` catalog. Keep the grant-free policy and the adapter release mapping. The following search and preview read only local files.

```sh
node bin/orgkit.js find-harnesses ../receiver/tools/draft.json --policy ../receiver/tools/policy.json --releases ../receiver/tools/bindings.json
```

Look at `candidates[].tests`. Both readers expose a physical port called `data` under the same contract. The harness calls one export `gitea` and the other `nextcloud`. Both require a local test value named `reported`. Each proof has to identify the right reader. A repeated instance of the same component release can share a proof for a given physical port.

If a checklist row has a `suiteSource`, only its approved signed blueprint and export can match that row. Compare the candidate reference, SHA-256, signer and export with the source. A second blueprint exposing the same contract cannot replace it. If the required release is missing, repeat [intake with the selected suites](intake.md#select-signed-tests) in a fresh directory.

Each page inspects up to eight signed blueprint records in reference order. Large results can shorten a page. Follow `--offset N` with the returned `nextOffset` even if the page was empty. Stop at `null`. Hold the catalog fixed during a search. Select a known exact reference to diagnose an omitted candidate, for example a blueprint that still contains a nested workflow or lacks a dependency.

In Studio choose **Prepare design → Review design → Behavior checks → Find test blueprints**. Expand a match to see the required providers, cases, test value names, read actions, package digest and signer. Studio only looks up candidates on request. If the design changes, repeat the review.

## Choose a test blueprint

```sh
node bin/orgkit.js find-harnesses ../receiver/tools/draft.json operations/tools@1.0.0 --policy ../receiver/tools/policy.json --releases ../receiver/tools/bindings.json
```

Compare `blueprint` with [your checklist](plan-checks.md). Check the candidate digest and signing key against the approved catalog. Review the original signed blueprint, including input defaults, additional nodes and executable dependencies. A structural match can still require inputs that the cases do not provide.

The CLI chooses only mappings for providers the test uses. If the test adds a helper, supply the **entire** test mapping with `--test-releases test-bindings.json`. Every shared provider must use exactly the same adapter release. Keep this option for both preview and save.

Replace `REVIEW_SHA256` with the `review` value from the preview after checking it. Use a new destination in a private, operator-controlled parent directory.

```sh
node bin/orgkit.js find-harnesses ../receiver/tools/draft.json operations/tools@1.0.0 --policy ../receiver/tools/policy.json --releases ../receiver/tools/bindings.json --save ../receiver/test --review REVIEW_SHA256
```

| File inside `../receiver/test` | How to use it |
| --- | --- |
| `harness.json` | Check its SHA-256 against `harness`. Use the generated parent as the test root. Its `imported` child and dependencies have exact digest and signer pins even when `candidate.pinned` was false. |
| `bindings.json` | Use this narrower mapping for the test host and the reviewer. |
| `checks-template.json` | Each row names a harness export. Fill in local fixture and proof paths, public key, reviewer fingerprint and statement digest. Paths resolve from the completed file. |

## Run and verify separately

Follow [the test and review procedure](behavior.md#prepare-the-test) on an approved test host. Exercise each export using the generated harness and test mapping. Supply the appropriate local fixture file for each proof. The statement includes the signed child as a subject. Obtain the reviewer's key fingerprint and the approved statement digest independently. The save digest authorizes file creation only.

If you need several harnesses, [prepare their assignments and combine the filled lists](combine-checks.md). Save the finished document as `../receiver/test/checks.json`. Return to the deployment root and mapping for verification.

```sh
node bin/orgkit.js plan-checks ../receiver/tools/draft.json --policy ../receiver/tools/policy.json --releases ../receiver/tools/bindings.json --checks ../receiver/test/checks.json --require-complete
```

A selected blueprint can cover a subset of the checklist. The recipient still needs a proof for every required output before [checked installation](install-blueprint.md). Test writes, deployment permissions and delivery separately.

## Share a test blueprint

Publish a [signed Blueprint](design.md) alongside the relevant components. Export each tested port, declare any case inputs, and keep defaults free of sensitive data. Omit workflows, moves and transfers throughout the graph. The recipient needs an approved local catalog containing the blueprint, its dependencies and the selected adapters.

For an embedded [behavior suite](behavior.md#author-a-suite), follow its fixture names and explain how to obtain the values. If the contract has no suite, you can [publish the cases with your test blueprint](signed-suites.md) under `metadata["orgkit.suites"]`. In this case you must pin the dependencies before signing. Recipients select the exact release with `intake --suites`. Publishing alone leaves their policy unchanged.

Review the [wire rules](spec.md#signed-test-blueprints) and [design decision](decisions/0024-portable-harnesses.md).
