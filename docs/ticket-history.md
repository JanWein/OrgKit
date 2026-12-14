# Replace a ticket tracker while a team notice is outstanding

A review can be approved and stored in SQLite before the tracker reports its `created` event. The Git repository and message log have no record of that gap. This exercise replaces the tracker at that point. Ticket numbers, approved delivery IDs and the outstanding event move together. An event that has already reached the Hub stays under the Hub's delivery rules.

Use the [portable runtime](../START.md) or a checkout with a built Studio, Node.js 24, Git and Python 3.12 available as `python`. On a trusted single-user machine run either command from the runtime directory.

| Command | Result |
| --- | --- |
| `node qualification/portable/history.mjs . --studio` | A temporary Studio with two tickets and one message. You take over before the first transfer. [German walkthrough](../examples/ticket-history/README.md) |
| `node qualification/portable/history.mjs .` | An automated round trip with four commits, four tickets, four notices, eight delivery approvals and two retained source databases. The exercise checks each result and removes its temporary project. |
| `node qualification/portable/history.mjs . --teams` | [Two teams](migration-routes.md) use the [same blueprint](../examples/ticket-history/teams.json). Only Billing moves. Stock keeps its waiting notice. Append `--studio` to take over before the change. |

The [exercise](../qualification/portable/history.mjs) creates local Git repositories, keys and registries for four publishers. It checks generated SDK files against the committed trees, freezes public copies, removes the author directories, then stages and installs the reviewed bundles with the public CLI. One process controls all roles. The messages stay in a local team log. No external accounts, real customer records or public pushes are involved. Native code runs with the local account's rights. Use only a trusted runtime.

## Pieces you can reuse

| Owner | Published contribution | Responsibility |
| --- | --- | --- |
| `records` | [Ticket history](../examples/ticket-history/history.json) and [interface](../examples/ticket-history/reference.json) | Defines the transfer data. `records/reference` is for scaffolding and has no execution grant. |
| `forge` | [Queue contract](../examples/projects/catalog/queue.json), [project tools](../examples/projects/provider.mjs) and [Node tracker](../examples/ticket-history/handlers.mjs) | Watches a Git checkout, stores review tickets and records approved messages. Each resource has its own database. |
| `partner` | [Python tracker](../examples/adapter-author/tickets.py) | Provides the same queue and history ports with a different SQLite layout. |
| `workspace` | [Engineering blueprint](../examples/ticket-history/engineering.json) | Connects the three components and requires approval for each write. Use its signed release as a starting point for an editable draft. |

