# Limit a tracker transfer to one resource

[Deutsch](migrationswege.md) · [Ticket history](ticket-history.md) · [Studio walkthrough in German](../examples/ticket-history/README.md) · [Route specification](spec.md#scoped-migration-routes)

Billing and Stock can use the same tracker release and history contract. A scoped route lets you move Billing's tickets to a specific replacement while keeping Stock on the original tracker.

## Try it locally

Use the [portable runtime](../START.md) or a prepared checkout with Studio, Node.js 24, Git and Python 3.12 as `python`. Run from the runtime root on a disposable, trusted machine.

| Command | What the trial checks |
| --- | --- |
| `node qualification/portable/history.mjs . --teams` | Only Billing's `tracker-a` moves. Stock's transfer is denied and its waiting notice survives the restart. Expect two tickets, two notices and four delivery approvals. |
| `node qualification/portable/history.mjs .` | Node.js → Python → Node.js with both directions approved. Expect four tickets, four notices and two retained source stores before cleanup. |
| `node qualification/portable/recovery.mjs .` | A worker refuses the route before the Hub pauses. With permission, the trial interrupts the transfer after import, restores both stores and verifies the retry and digest-only readback. |

These trials create local signing keys, synthetic records and a temporary trusted catalog. **Each trial deletes that catalog, including its `trust.json`, on exit.** One account controls all roles. Nothing is signed for public release or published externally. Native adapters run with the account's rights.

## Take over the two teams in Studio

```sh
node qualification/portable/history.mjs . --teams --studio
```

Open the printed address in two tabs. Use the private login file to sign in as **Planner** and **Operator** separately. Choose `engineering`. In the [team blueprint](../examples/ticket-history/teams.json), Billing's ticket is stored but its event has yet to reach the Hub. Stock's notice `notify-b` is already waiting in **Deliveries**. Leave it pending. Keep Git unchanged.

1. As Planner, test the boundary on Stock's `tracker-b`. Choose **Replace component**, `partner/tickets@1.1.0`, port `history`, then **Stage replacement**. Expect the plan to refuse this route. Choose **Undo**.
2. Repeat on Billing's `tracker-a` and choose **Propose**. Verify that only `tracker-a.history` transfers under **Scoped migration route** and Stock's jobs stay active. Choose **Submit proposal**.
3. As Operator, open **Proposals**. Inspect the releases and expand **Manifest SHA-256 pins** to check all three digests. Choose **Approve deployment**. Confirm that `notify-b` still waits. Choose **Revisions → Reconcile now** once to bring Billing's event into the Hub.
4. In **Deliveries**, approve the original `notify-b` and the new `notify-a` separately. Use **Refresh activity** after each decision, then **Process due deliveries**. Under **Actions**, invoke `channel.recent` with `{}` on `team-a` and `team-b`. Expect one message each. Press Ctrl+C to discard the trial.

## Propose a route in your own catalog

Use your own verified `trust.json` with both signed components and their shared capability. This example uses the single-project resource `tracker`. For nested resources, supply the full ID, such as `billing/tracker`, and the component's physical port.

```sh
node bin/orgkit.js migration-route tracker history forge/tickets@1.1.0 partner/tickets@1.1.0 --policy trust.json
```

The command prints one JSON object for a `migrationRoutes` array. It grants no permissions, checks no running deployment and runs no adapter. Verify each publisher fingerprint independently. Compare `resource` and `port` with the deployment. Check `from`, `to`, `contract` and their digests `fromSha256`, `toSha256`, `contractSha256` against trusted release manifests. Here the contract is `records/ticket-history@1.0.0`. The `queue` count cannot restore ticket history.

## Authorize and verify

1. Have each operator review both endpoints and the data to be shared. Add the **identical object** to `migrationRoutes` on both controller provider grants and each participating worker grant. Include the exact contract in `migrate` and the respective unversioned package in both `packages` and `durableApply`. The reverse direction needs its own row.
2. Stop writes, back up both stores and resolve outstanding deliveries on changing workflow routes. Stage the replacement with `transfer` set to `history`. Compare the plan's `migrationRoute` with the approved row before approving deployment. A source retaining a previous storage ID after a move cannot use a scoped route.
3. During apply, the controller sends `check-migration` to each remote endpoint before copying data. Workers repeat their checks on the actual requests. The private snapshot passes through the controller. A scoped receiving worker validates the readback locally and returns only `snapshotDigest`. The controller compares it with the source snapshot digest.
4. Verify tickets and pending notices, retain the source and remove the one-time transfer marker. On interruption, keep writers stopped and follow [Hub recovery](recovery.md). A matching digest covers only the declared snapshot. It cannot guarantee isolation, complete exports or rollback of external changes.

Each grant accepts up to 256 distinct rows. An empty `migrationRoutes` array denies all transfers. Omitting the field everywhere preserves legacy contract-wide permission. Once either controller grant scopes transfers, both grants and the participating workers must authorize the same route. Upgrade workers first.
