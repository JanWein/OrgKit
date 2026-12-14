# Install the adapters for a complete blueprint

[Deutsch](installation.md) · [Receive a catalog](intake.md) · [Plan the checks](plan-checks.md) · [Prepare signed behavior reports](behavior.md#releases-v1) · [Check file schema](../spec/install-checks.schema.json)

A team wants one Git reader and a shared provider for tickets and team messages. Both ticket and message components must appear in the provider's release list. Neither may inherit credentials or write permissions just because the other uses the same adapter. In OrgKit 1.19 an operator can stage all selected programs, check their evidence and approve one new policy. The original catalog retains its empty provider grants.

## Try a project offline

Use Node.js 24 and Git in a verified [portable runtime](../START.md). These exercises run the reviewed example programs on your machine, in disposable workspaces.

```sh
node qualification/install-blueprint.mjs
node qualification/install-blueprint.mjs --operate
```

The first command signs local packages, imports a nested blueprint and builds a separate test installation. The test host reads a real Git checkout, checks three exported ports in six cases and tests duplicate deliveries against local SQLite stores. Its two writes are a separate replay test. The signed reports cover the read and event examples. The recipient checks them, stages two providers for three components and verifies the installed files and case locks without executing the adapters. Look for `executionPinsChecked: true` and `recipientExecuted: false` in the trial result.

The second command uses an event-producing Git reader. Both adapter releases contain identical program bytes under different signing keys. The recipient also installs a draft with two approval rules. A separate local Hub policy grants the checkout path and explicitly selected actions. The operator approves the ticket and restarts the Hub while the team notice is waiting. The same pending job must survive. After a second approval the team log must contain the reviewed commit exactly once. The test removes the three resources and discards the temporary project.

The [trial](../qualification/install-blueprint.mjs) and [Hub exercise](../qualification/installation-hub.mjs) use local test identities controlled by one administrator. No account on an external team service is required.

## Install from a catalog

Start with a local root blueprint, an operator policy with empty `providers` and a flat provider-to-adapter mapping. The [intake command](intake.md) can generate all three files. Prepare a private, writable parent for the new directory. Keep it protected from other writers. The staged code will stay there if you approve the installation.

Choose one mode. Use the same arguments on both passes.

### Require signed evidence

Prepare a [releases-v1 statement and endorsement](behavior.md#releases-v1) for each provided port of every distinct component release. Confirm the reviewer fingerprint and statement digest independently. Write your own check file. Its filenames are local operator inputs. Never accept paths or trust instructions from an unchecked contribution.

For [separately signed cases](signed-suites.md), start with the catalog approved through [`intake --suites`](intake.md#select-signed-tests). Use the generated `harness.json` and approved test export for each check. In the installation preview, compare `checks[].suiteSource` with `behaviorSuites` in the source policy. The check's `port` in the preview identifies the underlying component port. The test export in `suiteSource.port` can have a different name.

This example covers one Git component with one output. Replace both digest placeholders with the verified lowercase SHA-256 values.

```json
{
  "apiVersion": "orgkit/install-checks-v1",
  "checks": [
    {
      "harness": "tests/git.json",
      "port": "revision",
      "fixtures": "tests/inputs.json",
      "releases": "tests/bindings.json",
      "evidence": "reports/revision-proof.json",
      "publicKey": "reviewers/team.pub",
      "reviewer": "EXPECTED_REVIEWER_FINGERPRINT",
      "review": "APPROVED_STATEMENT_DIGEST"
    }
  ]
}
```

Paths resolve beside this file. Omit `fixtures` for an empty fixture map. Omit `releases` to use the installation's mapping. A different test harness may need additional helpers in the catalog and its own complete mapping. Any provider used by both graphs must resolve to the same adapter release. Keep test-only components out of the deployment graph.

For a workspace containing `draft.json`, `policy.json`, `bindings.json` and `checks.json` run the following from the runtime root.

```sh
node bin/orgkit.js install-blueprint ../workspace/draft.json ../workspace/staged --policy ../workspace/policy.json --releases ../workspace/bindings.json --checks ../workspace/checks.json
```

The verifier follows the tested export through nested blueprints. An adapter, a sibling port of the same type or a component that supplied an input to a test cannot cover a different output. One observation of the exact port suffices for repeated uses of the same component release. This does not predict behavior under other inputs. Missing, duplicate, unrelated or inconsistent checks stop the process before staging. A selected publisher cannot also be the reviewer.

### Set up an initial test installation

Only use `--without-evidence` when explicitly accepting the absence of behavior reports. The first isolated test host might need to generate those reports. No check failure selects this path automatically. Signature, inventory, trust and operator approval checks remain in force.

For the known Gitea and Nextcloud sample from the [intake walkthrough](intake.md) try

```sh
node bin/orgkit.js install-blueprint ../receiver/tools/draft.json ../receiver/staged --policy ../receiver/tools/policy.json --releases ../receiver/tools/bindings.json --without-evidence
```

Regenerate and inspect each operation before approving. The [PowerShell example](installation.md#2-code-mit-dem-laufzeitpaket-vergleichen) compares the entry and operation files byte by byte using SHA-256. An identical entry file can invoke different endpoints depending on its operation file.

## Review and approve

1. Check `blueprint` against your reviewed draft digest. Check all `releases`, signing keys, resource bindings and workflow endpoints. Treat the local paths in this report as private.
2. Check `withoutEvidence`. In evidence mode compare each row of `checks` with the intended component release, component port, contract, suite, adapter and reviewer. The preview verifies the signed claims against the catalog. It cannot recompute the test host's runtime locks.
3. Inspect the files at each provider's `directory`, starting with `entry`. Inspect all dependencies and runtime requirements. Check the complete list of components and allowed incoming contracts. Separate provider names are appropriate for unrelated privilege boundaries.
4. Only after approval repeat the identical command with `--review INSTALLATION_SHA256` using the top-level `review`. This digest covers the proposed installation, including the directory and evidence choice. It differs from each statement's approval digest.

Confirmation recomputes the review, checks the staged files, checks current publisher trust and creates a new policy beside the input policy. The path is returned as `output`. Its file hash must equal `installedDigest`. Keep the staging directory and catalog in place. If writing fails, inspect the files and start over in a fresh directory. There is no implicit update to a running project.

The installed policy retains a `behaviorSuites` entry only when the installation includes both its capability and its signed test blueprint. Installing the generated test harness retains the applicable assignments. Installing the business blueprint normally excludes the test-only releases. Keep the original catalog for future evidence checks.

## Decide what may run

Continue with [activation review](activation.md) to compare a proposed policy with the approved installation, inspect every exposed action and bind a Hub project to that decision.

The new policy authorizes the reviewed adapter for the listed component digests and incoming contracts. Selecting it for deployment permits lifecycle execution. Actions start empty. There are no provider credentials, worker addresses, destinations or automatic workflow permissions. A write workflow must still fail planning until an operator grants the necessary actions. Use a separate policy for these decisions. Inspect native code and restrict execution to an appropriate environment.

For a test harness with the required sources and explicitly granted read-only actions, use [installed evidence verification](behavior.md#releases-v1) to recompute the test case locks. The installation report itself always has `executionPinsChecked: false`. Review the actual plan and any configured destinations before approving deployment. Repeat installation from the original grant-free catalog for upgrades, after a withdrawal or after a signing key changes. Keep the prior installation for any approved rollback.

The original [single-component installer](preview.md#review-a-bundle) remains available. The [wire rules](spec.md#blueprint-installation) and [decision](decisions/0021-blueprint-installation.md) describe scope and compatibility.