The live `queue` output still contains only `opened`. The live `history` output contains only `pending`, the number of tickets whose event has yet to be emitted. The ordinary queue read action returns up to 20 recent tickets. A transfer uses the [separate schema](spec.md#resource-snapshot-profile) to read the entire supported history. The blueprint exports no history port. A blueprint handoff carries definitions and code. To move live data, use a reviewed provider transfer or a coordinated backup.

## Run the change in Studio

1. Open the printed loopback address in two tabs. Use the private login file printed by the program to sign in as **Planner** and **Operator** separately. Choose `engineering`. Keep the file private. The initial local trial has run the first three delivery approvals. Leave Git unchanged.
2. As Planner select the middle **tickets** card (`tracker`), then **Replace component**. Choose `partner/tickets@1.1.0` and the `history` port. Inspect **Separate snapshot schema**. The test grants migration only on `records/ticket-history@1.0.0`. The `queue` count cannot reconstruct tickets.
3. Choose **Stage replacement** and **Propose**. Verify that only `tracker` transfers, that the old store is retained and that the Git and channel nodes remain. Choose **Submit proposal**.
4. As Operator open **Project operations → Proposals**, review the same package and port, then choose **Approve deployment**. Verify the two existing tickets under **Actions → tracker · queue.recent → Invoke action** with `{}`.
5. Under **Revisions**, choose **Reconcile now**. In **Deliveries**, inspect the new `notify` request for ticket 2, approve it and choose **Refresh activity** followed by **Process due deliveries**. Check **Actions → team · channel.recent** with `{}`. There should now be two messages. Reconcile again to check that no duplicate appears.
6. Reload the Planner workspace with the deployed revision. On `tracker` choose **Remove transfer marker**. Review and approve the cleaned draft before sharing it under a new release. For a return trip, use `forge/tickets@1.1.0` and the same `history` port. If you have outstanding deliveries on changing routes, [resolve them first](deliveries.md#resolve-deliveries-before-a-component-transfer).
7. Stop the foreground program with Ctrl+C to discard this exercise. Keep real deployment data and access files outside the runtime and source repositories.

Studio offers this change for a deployed component in a valid plan. Candidates must be signed releases with matching port names and exact input and output contracts. Matching interfaces alone do not prove behavioral equivalence or grant execution. Review installed code, inputs and operator permissions. The same change in an editable draft replaces the `tracker` entry with the following object.

```json
{
  "use": "partner/tickets@1.1.0",
  "bindings": { "head": "repo.head" },
  "transfer": "history"
}
```

## Before changing a deployment

- First close interrupted operations on their original versions. The existing `forge/tickets@1.0.0` and `partner/tickets@1.0.0` lack this port. Upgrade the existing local tracker in place with a reviewed 1.1.0 adapter and the matching component and policy pins before replacing it. Verify the observed project and ticket count. Rehearse on a copy. [Build the two adapters](adapter-starter.md) from the signed interface. With `protectDeliveries: true` an outstanding notice on the changing workflow blocks the [in-place update](../tests/history-upgrade.test.js). Resolve the notice under the old policy, review the new plan and verify the next ticket number after restart.
- Pause writers, freeze the checkout at an observed revision and stop schedulers. With the opt-in [Git cursor](git-cursor.md), new Git commits may arrive during the pause. Keep ticket writers stopped in both cases. Check jobs and handle outstanding approvals. An external receiver may still act on a request it previously accepted. Take a [consistent backup](operations.md#consistent-backups) of all participating stores, retain the previous runtime, keys and policies, and verify your restore procedure.
- Upgrade the controller and workers to 1.28 or later. Require `migrate: ["records/ticket-history@1.0.0"]` and `durableApply` on each endpoint. Set [matching routes](migration-routes.md) on both sides for this resource, direction, port and three manifest digests. Omission on both sides retains broad consent. A signing key identifies the publisher. It cannot certify native code or prevent it from retaining or disclosing data.
- After an interrupted import keep writers stopped. Inspect the source, target, Hub pause and event log. A different source snapshot blocks a pending import. Preserve later edits separately and follow [Hub recovery](recovery.md). If the copy already finished, the new plan can show `check` for the tracker. Verify the destination before approving. See [provider recovery](providers.md#resource-transfer) and [try the local worker interruption](recovery.md#try-a-local-interruption).

## Implement the same behavior

For one project, export the following keys in the indicated order. The digest covers the parsed representation in [v1 order](spec.md#resource-snapshot-profile). Adapters validate the following invariants in addition to the signed value schema.

- `observed` has 1–1,024 distinct `{project, commit}` pairs in ascending ASCII commit order. The project is 1–48 ASCII letters, digits, underscores, dots or hyphens, beginning with a letter or digit. Commits are 40 or 64 lowercase hexadecimal digits. The current head must be present on import.
- `tickets` has 0–1,024 entries in ascending contiguous number order beginning at 1. Each entry is `{number, project, commit, delivery, emitted}`. Its revision must be observed and its 64-character lowercase hexadecimal delivery ID unique. `emitted` is a boolean. Announced entries precede all waiting ones. Reusing the same delivery ID and input returns the same ticket. A changed input is refused.
- Import into an empty store in one transaction. Read it back before commit. Never emit events or add a revision during import. A durable retry with the same operation and snapshot returns its recorded response. The next normal apply emits up to 100 outstanding events in ticket order. The Hub separately records approvals and deduplicates replayed batches. The 1.1.0 reference adapters require an operation ID before marking any waiting ticket as announced. This allows replay after a lost response.
- Reject oversized exports and imports without truncating. The provider envelope limit also applies. Earlier provider operation journals stay in their respective stores. Retain the old store and the Hub history. A matching readback verifies the declared representation only.

The [cross-language tests](../tests/ticket-history.test.js) exercise more tickets than fit in the recent view, the transfer limit, retries and a real 1.0 database. [Controller failure tests](../tests/snapshot.test.js) and [worker checks](../tests/worker-snapshot.test.js) cover different boundaries. This trial uses local SQLite trackers. It does not migrate Gitea issues, Matrix rooms, attachments or user accounts. Independent operators and production workloads remain to be tested.
