# Review the permissions of an installed blueprint

[Deutsch](aktivierung.md) · [Plan checks](plan-checks.md) · [Install adapters](install-blueprint.md) · [Hub configuration](hub.md) · [Specification](spec.md#activation-review)

The blueprint describes a workflow. The recipient chooses the code, credentials, destinations and actions that may implement it. Use `review-activation` to compare those choices with an approved installation before giving a Hub project access.

## Try it in Studio

Use [the extracted runtime](../START.md) with Node.js 24 and Git. From a source checkout run `npm ci` and `npm run build` first. Use a private, disposable environment. The exercise runs the bundled native adapters as your account, uses local Git and SQLite, and creates temporary identities and records. No accounts on external services are needed.

```sh
node qualification/install-blueprint.mjs --studio
```

Allow a few minutes for signing and testing. The launcher checks and confirms the expected local policy, starts a loopback Hub and submits a proposal as **Planner**. The project still needs deployment approval. The proposal expires after five minutes. Restart the exercise for a fresh one.

1. Open the printed address. Find the **Operator** token in the private file named by the terminal. Use it to sign in and open **desk → Workspace operations → Proposals → planner · 3 resources**.
2. Check **Activation at planning**. You can read the queue and channel. Opening a ticket and posting a message both show **No direct write permission**. This role can approve the two specific workflow deliveries. Scroll through the plan. Choose **Approve deployment** to apply it or **Reject proposal** to stop here.
3. In **Deliveries** open the pending **review** entry. Compare the project and commit with the demo file. Choose **Approve**, then **Refresh activity → Process due deliveries**. Check for `done`.
4. Choose **Revisions → Reconcile now**. Under **Deliveries** inspect **notify · waiting**. Verify ticket 1 and the commit. To post to the local log, repeat **Approve → Refresh activity → Process due deliveries**. You may instead reject the message and keep the ticket.
5. Under **Actions** choose **imported · queue.recent → Invoke action**. Use **Back to actions** to repeat with **imported · channel.recent**. For two approvals expect one ticket and one message identifying the same commit.

Press Enter in the terminal to stop and discard the project, including its access file. Keep the file private and close the browser tab. To automate a separate run with a restart and an intentional permission change, use `--operate` instead of `--studio`. Omit both flags to check installation without executing the adapters at the recipient. Each mode still runs tests on a controlled test host.

## Use your own installation

Follow [blueprint installation](install-blueprint.md) using local registry directories from the start. Keep its reviewed draft, staged files, grant-free policy, provider mapping, original installed policy and evidence in place. For HTTP registries, [make a local mirror](mirrors.md) and review a new installation from that copy. Use trusted local storage. The command rejects registry URLs but cannot tell whether a filesystem is remote.

Make a new file beside the installed policy by copying its JSON. Give this candidate only the required additional permissions. Keep the provider names, adapter inventory, source and release restrictions and input flows unchanged. For example, the [local trial](../qualification/installation-hub.mjs) adds these fields to the shared `forge/work` grant.

```json
{
  "actions": ["forge/queue#recent", "forge/channel#recent", "forge/queue#open", "forge/channel#post"],
  "readOnly": ["forge/queue#recent", "forge/channel#recent"],
  "durableApply": ["forge/channel-log", "forge/tickets"]
}
```

Use the following command from the runtime directory with the [installation example](install-blueprint.md). Replace `INSTALLATION_SHA256` with the approved installation's `review`. Use the same evidence choice as before. An installation created with `--without-evidence` requires that explicit flag in place of `--checks ../workspace/checks.json`.

```sh
node bin/orgkit.js review-activation ../workspace/draft.json ../workspace/staged ../workspace/active.json --policy ../workspace/policy.json --releases ../workspace/bindings.json --checks ../workspace/checks.json --review INSTALLATION_SHA256
```

### Read the private report

| Check | What to decide |
| --- | --- |
| `installation`, `blueprint`, `withoutEvidence` | Is this the intended installation and evidence mode? Did you verify write behavior separately? |
| `providers[].resources` | Check each component instance. Shared credentials repeat on each affected resource. Check the original references and the full destination path privately. The report shows only aliases, source kinds, destination origins and digests. |
| `enabled` | Check every concrete action, contract, effect, workflow and exported alias. Remove unnecessary writes even if the contract permits them. An allowed action with no workflow may still be called directly by an authorized user. |
| `missing`, `unusedActions`, `ineffectiveReadOnly` | Resolve missing workflow actions, unmatched grants and ineffective read rules. A declared write always remains a write. |
| `durableApply`, `retainOnPrune`, `migrationContracts`, `container` | Confirm the implementation can honor each lifecycle promise. Check available isolation and the image independently. |
| `migrationRoutes`, `unusedMigrationRoutes` | Verify the [direction and all three pins](migration-routes.md). Only matching installed endpoints appear. Unmatched entries are counted and block approval. The review does not grant peer consent or authorize a change to the pinned blueprint. |

A report with `ready: true` can still point to the wrong service or allow unnecessary access. The command checks neither credential availability nor service identity. It makes no requests to proposed endpoints, runs no adapters and writes no policy. Compare the report and private candidate with your own requirements.

After review, repeat exactly the same command with `--approve ACTIVATION_SHA256`, replacing that placeholder with the new report's `review`. Keep `--review INSTALLATION_SHA256`. A changed or inconsistent proposal cannot return the confirmation object.

## Configure the Hub

In your private [Hub project](hub.md), set `root` to the reviewed draft and `policy` to the candidate file. Copy the complete returned `activation` object into that same project entry. Paths in the Hub configuration are relative to its directory. Keep the four digests together. Set roles, route decisions, input values, execution mode and delivery protection separately. The [example project](../qualification/installation-hub.mjs) uses trusted local execution exclusively for reviewed demo code.

Start the Hub with that configuration. Check your deployment plan and input values, then submit and approve the revision under normal project rules. Studio shows the actions visible to the current reader at planning time. The Hub checks the policy again on apply. Direct writes still require permission and confirmation. A user with delivery approval can have no direct write access.

Before enabling or changing the binding on an existing project, finish any interrupted operation and review outstanding deliveries using the original configuration. Retain the old files for rollback. Restart the Hub with the newly confirmed binding and apply a freshly reviewed revision. An older revision cannot start using the new rights just because the Hub restarted. If the policy changes unexpectedly, restore the verified files or review the change before trying again. Never remove the binding to bypass an error.

### Trust limits

Protect the Hub configuration, ledger, local directories, runtime account and credential sources. A reference can stay the same while its contents change. Activation records a local operator decision. Anyone who controls the Hub configuration can replace or disable it. Standalone CLI deployments and projects without this optional setting keep their existing behavior. Native code can use the rights of its account. [Review execution boundaries](../SECURITY.md) before choosing an environment.
