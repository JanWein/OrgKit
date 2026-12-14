# Work with several test publishers

[Deutsch](mehrere-tests.md) · [Discover signed test blueprints](harnesses.md) · [Review a report](behavior.md#releases-v1) · [Wire rules](spec.md#combining-behavior-checks)

A Git reader supplies the commit, a tracker records a review ticket and a team log receives a notice. Each contributor can expose just the output they test. The operator chooses which blueprint to use for each output. A reviewer can then check a run using the test environment's own package selection.

## Try it with Git

From a [verified runtime](../START.md) with Node.js 24 and Git, run the exercise in a temporary environment.

```sh
node qualification/install-blueprint.mjs --split
```

| Signed test blueprint | Components used on its test host | Tested export |
| --- | --- | --- |
| `checkgit/probe@1.0.0` | Git | `head` |
| `checkdesk/probe@1.0.0` | Git and tracker | `queue` |
| `checkteam/probe@1.0.0` | Git, tracker and team log | `channel` |

Look for `preparedChecks` and `combinedChecks`. Both progress from one to three. The first counts assigned outputs. The second counts independently signed observations accepted by the recipient's verifier. The last blueprint uses all three components, but its report covers only the channel.

The [trial](../qualification/split-checks.mjs) creates three publisher keys, separate registries and one installation per test graph. A previously staged deployment may lack the test-only packages. Check execution pins on each test host with its own local grants. The receiving installation only selects packages required for deployment. Six cases exercise observations, then a separate write test checks one ticket and one message and suppresses two duplicates. All roles and test data here have one administrator. The sample executes native code under your OS account.

## Choose a combination

In Studio choose **Prepare design → Review design → Behavior checks → Find test blueprints**. Use **Add** on matches across pages. Choose **View coverage** to see assignments, remaining gaps, overlapping outputs and unused choices. To lower a blueprint's priority, remove it and add it again. Studio keeps the list only in the open review. A changed design or a changed selection detected on a revisited page clears the list.

Copy the command shown in Studio and substitute your own paths. The CLI resolves every selection again. The following illustrates the order in a catalog containing the three Git releases, with `project.json` as the operator's deployment root.

```sh
node bin/orgkit.js prepare-checks project.json checkgit/probe@1.0.0 checkdesk/probe@1.0.0 checkteam/probe@1.0.0 --policy catalog/policy.json --releases catalog/bindings.json --require-complete
```

For a reproducible smaller example, complete [the offline intake](intake.md) first. That catalog contains a single test blueprint with two exports. Run these commands from the OrgKit runtime directory.

```sh
node bin/orgkit.js prepare-checks ../receiver/tools/draft.json operations/tools@1.0.0 --policy ../receiver/tools/policy.json --releases ../receiver/tools/bindings.json
```

Review the original signed releases, their defaults, helper dependencies and adapters. Each assignment is for one exact component version and physical port. `overlaps` identifies alternatives in your chosen order. The first match wins. A completely shadowed selection appears in `unused` and produces no files. The structural report may say `complete: true` even though `verified` and `executed` are false. Inputs still have to work on a real test host.

If a test needs additional providers, supply `--test-releases FILE` on both calls. Map exactly the union of providers used by the active test graphs, including every helper. Shared providers must retain the deployment's selected adapter release. Each folder gets just the mapping for its graph.

Replace `PREPARATION_SHA256` with the preview's `review` after checking the selection. Use a fresh directory.

```sh
node bin/orgkit.js prepare-checks ../receiver/tools/draft.json operations/tools@1.0.0 --policy ../receiver/tools/policy.json --releases ../receiver/tools/bindings.json --save ../receiver/tests --review PREPARATION_SHA256 --require-complete
```

The combined `checks-template.json` contains one entry per assigned output. Each `test-01`, `test-02` and subsequent directory has its own `harness.json`, `bindings.json` and `checks-template.json`. Use the root template for one operator or distribute individual folders to approved test operators along with access to the matching catalogs. The templates have blank trust fields.

## Verify the returns

Only use operator-controlled check files. Review each local reference before use. A checklist can point to files readable by your account. Verify each reviewer's public key fingerprint and statement digest through an independent channel. The reviewer must be distinct from all publishers in the deployment and **every test in the set**, including helpers used by another report. Two individually acceptable reports can conflict when combined.

Follow [the reporting procedure](behavior.md#prepare-the-test) for each export. For the two-reader example save one filled template entry each in `../receiver/tests/gitea.json` and `../receiver/tests/nextcloud.json`. Keep the enclosing `orgkit/install-checks-v1` document for each. The two exports have different fixture values even though they share a contract. The automated equivalent, `node qualification/plan-checks.mjs`, uses two reviewer keys, separate directories and simulated Gitea and Nextcloud replies.

```sh
node bin/orgkit.js combine-checks ../receiver/tools/draft.json ../receiver/tests/gitea.json ../receiver/tests/nextcloud.json --policy ../receiver/tools/policy.json --releases ../receiver/tools/bindings.json --require-complete
```

Check the matched outputs, reviewers and statement digests. Both `sources` and `matched` should be 2 here. Duplicate claims for an output are rejected. Replace `COMBINATION_SHA256` with the new preview's `review`.

```sh
node bin/orgkit.js combine-checks ../receiver/tools/draft.json ../receiver/tests/gitea.json ../receiver/tests/nextcloud.json --policy ../receiver/tools/policy.json --releases ../receiver/tools/bindings.json --require-complete --save ../receiver/checks.json --review COMBINATION_SHA256
node bin/orgkit.js plan-checks ../receiver/tools/draft.json --policy ../receiver/tools/policy.json --releases ../receiver/tools/bindings.json --checks ../receiver/checks.json --require-complete
```

The saved document preserves input order and uses absolute paths resolved from each contributing list. Keep the referenced files intact and private. Move the originals to a new host only with an operator's approval and repeat verification against that host's paths. Never publish the combined file.

Both commands support partial progress. Supply 1–16 distinct blueprint references for preparation or 1–32 check documents for verification. A valid partial result exits 0 by default. With `--require-complete` it exits 2 and writes nothing. Invalid input exits 1. For a later batch, combine an existing partial file with only the newly received claims. [Installation](install-blueprint.md) rechecks the full evidence and needs a separate decision.
