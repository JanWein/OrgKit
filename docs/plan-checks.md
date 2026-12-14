# Find the evidence missing from a blueprint

[Deutsch](pruefliste.md) · [Receive a catalog](intake.md) · [Collect signed reports](behavior.md#releases-v1) · [Install](install-blueprint.md)

A Git reader supplies a commit to a review desk. The desk opens a ticket and sends a team message. The tracker and team log use one provider, but each exposes a different output. Which tests does the operator need before installing that blueprint?

## Try the two exercises

Run either command inside a [verified runtime](../START.md) with Node.js 24. The first also needs Git. Both run the bundled example code as your OS user in temporary workspaces. All keys and roles are controlled by the exercise.

```sh
node qualification/install-blueprint.mjs
node qualification/plan-checks.mjs
```

- The Git example verifies two of three outputs, then all three. Look for `"matchedChecks": [0, 2, 3]`. It runs six behavior cases. A separate write test checks one ticket and one team message and attempts two duplicate deliveries. Add `--operate` to exercise a Hub restart with two local approval decisions.
- The second example rebuilds two OpenAPI readers and compares their files with the signed packages. A loopback server simulates Gitea and Nextcloud. Look for `"matched": [0, 1, 2]`. A changed proof and an installation with one missing report must both fail. The recipient checks staged files without running either reader.

Both examples discover a [signed test blueprint](harnesses.md) in the local catalog. Use the same command to prepare a template with the correct export names for your own tests.

For separate contributors, [prepare an ordered selection and verify several reports together](combine-checks.md). The resulting local list works with `plan-checks --checks` and `install-blueprint --checks`.

## Start with your own catalog

First complete the [local intake exercise](intake.md) through approval. From the OrgKit directory run the following command. The source policy must have no provider grants. Supply files and local catalog locations under your control, including any mounted directories. There is no registry fetch, installation or test run here.

```sh
node bin/orgkit.js plan-checks ../receiver/tools/draft.json --policy ../receiver/tools/policy.json --releases ../receiver/tools/bindings.json
```

Each output of each distinct component version needs evidence, including internal outputs. Repeated instances of the same version share a row for each port. Expand nested aliases all the way to the component. The two example readers use the same contract and physical port name.

| Component | Port | Root export | Instance | Test value name |
| --- | --- | --- | --- | --- |
| `readers/gitea@1.0.0` | `data` | `gitea` | `imported/gitservice` | `reported` |
| `readers/nextcloud@1.0.0` | `data` | `nextcloud` | `imported/cloud` | `reported` |

A `pending` row has a suite that passes static inspection. Check its cases and decide whether those observations cover your use. A `missing-suite` or `invalid-suite` row needs attention from the contract author. A release under `untestable` provides no output. Any of these gaps prevents complete coverage. Review `writeActions` separately, including retry and recovery behavior. `readActions` lists just the reads named in the suite.

## Fill a template

In Studio choose **Prepare design → Review design → Behavior checks**. Expand a row to inspect the contract, instances, exports and fixture names. **Download checks template** is available when every component exposes a testable output and every output has a usable suite. You can still export a design with missing tests. Studio has no access to the recipient's proof files.

Alternatively, print the same template with the CLI. Save the output in a fresh file outside the source tree.

```sh
node bin/orgkit.js plan-checks ../receiver/tools/draft.json --policy ../receiver/tools/policy.json --releases ../receiver/tools/bindings.json --template
```

The empty fields deliberately fail [validation](../spec/install-checks.schema.json). Each entry corresponds to one report row in order. Collect reports using the [review and signing procedure](behavior.md#review-and-endorse).

1. Set `harness` to the exact test blueprint. Check its exported `port`. The suggestion uses the only matching root export, or the component port when there are zero or multiple names. A deployment with workflows needs a separate test blueprint.
2. Use `fixtures` for the exact test data file if used. If the harness needs a different provider map, add `releases`. Every provider shared with the deployment must use the same adapter release.
3. Set `evidence` and `publicKey` to local files. Obtain `reviewer` and `review` through an independent channel. The former pins the reviewer's public key. The latter pins the reviewed statement. Never adopt a publisher's trust decisions by copying a prefilled checklist.

Relative paths resolve from the checks file. Save only finished entries in `../receiver/checks.json`. With no entries, omit `--checks` altogether.

## Check progress or enforce coverage

```sh
node bin/orgkit.js plan-checks ../receiver/tools/draft.json --policy ../receiver/tools/policy.json --releases ../receiver/tools/bindings.json --checks ../receiver/checks.json --require-complete
```

| Exit | Meaning |
| --- | --- |
| 0 | Report returned. With `--require-complete`, all required outputs have valid proofs. Otherwise inspect `complete`. |
| 2 | Valid report with gaps when `--require-complete` was requested. See `outputs` and `untestable`. |
| 1 | Invalid input, a failed proof or a size limit. There is no partial success report. |

A verified row records the reviewer fingerprint and review digest. One approved test of a release cannot establish that every instance has correct credentials, configuration or data. The [installer](install-blueprint.md) verifies the files again and requests its own decision. Check [execution rights](activation.md) and actual write receipts before relying on the workflow. See [wire details and limits](spec.md#behavior-checklist).
