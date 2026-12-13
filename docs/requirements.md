# Design a blueprint from requirements

Start `npm run market` after installing dependencies. Open the project menu in Studio. Choose **Design from requirements**, select **Message drafts** and **Tabular export** and set **Preferred package** to `north/outreach`. Compare the options. Check each expanded resource, binding and execution mode before choosing **Use blueprint**. Save your existing draft first. The new draft goes through the usual plan and approval process. No service is provisioned during search.

![Studio showing the selected packages, execution classes and data flows of a suggested solution](suggestions.png)

A recommendation is a new graph. Its node names can differ from an existing deployment. Use a fresh project for a first deployment. For an existing installation, reconcile node identifiers and data ownership, review any removal or transfer and preserve a rollback checkpoint.

## Reproduce the decision

Run from the checkout. Use a clean workspace for the example. For other installations specify the same `--policy` on every command.

```sh
node bin/orgkit.js demo
node bin/orgkit.js recommend examples/requirements.json --save comparison
node bin/orgkit.js plan comparison/blueprint.json --locked comparison/selection.lock.json
```

The new directory contains the original requirements, a comparison of up to five ranked solutions, the first blueprint and its lock. Preserve the verified registries and approved adapter files. When ready, use the same lock with `apply` or submit the blueprint in Hub. To populate an offline cache use the normal `lock` workflow and compare the resulting lock with the saved choice. Offline manifests alone cannot restore the operator's dependencies or application state.

[The example request](../examples/requirements.json) asks for message drafts and a tabular export. The first choice uses a SQLite directory and a nested outreach kit. The kit expands to two more adapters. The generated plan reuses a single contacts port to serve both. A different preference can select the in-memory contact list.

## Requirements profile

The [JSON schema](../spec/requirements.schema.json) identifies the optional `orgkit/requirements-v1` format. The same request works through the CLI, standalone `POST /api/recommend`, Hub `POST /v1/projects/{project}/recommend` and the `orgkit_recommend` MCP tool. The MCP argument is `{"requirements": …}`. Both catalog and planning permission are required for Hub. Recommendations are audited and never contain an approval ticket.

| Field | Interpretation |
| --- | --- |
| `title`, `needs` | A human title and one to ten named outputs. Each output specifies an exact, caret or tilde capability version request. |
| `outputSources` | Optional per-output package and port requirements, available on the development branch after 1.2.0. |
| `allowedPublishers` | Restrict namespaces of selected components, nested blueprints, contracts and recorded adapter origins. The execution policy remains authoritative for local grants. |
| `allowedExecution` | Any subset of `native`, `container`, `wasm`, `remote`. A remote worker can execute native code. Review that worker separately. |
| `exclude`, `prefer` | Exclusions are hard constraints across all selected dependencies. Preferences are optional package names. Unfulfilled preferences are reported per option. |
| `maxResources` | Upper bound on expanded components, with a default of 32. |
| `requiredTraits` | All leaf implementations must have all the specified operator-reviewed labels. Missing evidence disqualifies the option. |
| `inputs` | Package names mapped to explicit configuration objects for nodes the planner adds. A nested graph controls its internal settings. Keep secrets in provider policy. |
| `allowWorkflows` | Defaults to false. Hub still enforces the project's route grants. Standalone Studio excludes workflows. The CLI may generate workflow graphs for later Hub review. |

To require self-hosted, open-source software, obtain the release and execution pin from a candidate, verify source, license and actual operating model, then add a top-level `traits` entry to your operator policy. Replace the placeholders with 64-character hexadecimal digests.

```json
{
  "traits": {
    "COMPONENT_RELEASE_SHA256": {
      "pin": "PROVIDER_EXECUTION_PIN",
      "labels": ["self-hosted", "open-source"]
    }
  }
}
```

Repeat for every approved implementation. Set `requiredTraits` to `["self-hosted","open-source"]` in the request. Publisher metadata cannot supply these assertions. A changed release or execution pin requires a fresh review. Labels are manual selection criteria and are not runtime authorization. Reevaluate the labels whenever operational facts change, including dependencies, secret bindings and infrastructure outside the pin.

## Choose output sources

Two applications can implement one contract and still hold different data. Without explicit sources the planner may reuse one compatible port. For example, choose **Contact directory** under **Design from requirements**. Open **Choose output sources**, press the plus button and assign `atlas/contact-list#contacts` to the first directory and `atlas/sqlite-crm#contacts` to the second. **Compare options** shows the node used by each output. The downloaded requirements express this constraint directly.

```json
{
  "apiVersion": "orgkit/requirements-v1",
  "title": "Two contact directories",
  "needs": { "archive": "atlas/contacts@^1.0.0", "directory": "atlas/contacts@^1.0.0" },
  "outputSources": {
    "archive": { "package": "atlas/contact-list", "port": "contacts" },
    "directory": { "package": "atlas/sqlite-crm", "port": "contacts" }
  }
}
```

Each key must refer to an output in `needs`. A package and port constrain the immediate node exporting that output. The planner still checks capability versions, policy, workflow permissions and transitive dependencies. No eligible source means no matching solution. The selection lock records exact releases. An older planner rejects `outputSources`. Keep the explicit blueprint and lock for older deployments.

The [IT example](../examples/it-kit/requirements.json) selects two ports on a single nested blueprint. Ports can still share internal systems. Check the expanded graph and operator bindings when you need independent data stores or organizational boundaries.

## Search and limits

The planner searches the verified catalog. It considers complete blueprints and single components, follows dependencies, reuses an existing compatible output and tries other implementations when validation fails. It builds ordinary v1 blueprints and subjects every candidate to the normal composition engine. That checks nested bindings, policy, authorized code and the dependency lock. Hub also checks project routes. A plan still needs a current deployment review.

Options are ranked by the number of preferred packages present, then fewer expanded resources, then fewer top-level nodes. Ties follow deterministic candidate order. Constraints that eliminate options appear in `diagnostics`. An empty result exits the CLI with status 2. Invalid requests exit with status 1.

The search considers one configuration per selected package, reuses the first compatible completed binding and uses the regular resolver inside published blueprints. It explores up to 2,500 choices, 64 candidate graphs and 20 levels of new dependencies, with at most 32 newly selected top-level nodes. It does not enumerate every version inside nested packages. Search limits or missing local trust can leave valid external alternatives undiscovered. Review `truncated`, diagnostics and the actual lock before drawing conclusions. A successful recommendation does not establish operational health.

See [decision 0002](decisions/0002-recommendations.md), [planner tests](../tests/recommend.test.js) and [agent tests](../tests/mcp.test.js).
