# Review signed component and blueprint updates

[Deutsch](aktualisierungen.md) · [Installation](../START.md) · [Design review](design.md)

Your team uses a portfolio published by another organization. A new release adds Support alongside Web and Mobile. Before adopting it, check where a Git revision will go, which tickets and messages need approval, and who signed each dependency.

## Try it in Studio

From the extracted runtime with Node.js 24, start a temporary Hub. The exercise creates two signed releases and imports them into a recipient with no execution grants.

```sh
node qualification/portable/design.mjs . --studio
```

1. Open the printed local address. Use the **Designer** token from the private file and choose **comparison**. The other projects each have just one catalog snapshot.
2. Open **company → Review updates**. Under **Update source**, choose **Use 1.1.0** and **Preview changes**.
3. Expect 8 → 12 resources and 4 → 6 workflows. Check the Git reader, revision check, ticket queue and team log under `source/support/`. Both new workflows require approval. The existing exports stay the same. In **Signed releases**, check both package hashes and signer fingerprints against the expected releases. A retained entry still contributes to the review.
4. Choose **Cancel** to discard the preview. Or choose **Stage updates**. Studio requests a fresh review and stops if it differs. Inspect `nodes.source.use` in **Code**. Only this selector should change. Use **Undo** to revert the whole selection, or **company → Download blueprint** to keep your draft.

The workspace holds your edit in the browser. Download before leaving. The demo removes its temporary files on Ctrl+C. A separate [operating exercise](connections.md) uses new fixtures, Git and local native adapters.

## Compare different catalog snapshots

Keep the demo running. In another terminal in the runtime directory, replace `DEMO` with the full directory path containing `demo-access.txt`. The original draft on disk remains available. The file `updates.json` contains the following selection.

```json
{ "source": "studio/portfolio@1.1.0" }
```

```sh
node bin/orgkit.js review-update "DEMO/team/blueprint.json" "DEMO/updates.json" --before-policy "DEMO/initial/policy.json" --policy "DEMO/update/policy.json"
```

Use the original, still trusted policy for `--before-policy` and the new approved catalog for `--policy`. For a single catalog with both versions, omit `--before-policy` and use `--policy "DEMO/comparison.json"`. If a release has been revoked, resolve that trust decision separately. Keep revocation controls in force.

Inspect the result, then replace `DIGEST` with the returned `review`. The CLI repeats verification and creates a new file exclusively. A different review or existing output file stops the operation.

```sh
node bin/orgkit.js review-update "DEMO/team/blueprint.json" "DEMO/updates.json" --before-policy "DEMO/initial/policy.json" --policy "DEMO/update/policy.json" --save "DEMO/candidate.json" --review DIGEST
```

Try the same command with `edited.json` in place of `team/blueprint.json` and a fresh output name. Changing even the enclosing version invalidates the old review. For a release, assign your own new version and [prepare a pinned design](design.md) separately. Deployment requires an operator's plan under that installation's inputs, grants, routes and lock.

## Client contract

Introduced in runtime 1.14.0. Use the project flag `canReviewUpdate` in `workspace` or `GET /v1/projects`. A missing flag means unsupported. Send a same-origin JSON POST to `/api/reviewupdate` in local Studio or an authenticated POST to `/v1/projects/{id}/reviewupdate` on the [Hub](hub.md#http-and-cli). The Hub requires both `catalog` and `plan` and audits the request digest and outcome. Both routes use one currently verified project catalog. Only the CLI accepts policy paths.

Supply exactly two JSON properties, `root` and `updates`. Keep the request within 1 MiB and use unique object keys.

- `root` is an unpublished local v1 Blueprint object with no `orgkit.dependencies` pins, moves or transfers. Exports are optional. Signed children retain their dependency pins.
- `updates` maps 1–100 distinct top-level node names to exact, newer `publisher/package@x.y.z` references. Each selected node already uses an exact version of the same Component or Blueprint. An upgrade across major versions is allowed if both graphs pass the checks. Compatibility with a particular running installation requires further review.
- Both graphs must resolve, including bindings, workflows and forwarded inputs. Every release used in both graphs must retain its kind, signer and digest. Unselected ranges can resolve differently between policies. Upgrading a nested dependency requires a new release of its owner.

The response contains `scope: "update"`, `published: false`, `executed: false` and the fields below. The CLI also returns `output` after a successful save.

| Field | Meaning |
| --- | --- |
| `changes` | Selected `node`, `from`, `to` and `kind` in node order. |
| `before` and `after` | Counts of expanded `resources` and `workflows`. |
| `releases` and `retained` | Each signed dependency's exact `ref`, `kind`, `signer` and `sha256`. Changes include `operation` of `add` or `remove`. Retained entries occur on both sides. |
| `resources` | Per `id`, the old and new `ref` and `provider`. Changed fields can include `release`, `provider`, `bindings`, `inputs` and `ports`. |
| `bindings` and `exports` | Changed resource `id` and `slot` or root `port`, with resolved endpoints in `before` and `after` where present. Bindings compare resources present on both sides. |
| `workflows` | Per `name`, logical `on` and `invoke` routes, resolved `source` and `target`, `approval`, `attempts` and action `effect`. Changes to filters or mappings appear as `mapping` in `fields`. |
| `warnings` | Sorted distinct codes described below. An empty list gives no assurance of behavioral equivalence. |
| `review` | Lowercase SHA-256 of UTF-8 `JSON.stringify([root, candidate, report])`. The candidate substitutes only the selected `use` values. The report excludes `review` and `output`. Preserve the returned value and request ordering for rechecking. |

Resource and workflow entries have `operation` of `add`, `remove` or `change`, the applicable `before` and `after` objects and an array of changed `fields` (empty for additions and removals). See [reference comparisons](../tests/update.test.js) for alias resolution and forwarded values.

- Check `approval-removed` even when the previous rule disappeared. `automatic-action` covers an added or changed automatic rule or a change to a resource at either endpoint of such a rule.
- Trace `route-changed` and `export-changed` to the resolved resources. Review `indirect-change` for effects outside the selected branches.
- Investigate `resource-removed`, `provider-changed`, `contract-changed` and `signer-changed` against the actual data owner, implementation, contracts and publisher. Compare every release identity before trusting an update.

The read-only MCP tool `orgkit_review_update` accepts the same payload. It exposes structural fields only and omits `review`, `signer` and `sha256`. Review provenance with a full client. The service receives the entire draft. Reports omit literal inputs, filter values and mapping bodies but expose identifiers, topology and changes. Treat the draft and digest as sensitive. A client cannot use this result to grant execution, publish, approve a delivery or apply a deployment.

## Scope of the comparison

The service compares static declarations. It cannot verify the behavior of new code, infer a data migration, identify a live account behind a connection or reconstruct an operator's deployed versions. Check [adapter behavior](adapter-starter.md), storage and recovery procedures before deployment. See [the decision record](decisions/0015-update-review.md) for alternatives.
