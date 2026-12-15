# Reuse a signed IT project

[Deutsch](START-DE.md) · [Configure](../projects/configure.html#reuse) · [Offline registry policy](sample/policy.json) · [Design decision](../../docs/decisions/0036-project-directory.md) · [Publish your layer](publish.html) · [Separate signing keys](../../docs/publisher-layers.md)

Choose a project for an existing Git checkout or Gitea repository. You can reuse the ticket and channel pair on its own, build a department from a project or bring an entire organisation into a larger design.

## Inspect before connecting anything

Use Node.js 24 from the extracted [OrgKit 1.37.0 runtime](../../START.md). The following commands need no credentials or remote services. The first finds the same Gitea, CI and Matrix design at three levels. The second runs a temporary import and checks the four resources, the required project code and both approvals.

```sh
node bin/orgkit.js search examples/project-directory/sample/indexes.json engineering-gitea-ci-matrix
node qualification/project-directory.mjs
```

To keep a draft, start with a new sibling folder. The sample policy has no providers. The design review runs no adapter.

```sh
node bin/orgkit.js starter blueprint agency/rollout ../rollout --policy examples/project-directory/sample/policy.json --from organisations/engineering-gitea-ci-matrix@1.0.0
node bin/orgkit.js design ../rollout/blueprint.json --policy examples/project-directory/sample/policy.json
node bin/orgkit.js studio ../rollout/blueprint.json --policy examples/project-directory/sample/policy.json
```

For a different combination, open **Catalog** in the [offline configurator](../projects/configure.html#reuse). The selection above the catalog determines the suggested commands. A desk needs a parent that provides `head`. Use the displayed `design --part` command for that case. No project installation is required to review the design.

| Scope | Definition and responsibility |
| --- | --- |
| Contracts and components | Four capability contracts and eight components cover revision, issue queue, channel and optional commit status. |
| Adapter releases | The shared Node.js provider and the ordered Git reader are separately signed. Selecting a blueprint grants no code execution. The CI monitor and issue writer still require private rules assembled by the operator. |
| Team | Four desks pair local SQLite tickets or Gitea Issues with a team log or Matrix. |
| Project | 16 projects combine a flat or nested structure, four revision and CI choices, and two team channels. The receiving parent supplies `project`. |
| Department | Each `departments/…@1.0.0` wraps one project at `1.1.0` and pins the releases it needs. |
| Organisation | Each `organisations/…@1.0.0` imports a department and forwards the code and exported interfaces. |

## Send one team without the surrounding project

Open **Catalog** and choose **Team**. Use the export preview shown there. The four team templates need `--part` on both ends. The other 48 designs use the complete transfer. Follow [the team handoff](../../docs/part-transfer.md) to review the input contract and add your own Git reader. The original signed example catalogs remain pinned to their 1.31.0 addresses.

## Collect a design from public registries

Use the [online indexes](sample/online-indexes.json) to find candidates and the [reviewed source addresses and fingerprints](sample/online.json) to choose which publishers to trust. For this demonstration, obtain those files through the verified release. For independent sources confirm the keys and registry addresses through another authenticated channel.

```sh
node bin/orgkit.js intake organisations/engineering-gitea-ci-matrix@1.0.0 ../received --catalog-only --indexes examples/project-directory/sample/online-indexes.json --anchors examples/project-directory/sample/online.json
```

Inspect `ready`, `issues`, `indexErrors`, the 12 releases, their signing keys and the destination. If you accept the preview, repeat the same command with `--review REVIEW_SHA256` using the printed digest. Use a new destination. For a disconnected exercise substitute `indexes.json` and `sources.json` respectively. To select a single component or desk, use its exact reference as the first argument after `intake`. See [authoring](../../docs/authoring.md) for parent bindings.

The imported catalog can also supply a [portable transfer](../../docs/transfer.md). Inspect the preview and repeat with its own `--review` value. Share the resulting archive only after review. Keep deployment folders private.

```sh
node bin/orgkit.js pack-blueprint organisations/engineering-gitea-ci-matrix@1.0.0 ../it.orgkit.json --policy ../received/policy.json
```

For an automated comparison run `node qualification/project-directory.mjs --online`. It reads the public HTTPS listings and selected releases. Add `--python` with the [Python reader dependencies](../interop/README.md) to check the archive in a second implementation. The bundled public listings expire on 1 January 2030 UTC. A local policy snapshot has its own lifecycle.

## Connect one to twelve projects

This deployment profile accepts **only** the reviewed engineering organisation with Gitea, CI and Matrix. The other combinations are available for design and export. The [single-project installer](../../docs/projects.md) remains available for individual connections. It uses its own 1.0.0 definitions.

Use the [offline organisation form](configure.html) for a direct installation. Enter each team ID, project code, Gitea and Matrix endpoints and CI context and creator. Review the preview and save `../private/teams.json`. Prepare the three separate credential files shown per team.

1. Alternatively, prepare the [private team configuration](../../docs/project-destinations.md#prepare-the-operator-files) in `../private/teams.json`. Use separate credentials per role, distinct repositories and rooms, and a private folder outside source control and sync. The single-project file has a different shape. The team ID identifies a position in the installation. The local project code must start with an ASCII letter or digit and use at most 48 ASCII letters, digits, periods, underscores or hyphens.
2. Run **one** of the commands below. The first uses the approved sample in your runtime. For the second, inspect your local, read-only import policy, obtain its approved SHA-256 separately and replace `APPROVED_SHA256`. A file hash alone does not establish trust.
3. Review `company.json`, `policy.json`, `worker/policy.json`, `worker/check/rule.json` and `worker/issues/rule.json`. Match each full path and credential assignment to your intended project. Setup starts no services.

```sh
node examples/project-directory/activate.mjs ../private/stack ../private/teams.json --port 4360
node examples/project-directory/activate.mjs ../private/stack ../private/teams.json --policy ../received/policy.json --sha256 APPROVED_SHA256 --port 4360
```

After review, use `node bin/orgkit.js team ../private/stack` and open **portfolio**. The planner requests a deployment and the operator reviews the resources and destinations. For team `web`, the tracker is `projects/web/imported/imported/desk/tracker`. A check regression after approval stops the first write. Recovery retries the same delivery. Sending the message needs a separate decision. Read [the dispatch limits](../../docs/commit-status.md#before-the-first-issue-write). Use disposable destinations first. Native code runs with your OS permissions and approved writes can be visible to others.

This is a fresh installation. The local selection records team IDs. Project codes stay in the private company root and the worker's local rules. The setup does not migrate state, support staged expansion or use the standalone Portfolio Audit 1.2 path format. An import or later change to an upstream policy does not update an existing worker automatically.

## Prepare updates before you install

Follow the [three-edition guide](../../docs/organisation-updates.md) to expose ticket and message counts in stages. [Use later releases](../../docs/late-updates.md) to start with just the first edition and keep the recipient signing key outside the stack. The `--updates` option requires a separately approved catalog that already contains all three editions. The original signed example supports the initial edition only. If an update fails, [review the interrupted deployment and the last committed version](../../docs/organisation-recovery.md).

## Host a separate example

```sh
node examples/project-directory/build.mjs ../directory https://registry.example.org/orgkit 2030-01-01
```

Supply a new directory, your public HTTPS base URL and a future UTC date. The [generator](build.mjs) creates fresh demonstration keys, checks the signed catalogs at each level, publishes into local folders and discards private keys. It neither uploads files nor contacts your server. To reproduce the exercise, serve only the generated public directory at that base and verify your fingerprints separately.

To maintain releases with your own long-lived signing infrastructure, follow [the publisher guide](../../CONTRIBUTING.md) and [sharing guide](../../docs/sharing.md). Project and desk 1.1.0 require separate migration review from 1.0.0. The sample signers are controlled by one project. They demonstrate the protocol under common administration. Evidence from independent authors and operators is still needed.
