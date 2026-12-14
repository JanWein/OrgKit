# Compare two implementations of one ticket contract

[Deutsch](gemeinsame-tests.md) · [Publish signed tests](signed-suites.md) · [Combine evidence](combine-checks.md)

Billing uses a Node.js ticket queue. Stock uses a Python implementation. Both expose `forge/queue@1.0.0`. Use `intake --suites … --by-output` to apply the same expectations to both and require a separate signed result for each implementation.

## Run the local comparison

Start in a trusted [runtime](../START.md) or prepared checkout with Node.js 24, Git and Python 3.12 with SQLite available as `python`. Use a disposable environment. The exercise runs native adapters under your account and starts a local Hub.

```powershell
node qualification/authoring.mjs --compare
```

The controlled example runs eight cases, two for each of four outputs. The recipient checks four signed reports. A separate operational exercise requires four approvals, one for opening a ticket and one for posting a team message in each project. One administrator controls the simulated roles. The trial removes its temporary folders.

## Follow an export to its component

The [deployment](../examples/projects/blueprints/comparison.json) exposes six ports. Both teams reuse the same Git and chat component releases, so each of those outputs needs one report across the two instances. The ticket components come from different publishers. Each needs its own report.

| Project exports | Exact component and port | Signed test Blueprint | Test export |
| --- | --- | --- | --- |
| `head-a`, `head-b` | `forge/git@1.0.0#head` | `checks/project@1.0.0` | `head` |
| `queue-a` | `issues/tickets@1.0.0#queue` | `checks/project@1.0.0` | `queue` |
| `queue-b` | `partner/tickets@1.0.0#queue` | `peer/queue@1.0.0` | `inbox` |
| `channel-a`, `channel-b` | `chat/channel-log@1.0.0#channel` | `checks/project@1.0.0` | `channel` |

For Stock, `queue-b` and the test alias `inbox` both resolve to `tracker.queue`. In the checklist, inspect `suiteSource.target` for the exact release and physical port. The shared contract alone cannot identify the implementation.

## Select the tests from supplied catalogs

The manual commands assume you have current signed listings and registries for the project, all dependencies, both test Blueprints and the four adapters. Use your own `indexes.json` and `anchors.json` in a private working copy. Verify each publisher fingerprint and location independently. The [intake guide](intake.md) explains both files. For this example the `adapters` object in `anchors.json` contains these mappings.

```json
{
  "forge/git": "localgit/reader@1.0.0",
  "issues/tickets": "localqueue/issues@1.0.0",
  "partner/tickets": "partner/reader@1.0.0",
  "chat/channel-log": "localchat/messages@1.0.0"
}
```

```powershell
node bin/orgkit.js intake office/comparison@1.0.0 catalog --as recipient/project@1.0.0 --indexes indexes.json --anchors anchors.json --suites 'checks/project@1.0.0,peer/queue@1.0.0' --by-output
```

Check the destination, signers, digests, `suiteLinks` and `behaviorSuites`. Under `forge/queue@1.0.0`, expect one `suite` digest and two `outputs` entries. After accepting a ready preview, repeat the same command with `--review INTAKE_DIGEST`, replacing the placeholder with its `review`. Leave `catalog` absent until intake creates it. No execution rights are granted.

The choice is explicit. Without `--by-output`, two test definitions for the same contract are rejected. With it, OrgKit groups even a single selected source by output. Selecting only `checks/project@1.0.0` leaves the partner queue at `missing-suite`. No test is assigned automatically to another implementation.

## Prepare and check the four reports

```powershell
node bin/orgkit.js plan-checks catalog/draft.json --policy catalog/policy.json --releases catalog/bindings.json
node bin/orgkit.js find-harnesses catalog/draft.json --policy catalog/policy.json --releases catalog/bindings.json
node bin/orgkit.js prepare-checks catalog/draft.json checks/project@1.0.0 peer/queue@1.0.0 --policy catalog/policy.json --releases catalog/bindings.json --require-complete
```

The first report has four pending outputs and zero verified reports. Discovery lists candidate Blueprints. In the last report, expect `expected` and `covered` to equal 4. Review the assignments and bindings. Repeat the last command with `--save prepared --review PREPARATION_DIGEST` using its own `review`. Use `prepared/test-01` for `head`, `queue` and `channel`, and `prepared/test-02` for `inbox`. Each folder has its own `harness.json` and `bindings.json`.

Use the saved wrappers on isolated test hosts. Follow [the review and signing steps](signed-suites.md) with a reviewer key distinct from all selected publishers. Fill a copy of `prepared/checks-template.json` named `prepared/checks.json` with the four endorsements, trusted reviewer details, statement digests and applicable fixture paths.

```powershell
node bin/orgkit.js plan-checks catalog/draft.json --policy catalog/policy.json --releases catalog/bindings.json --checks prepared/checks.json --require-complete
```

Expect `matched` equal to 4 and `complete` true. Strict mode exits 2 for incomplete coverage and 1 for invalid input. A complete report grants no deployment or workflow approval.

## Contribute a compatible test

Compare the [original queue cases](../examples/projects/blueprints/behavior.json) with [the partner's inbox cases](../examples/projects/blueprints/peer-behavior.json). Publish a signed, dependency-pinned test Blueprint without workflows or open parent ports. Its components must already belong to the requested graph. Each output can have one selected test. Embedded contract tests cannot be replaced.

For a given contract version, preserve the entire test object, including case order and JSON key order. OrgKit hashes its compact JSON representation. The reports for that contract must also have identical fixture digests. Both queues use empty fixtures. Only the Git check needs the independently obtained commit. Matching these cases establishes agreement on the tested behavior, without proving that the implementations are interchangeable in every use.
