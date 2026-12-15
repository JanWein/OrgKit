# Resume an interrupted Hub deployment

If a deployment stops midway or the client loses its connection, **check Revisions before sending another write**. The Hub may have committed the revision even if the response never arrived. A worker can also have saved changes while the project remains paused.

For a staged [Git, CI, tickets and Matrix organisation](organisation-recovery.md), use the narrower recovery procedure with a separate planner and operator. [Anleitung auf Deutsch](wiederherstellung.md).

Using the local trial? [Start here for the two Studio roles](#try-a-local-interruption).

## Find the last safe point

1. Stop other writers and keep scheduled work off during inspection. If an operation is still running, wait for its outcome. Keep one Hub writer per storage directory.
2. Open **Workspace operations → Revisions** in Hub Studio or read `GET /v1/projects/{project}/history`. Compare the latest successful revision with the audit trail, resource status, events, [delivery queue](deliveries.md) and actual records at each receiver. Resolve uncertain writes before allowing a retry.
3. Use the table below. Preserve the current stores and repair the cause of the interruption before approving a change.

| What you see in `history` | Next step |
| --- | --- |
| No `paused` reason | Verify the latest revision and its effects. If the operation never started, request a normal plan. |
| `paused` and `recovery.operation` is `apply` | Review the saved attempt. Its `revision` is the starting revision, or `0` for the first deployment. |
| `paused` and `recovery.operation` is `destroy` | Inspect the remaining resources. Request a [new teardown review](#other-recovery-paths) if removal is still intended. |
| `paused` without `recovery` | An older Hub may have saved only a pause reason. [Reconstruct the intended plan](#other-recovery-paths) from trusted records. |

While paused, Hub blocks reconciliation, action invocation, dispatch, delivery approvals and retries. Operators with `deliveries` and the target action can still inspect deliveries and reject unfinished work. Rejection stops later attempts and cannot undo a write. [Unfinished jobs can block changes to their routes](deliveries.md#resolve-deliveries-before-a-component-transfer).

## Review in Studio

Studio requires `catalog` on the project. The planner needs `history` and `plan` to open the saved attempt. The approving operator needs `deploy`. Give the operator `history` to see the timestamp, base revision, recovery ID and original transfers. With `dualControl` enabled, a different identity must approve a shared proposal.

1. **Planner** — On the **Deployment paused** banner choose **Operations → Revisions → Review interrupted deployment**. Check **Configuration and release pins**, inputs, workflows and the current resource changes. The canvas can still show the last successful revision or starting blueprint. The saved attempt is separate.
2. Compare **Original transfer plan**, when shown, with **Current changes**. Verify the actual source and destination with their operators. A transfer may now appear as `check` because the copy finished before the revision was saved. Preserve destination edits. If the transfer is still pending, verify that its original source data is intact. See [ticket transfer recovery](ticket-history.md#before-changing-a-deployment).
3. Choose **Submit recovery**. Submission leaves the project paused. If dual control is off and you also hold `deploy`, Studio offers **Resume deployment** directly.
4. **Operator** — Open **Workspace operations → Proposals**. Inspect the proposal marked **Resume interrupted deployment** and its current changes again. Choose **Approve deployment** only after verification. **Approve and remove** requires `prune` and may delete data. **Replace interrupted deployment** means a different design would supersede the saved attempt.

If the full catalog is unavailable, the Hub can use verified cached releases for the saved lock. If the starting template is missing after an interrupted first deployment, the workspace can open without a canvas. In **Offline recovery** or **Deployment recovery**, choose **Open operations**. If the workspace cannot open, inspect `history` through the API. Restore missing trusted artifacts or access before continuing. Current policy, signatures, revocations and route grants still apply.

## Use the Hub API or CLI

Use the [authenticated Hub](hub.md#http-and-cli) with JSON requests under `/v1/projects/{project}/`. The examples assume a local Hub on port 4320 and project `sales`. Use the actual Hub address and project. In separate planner and operator sessions, supply each identity's token through `ORGKIT_TOKEN`. Protect request files and output because reviews can contain configuration and inputs.

As **planner**, read `history` and take `recovery.id` from the current attempt. The summary also gives `at`, `revision`, `operation` and the number of original `transfers`.

```sh
node bin/orgkit.js api history --url http://127.0.0.1:4320 --project sales
```

For `apply`, save `{"recovery":"RECOVERY_ID"}` as `inspect.json`, replacing the placeholder. Send it to `POST plan` and inspect the response. Expect `resuming: true`. Compare `root`, `inputs`, `lock`, `workflows`, `originalTransfers` and `changes`. To share the plan for approval, save `{"recovery":"RECOVERY_ID","propose":true,"expectedHistoryReview":"PREVIEW_DIGEST"}` as `propose.json`. Replace the placeholders with the same ID and the private preview's `historyReview` and send the second request. The Hub checks the digest before it shares the proposal. Require `historyBound: true` when reviewing. Update older Hubs that omit the digest.

To redeploy a saved configuration, choose **Review #N** under **Revisions**, or send `{"revision":2}` for revision 2. Compare the saved release pins, team destinations and outputs with the current deployment. Choose **Submit restoration** or send `{"revision":2,"propose":true,"expectedHistoryReview":"PREVIEW_DIGEST"}` after replacing the digest. A successful application creates a new revision. Earlier delivery decisions, data and external writes remain in effect. An unfinished durable operation may require its original plan first.

```sh
node bin/orgkit.js api plan inspect.json --url http://127.0.0.1:4320 --project sales
node bin/orgkit.js api plan propose.json --url http://127.0.0.1:4320 --project sales
```

As **operator**, read `GET proposals` and review the submitted plan. Operators without `history` see the proposed configuration, the interrupted operation type and whether the plan resumes it. The full recovery summary and original transfer list require `history`.

```sh
node bin/orgkit.js api proposals --url http://127.0.0.1:4320 --project sales
```

Save `{"review":"PROPOSAL_REVIEW"}` as `approve.json` using the selected proposal's **review** value. The recovery ID identifies the attempt and cannot authorize execution. For approved removals add `"prune":true` and use an identity with `prune`. Send `POST apply` once.

```sh
node bin/orgkit.js api apply approve.json --url http://127.0.0.1:4320 --project sales
```

Reviews expire after five minutes, are consumed on execution and disappear on restart. A new interrupted execution gets a new recovery ID even if the revision number stayed the same. If review, policy or state changed, re-read history and obtain a fresh review. Never use standalone `apply` on Hub storage.

## Verify the result

Check that `history` shows the new revision and no longer reports `paused` or `recovery`. Inspect `status`, `events`, `audit` and `deliverypage` with the corresponding [grants](hub.md#http-and-cli). Verify destination data directly. A successful deployment allows configured schedules to run again. To collect outstanding events, **Revisions → Reconcile now** reapplies the current configuration and requires `reconcile`. Check any new requests before approving them.

## Other recovery paths

- For an **earlier Hub pause**, recover the approved blueprint, inputs and release lock from your own records. Plan with `root`, `inputs` and `lock`. To select a previous successful configuration, use `{"revision":1}` with the appropriate revision number and `plan` plus `history`. This can change resources and cannot restore lost records. Older queues without stored route bindings can block recovery on any unfinished job.
- A **different design** can show `resuming: false`. Starting that deployment replaces the saved recovery record. Verify all earlier effects first. Pending durable operations can require the original plan, routes and provider versions. Do not edit the journal to bypass those checks.
- For an **interrupted teardown**, use `POST plan` with `{"destroy":true,"propose":true}` and `plan` plus `destroy`. Review the remaining removals. The approver needs `deploy` plus `destroy` and sends `{"review":"PROPOSAL_REVIEW","confirm":"sales"}` to `POST apply`, using the actual project name. Dual control still applies.

## Restore a checkpoint

Since 1.10.0, Hub records the interrupted design in `control.sqlite` before applying changes. A stopped backup taken during a pause preserves this record alongside the deployment journal. A pending provider configured for [durable apply](providers.md#durable-apply) can reuse its operation ID. Other steps can run again. The recovery record cannot undo external effects.

Stop the Hub, standby, workers and other writers. Follow the [consistent backup procedure](operations.md#consistent-backups) for all participating stores. For example, put `{"control":"control","worker":"workloads"}` in `stores.json` beside those storage roots. Pick fresh directories outside the stores.

```sh
node bin/orgkit.js backup stores.json ../paused-backup
node bin/orgkit.js restore ../paused-backup ../restored --review BACKUP_DIGEST
```

Keep the returned `sha256` separately and supply that trusted value for `BACKUP_DIGEST`. Point the isolated Hub at `../restored/control` and worker at `../restored/worker`, resolving paths from their respective configuration files. Restore the corresponding policies, artifacts, service identities and external data separately. Start the worker and Hub with schedules off. Compare history, journals and receiver records with the checkpoint, including later edits. Request a fresh review before resuming.

## Try a local interruption

The [local trial](../qualification/portable/recovery.mjs) first checks that a worker with only the opposite [migration route](migration-routes.md) refuses the plan before the Hub pauses. With matching permissions, it stops its own worker after the Python tracker commits an import and before Hub verifies the copy. It restores both stores in a temporary directory and checks rejection of the old review. Use a trusted portable runtime or prepared checkout with Node.js 24, Git, Python 3.12 available as `python` and access to local loopback. The trial uses disposable data and simulated identities. On retry the receiving worker verifies the local snapshot and returns only its digest for comparison.

| Run from the runtime directory | What to expect |
| --- | --- |
| `node qualification/portable/recovery.mjs .` | Automated replay with a fresh approval, the same provider operation ID and verified readback. Expect `passed: true`, three tickets, three notices and six delivery approvals. |
| `node qualification/portable/recovery.mjs . --studio` | Interactive handover after restart, before a new plan. Requires a built Studio. Two tickets and one team notice exist. |

1. Open the printed address in two tabs. Sign in separately as **Planner** and **Operator** using the private login file. Select `engineering` in both tabs. Leave the Git checkout unchanged.
2. As **Planner**, choose **Operations → Revisions → Review interrupted deployment**. Verify revision 1 and one transfer on `tracker` from `forge/tickets` to `partner/tickets` through `history`. Choose **Submit recovery**.
3. As **Operator**, choose **Operations → Proposals → Resume interrupted deployment**. Check the transfer and select **Approve deployment**. Expect revision 2. Under **Actions**, invoke `tracker · queue.recent` with `{}` and verify two tickets.
4. Choose **Revisions → Reconcile now**. Under **Deliveries**, inspect and approve the `notify` request for ticket 2. Choose **Refresh activity** and **Process due deliveries**. Invoke `team · channel.recent` with `{}` and check for two notices.
5. Press Ctrl+C in the trial terminal to stop the services and discard the temporary project.
