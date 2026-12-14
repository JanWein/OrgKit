# Design a reusable blueprint before installing adapters

Use `design` to check a draft against a trusted catalog and prepare a release for signing. You can do this with an empty `providers` policy. A project team can review the Git, ticket and notification contracts while the operator still decides which implementations to install.

To compare two ready-made designs in Studio or test a separate deployment, [try the local portfolio](#try-a-second-recipient).

| What you want to check                                                                        | Command                                   |
| --------------------------------------------------------------------------------------------- | ----------------------------------------- |
| The shape of one manifest                                                                     | `check`                                   |
| Nested packages, ports and workflows, with release pins for sharing                           | `design`                                  |
| Changes to an existing draft when consuming new component or blueprint versions | [`review-update`](updates.md) |
| A release based on a configured installation, with actual inputs and optional deployment lock | [`prepare`](sharing.md)                   |
| The changes a deployment would make under operator policy                                     | [`plan`](operations.md#review-and-deploy) |

## Start with the signed offline project

Use Node.js 24 and a trusted [portable runtime](../START.md) or a prepared checkout. Run these commands from its root in a disposable, private copy. Use fresh paths for `in`, `project` and `fresh.json`. The [sample trust policy](../examples/project-transfer/sample/trust.json) and [checksum](../examples/project-transfer/sample/SHA256.txt) are for this exercise. For a real import verify the expected publishers and digest independently.

First preview the [offline transfer](transfer.md).

```sh
node bin/orgkit.js unpack-blueprint examples/project-transfer/sample/review.json in --policy examples/project-transfer/sample/trust.json --sha256 7debd806800add892022dc41111b37590f4b138be61c4e8219c7d02cb0314ad8
```

Check the destination, `lab/review@1.0.0`, the signers and all 12 releases. The two adapter candidates are `forge/project-adapter@1.0.0` and `lab/check-adapter@1.0.0`. Replace `IMPORT_REVIEW` with the preview's `review`. The resulting `in/policy.json` trusts the imported catalog and grants no provider access.

```sh
node bin/orgkit.js unpack-blueprint examples/project-transfer/sample/review.json in --policy examples/project-transfer/sample/trust.json --sha256 7debd806800add892022dc41111b37590f4b138be61c4e8219c7d02cb0314ad8 --review IMPORT_REVIEW
node bin/orgkit.js starter blueprint partner/engineering project --policy in/policy.json --from lab/review@1.0.0
node bin/orgkit.js design project/blueprint.json --policy in/policy.json --save fresh.json
```

The [starter](starter.md) puts `lab/review@1.0.0` under a node called `source`. Keep editing `project/blueprint.json`. The command prints a review and writes only the prepared manifest to `fresh.json`. Omit `--save` to inspect the result without creating a file. An existing output file is never overwritten.

## Read the design review

Expect `scope: "design"` and `published: false`. In this example, check the following results.

| Field                           | What to verify                                                                                                                                                                                                                                                             |
| ------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `dependencies`                  | Ten requests are pinned in `manifest.metadata["orgkit.dependencies"].selections`. The two adapter candidates remain outside those selections.                                                                                                                              |
| `resources`                     | Four components cover the Git reader, commit check, ticket queue and team log. Each entry gives the expanded `id`, `package`, `version`, symbolic `provider`, input `bindings` and output `provides`. Follow each binding to its source `id`, `port` and exact `contract`. |
| `workflows`                     | Two rules require approval. Inspect each `name`, source event `on`, target action `invoke` and `approval`. Passing the check requests a ticket. Creating the ticket requests a team notice.                                                                                |
| `parameters`                    | Empty here. In other drafts this lists required or forwarded root inputs without defaults, once each in sorted order.                                                                                                                                                      |
| `manifest`, `inspect`, `review` | Review the entire proposed release and its selected dependencies. `inspect` highlights fields to check for confidential data. `review` is the SHA-256 digest used when signing the prepared manifest.                                                                      |

For example, find `source/desk/tracker`. Its `head` binding should point to `source/repo`, port `head`, with contract `forge/revision@1.0.0`. The project name `werkstatt` is a literal inside the nested `lab/review` release. The wrapper's `inspect` list is empty, so review the nested manifests too.

The check follows [nested dependencies](sharing.md#dependency-resolution) through the approved catalog. Opening the catalog can contact configured registries. The imported sample uses local copies. Where no pin applies, a range selects the highest compatible visible release. Each applicable blueprint pin must match the request, exact version, digest and signer. Conflicting, missing or unused pins fail review. A deployment's earlier selections do not influence this resolution.

Use an unpublished name and version and export at least one capability. Resolve cycles, invalid workflow links and incompatible exports. Remove one-time moves and transfers from the reusable draft.

For a complete root, bind all required ports. When the enclosing project will supply a capability, [review a part](authoring.md) with `node bin/orgkit.js design desk.json --part --policy catalog/policy.json --save pinned.json`. The part must declare at least one `requires` port. Compare `parentPorts` to the intended interface. For instance, `$parent.head` stands for the Git revision the project must supply. The preview identifies a signed contract for that input. Its version can differ from a compatible contract provided by the project. Only a complete parent can proceed to the behavior checklist, deployment plan and actual execution.

The [design check](spec.md#catalog-only-design) follows literals and nested defaults through `$input` references. Declare each required or forwarded root input under `inputs.properties`. When several branches use the same input, their declared types, ranges and allowed values must be compatible. For example, an integer accepted from 1 to 5 in one branch and 4 to 10 in another leaves 4 and 5 as choices. A forwarded default of 3 fails review. The check allows connections between `number` and `integer`. Validate actual values against every receiving schema at deployment.

Design needs no installed provider files, deployment state, runtime inputs or lock. A provider name grants no right to execute code, route events or call actions. The recipient must still review the installed adapters and run a deployment plan under its own policy.

## Use Studio or an API

To open the same draft locally with a built Studio, run the following command and open the printed loopback address.

```sh
node bin/orgkit.js studio project/blueprint.json --policy in/policy.json
```

1. In this fresh workspace, Studio shows **Design only** and **No execution providers configured.** It skips automatic deployment planning. Choose **Prepare design**, or open **Design only** from the status bar on a small screen.
2. Verify **Publisher and name** and **Release version**, then choose **Review design**. Check **Required inputs**, expand **Ports and bindings** under each resource, review **Workflows** and open **Inspect complete release JSON**.
3. After checking the contents, select **I checked the release for confidential data.** and choose **Download release**. Sign the reviewed file separately.

From 1.22, **Find test blueprints** searches the approved catalog for [matching exports](harnesses.md). For HTTP or `orgkit_design` use `includeChecks: true` and `harnessOffset: 0` if discovery is available. Follow `nextOffset` to the end. Use the CLI to approve and save a test blueprint.

In Studio 1.23, choose **Add** for up to 16 search results, including results on different pages. **View coverage** shows which selection covers each output. The first matching choice wins. **Remove** and add a choice again to send it to the end. [Prepare and verify the selection locally](combine-checks.md). The preview grants no permissions.

From 1.21, **Behavior checks** lists the tests each output requires. A missing suite disables **Download checks template**. You can still download the reviewed release. Complete the [template](plan-checks.md) locally with operator-approved files and reviewer pins.

The project menu's **Prepare release** always starts with **Deployment plan**. Choose **Design only** explicitly for a catalog review. In a configured workspace, **Review issue → Prepare design only** is also available when a deployment plan fails. A failed deployment check still requires attention before execution.

On the [Hub](hub.md#http-and-cli), use `POST /v1/projects/{project}/design` with both `catalog` and `plan`. Local Studio accepts same-origin JSON at `POST /api/design`. Both require `root` containing the blueprint object. On a server advertising `canPlanChecks: true`, add `includeChecks: true` to receive the optional [checklist](spec.md#behavior-checklist). Extra fields such as `inputs`, `lock`, `upgrade` and `propose` are rejected.

The following commands assume a separate Hub project named `engineering` with the same dependencies in its approved catalog. Use a fresh request file and supply the project's bearer token through `ORGKIT_TOKEN`.

```sh
node -e "require('node:fs').writeFileSync('request.json', JSON.stringify({root:require('./project/blueprint.json')}), {flag:'wx'})"
node bin/orgkit.js api design request.json --url http://127.0.0.1:4320 --project engineering
```

The Hub audits the request digest and outcome. The response creates no proposal. Its digest cannot authorize `apply`. An [MCP client](hub.md#agent-access) can call `orgkit_design` with the same argument on a supporting Hub. The tool returns the scope, publication flag, dependency count, parameter names, resources and workflows. Use Studio, the CLI or the HTTP API for the complete manifest and signing digest.

## Sign the reviewed release

Check for literal inputs, defaults, metadata, workflow predicates and confidential descriptions, including in dependencies. Keep keys outside the project. For a disposable local trial, replace `DESIGN_REVIEW` with the digest from the `design` result for `fresh.json`. The earlier import review covers a different operation.

```sh
node bin/orgkit.js keygen ../partner-trial
node bin/orgkit.js publish fresh.json ../partner-registry --key ../partner-trial.key --review DESIGN_REVIEW
```

For real distribution, use a protected signing environment. [Share the signed release](sharing.md#reuse-in-another-deployment) with the original dependencies or [pack it for offline use](transfer.md#pack-a-publication). The recipient independently approves each publisher, required provider and workflow route.

## Try a second recipient

The [portfolio exercise](../qualification/portable/design.mjs) uses temporary local directories for both author and recipient. Run one command from the trusted runtime directory with Node.js 24.

| Command                                              | What it exercises                                                                                                                                                                          |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `node qualification/portable/design.mjs .`           | Publish, transfer and adopt two versions locally with zero provider grants. No adapter runs.                                                                                               |
| `node qualification/portable/design.mjs . --studio`  | Open both drafts for inspection in a temporary Hub. Requires a built Studio and local loopback access. No adapter runs.                                                                    |
| `node qualification/portable/design.mjs . --operate` | After the design checks, explicitly install and run the sample adapters under a separate recipient policy. Requires Git and local loopback access. Native code runs under your OS account. |

All three runs start with `studio/portfolio@1.0.0` for Web and Mobile. Version `1.1.0` adds Support. After the author directories are removed, the recipient rejects an unknown publisher and a mismatched archive digest, then deliberately upgrades `team/company` while keeping its original exports. Expect `resources: [8, 12]`, `approvalRules: 6` and `providers: 0` for the design phase. The six rules describe approval requirements.

**In Studio**, use the private login file to sign in as **Designer**. Open **comparison** and [review the update](updates.md) to compare eight and twelve resources in one view. The separate **initial** and **update** projects still open their individual catalogs. In **update**, choose **Prepare design → Review design** and expand **Ports and bindings** on `source/support/check` to trace its `head` to `source/support/repo`. The account has only `catalog` and `plan`. Press Ctrl+C in the terminal to stop the Hub and discard the temporary projects.

**In the [operating exercise](../qualification/portable/operate.mjs)**, the recipient checks two adapters against the trusted runtime and creates four provider grants. The local Hub deploys eight resources, restarts on the same storage and adds four for Support. The script simulates separate planner and operator identities. Mobile's rejected request, Web's ticket and its waiting team notice survive the update. The operator then approves the original Web notice and a ticket and notice for Support. Check `deployment` for four delivery approvals, one rejection, two tickets and two notices.

All three Git readers use **one shared checkout, one tested commit and one local check report**. Removing the shared connection file temporarily makes exactly those three readers unhealthy. Restoring it and reconciling brings all twelve resources back to health before teardown. The exercise uses local ticket stores and message logs. Separate repositories, external chat delivery and independent operators remain untested here.
