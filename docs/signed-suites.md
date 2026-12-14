# Publish behavior tests for someone else's contracts

[Deutsch](signierte-tests.md) · [Build the example project](authoring.md) · [Behavior evidence](behavior.md#releases-v1)

A test publisher can add expected values, read operations and events for existing contracts in a separate signed Blueprint. The component and contract publishers keep their original releases. The operator chooses the tests explicitly with `intake --suites`. The signature identifies who supplied the cases. A separate reviewer endorses the observed results.

## Try it locally

Use Node.js 24 and Git in the root of a trusted [runtime](../START.md) or a prepared checkout. Choose one command. All run native example adapters under your account with synthetic data. Use a disposable environment. Both `--operate` and `--compare` start a local Hub on loopback.

```powershell
node qualification/authoring.mjs --verify
node qualification/authoring.mjs --operate
node qualification/authoring.mjs --compare
```

- `--verify` uses nine local publisher keys and twelve signed packages. The test host runs six cases. The recipient checks three signed reports without running adapters. Look for `evidence.matched` equal to 3 and `evidence.recipientExecuted` equal to `false`.
- `--operate` repeats verification and adds installation, activation and two separate approvals. The Hub restarts between the ticket and the team notice. Expect one ticket, one notice and `deployment.duplicatesAfterReconcile` equal to 0.
- `--compare` [checks two ticket implementations](shared-tests.md) against the same cases. It requires Python 3.12 with SQLite available as `python`. Expect eight cases and four signed reports across the project.

The [trial](../qualification/project-checks.mjs) simulates all roles on one machine and removes its temporary files. It does not establish independent adoption or certification.

## 1. Adapt the test Blueprint

Continue in the PowerShell 7.4+ session from [the authoring guide](authoring.md) after step 5. Keep its private workspace, `New-SamplePublisher` helper and unexpired listings. The commands below use fresh paths and local registries.

Inspect [behavior.json](../examples/projects/blueprints/behavior.json). It connects `forge/git` to `desk/triage` and runs the same expectations for Billing and Stock.

| Export | Expected first result | Additional checks |
| --- | --- | --- |
| `head` | Project and independently supplied Git commit | `current` returns the same revision and `changed` carries it |
| `queue` | Zero tickets opened | `recent` returns an empty list and there are no events |
| `channel` | Zero tickets and messages | `recent` returns an empty list and there are no events |

To adapt it, edit a copy and point `$draft` below to that copy. Choose your own publisher, name and version. Keep the ports under `metadata["orgkit.suites"].ports` aligned with `provides` and `exports`. Each port uses `orgkit/behavior-v1` with 1–16 distinct case IDs. Provide concrete inputs and expected results. Use `{"$fixture":"commit"}` for a value each role can check against a known Git checkout. An empty `events` array asserts silence. Omitting it skips that assertion.

```powershell
$suite = 'checks/project@1.0.0'
$draft = Join-Path $sample 'blueprints/behavior.json'
$test = node $cli design $draft --policy project/policy.json --save tests-pinned.json | ConvertFrom-Json
$test.manifest.metadata | ConvertTo-Json -Depth 30
```

Review the test cases and seven dependency pins before signing. The root must be self-contained. Exclude workflows, moves and transfers at every level. Every component, including helpers, must already belong to the requested project or catalog. Each declared test export must resolve to an actual component output in that selection.

## 2. Import definitions without adapters

```powershell
New-SamplePublisher checks tests-pinned.json $test.review
$only = 'intake','desk/triage@1.0.0','forge/git@1.0.0','test-catalog','--catalog-only'
$lookup = '--indexes','indexes.json','--anchors','anchors.json','--suites',$suite
$preview = node $cli @only @lookup | ConvertFrom-Json
$preview | ConvertTo-Json -Depth 12
```

Review `publishers`, `releases`, `suiteLinks`, `issues` and `indexErrors`. The three `behaviorSuites` entries bind an exact contract to the test Blueprint, export, package digest and signer. Only after approving the preview, repeat the same request with its digest.

```powershell
if (!$preview.ready -or !$preview.review) { throw 'Incomplete preview' }
node $cli @only @lookup --review $preview.review
node $cli catalog checks/project --policy test-catalog/policy.json
```

This writes local packages, public keys and a policy with empty `providers`. The tests have not run. In both regular and `--catalog-only` intake, `--suites` accepts one to eight distinct exact Blueprint references in a single comma-separated argument without spaces. Keep these separate from the requested roots. Intake accepts up to 256 test assignments in total. Omitting `--suites` selects no external tests. Embedded `orgkit.behavior` cannot be replaced.

By default, select one test export per contract version. To compare implementations, add `--by-output` alongside `--suites` in either mode, both for preview and approval. Check `behaviorSuites` for one shared `suite` digest per contract version and one binding per selected component output, such as `partner/tickets@1.0.0#queue`. Unselected outputs of that contract remain at `missing-suite`. Use identical cases and fixtures across implementations and collect a separate signed report for each output.

## 3. Include the same tests with a deployment

For this local example, inspect the saved project and [sample adapter](../examples/projects/provider.mjs) first. The following block signs the project and builds three local Adapter releases using the same provider names as the trial. It creates no grants. With your own releases, use independently checked sources and adapter mappings instead.

```powershell
$projectReview = node $cli design engineering.json --policy project/policy.json | ConvertFrom-Json
New-SamplePublisher operator engineering-pinned.json $projectReview.review
$program = Get-Content "$sample/provider.mjs" -Raw
$bindings = @{
  'forge/git' = 'localgit/reader@1.0.0'
  'issues/tickets' = 'localqueue/issues@1.0.0'
  'chat/channel-log' = 'localchat/messages@1.0.0'
}
foreach ($provider in $bindings.Keys) {
  $name, $version = $bindings[$provider].Split('@')
  $namespace = $name.Split('/')[0]
  $slug = $provider.Split('/')[1]
  $code = $program.Replace("'forge/$slug'", "'$provider'")
  $bytes = [Text.Encoding]::UTF8.GetBytes($code)
  $digest = [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($bytes)).ToLowerInvariant()
  @{
    apiVersion = 'orgkit/v1'; kind = 'Adapter'; name = $name; version = $version
    title = $provider; runner = 'node'; sha256 = $digest
    content = [Convert]::ToBase64String($bytes)
  } | ConvertTo-Json | Set-Content "$namespace.json"
  New-SamplePublisher $namespace "$namespace.json"
}
$bindings | ConvertTo-Json | Set-Content bindings.json
$profiles = foreach ($ns in 'localgit','localqueue','localchat') {
  $indexes.indexes.Remove($ns)
  Get-Content "$ns/listing.json" -Raw
}
('[' + ($profiles -join ',') + ']') | Set-Content tools.json
$indexes.indexes.tools = @{ file = 'tools.json' }
$indexes | ConvertTo-Json -Depth 6 | Set-Content indexes.json
```

OrgKit reads up to eight index sources. The final lines group the three signed adapter listings into one JSON array without rewriting their contents. All nine publishers keep separate trust anchors.

Use regular intake with the same `@lookup` arguments, including `--suites checks/project@1.0.0`.

```powershell
$full = 'intake','operator/engineering@1.0.0','catalog','--as','recipient/project@1.0.0','--releases','bindings.json'
$selected = node $cli @full @lookup | ConvertFrom-Json
$selected | ConvertTo-Json -Depth 12
```

Check the twelve exact releases, three adapter mappings and three suite assignments. Accept the new intake digest, then inspect the candidate test Blueprint.

```powershell
if (!$selected.ready -or !$selected.review) { throw 'Incomplete preview' }
node $cli @full @lookup --review $selected.review
$deployment = '--policy','catalog/policy.json','--releases','catalog/bindings.json'
$find = 'find-harnesses','catalog/draft.json',$suite
$plan = node $cli @find @deployment | ConvertFrom-Json
$plan | ConvertTo-Json -Depth 12
```

Confirm the export names, six cases, permitted reads and sole fixture `commit`. After review, save the pinned wrapper and the template.

```powershell
node $cli @find @deployment --save tests --review $plan.review
```

Use `tests/harness.json` exactly as saved. It pins the signed test Blueprint as a child so its package digest and publisher are part of the evidence. The source draft alone cannot substitute for that wrapper.

## 4. Separate the test host and reviewer

Run this section only on an isolated test host with reviewed adapter installations, a dedicated `catalog/host.json` retaining the suite approvals, and a disposable Git repository named `checkout`. Set `$cli` to the trusted CLI on this host. Transfer the reviewed `tests` files and keep private signing keys off the host. See [the test host setup](../qualification/project-evidence.mjs) for package inventories, repository access and the exact read grants. Lifecycle actions can affect real systems. A fresh state directory provides no sandbox.

```powershell
$commit = git -C checkout rev-parse --verify 'HEAD^{commit}'
@{ commit = $commit } | ConvertTo-Json | Set-Content tests/fixtures.json
$head = 'tests/harness.json','head','--releases','tests/bindings.json','--input','tests/fixtures.json'
node $cli exercise @head --policy catalog/host.json --state run-head > head-statement.json
```

Repeat for `queue` and `channel` with separate new state directories and report files. Omit `--input` for those two ports. On a separate review machine, set `$cli` to the trusted CLI and use your own catalog, the identical wrapper and bindings, independently checked fixture values and the received statement.

```powershell
$head = 'tests/harness.json','head','--releases','tests/bindings.json','--input','tests/fixtures.json'
node $cli review-statement head-statement.json @head --policy catalog/policy.json
```

Check `suiteSource`, the observations and the test environment. Catalog review leaves `executionPinsChecked` false. It cannot prove the run occurred. Follow the [endorsement and verification steps](behavior.md#releases-v1) for each accepted statement. Use a reviewer key distinct from every selected publisher across the deployment and all test reports. Confirm its fingerprint independently. Recipients can check the completed [evidence checklist](plan-checks.md) before installation. The tests cover the stated reads and initial events. The two workflow writes require their own operational checks.
