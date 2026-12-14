# Operate a delivery queue

[Deutsche Anleitung zum Wechsel](auftraege.md)

Each workflow connects a declared event to a permitted action. See the [follow-up example](preview.md#approve-one-delivery) for the blueprint and the Hub and provider grants. To try the full path with Git, use the [IT project](projects.md). The optional [commit check](commit-status.md) decides when to request a review. A human still approves each write.

## Upgrade to 1.5

1. Stop new writes and scheduled dispatch. On the old installation, resolve outstanding approvals and reconcile each uncertain effect with the receiving system. Finish interrupted durable workflow applies with the original plan, grants and binaries. Old unfinished workflow journals lack the route evidence required to resume safely in 1.5.
2. With the services stopped, take a [coordinated backup](operations.md) of Hub, workers, policies, adapters and receiver records. Keep independently managed secrets available through the normal credentials service. Retain the old binaries and checkpoint together.
3. Upgrade the Hub, Studio, workers and recovery tools together. Review and reinstall changed adapters before activating new behavior. A pinned copy of an earlier HTTP adapter can still report success for HTTP 202. Review historical receipts for those integrations. Existing completed records stay in history.
4. With schedules off, run **Reconcile now** on the unchanged revision before applying another plan. A project with exactly one deployed revision can preserve an untouched, still waiting manual request when its entire stored rule and action match. This first check initializes the route bindings. Review every eligible input again. **No previous approval carries over.** Other unfinished pre-1.5 jobs are obsolete. Check the receiving system and reject them. Reissue needed work through its source only after accounting for earlier effects and deduplication keys.
5. Check the current desired revision, route grants, account mappings and destinations. Exercise one known delivery and read it back from the target before restarting schedules. For rollback, restore a consistent checkpoint and account for all external writes made since then. Do not mix database copies from different points in time.

## Review and stop a delivery

Open **Deliveries** in Studio. Filter by state to find waiting reviews or failures. Check the complete input, destination, action and original event. When available, verify the state of external systems again. Approval covers the stored input and the selected route. Live business records can still change.

| State | Operator action |
| --- | --- |
| `waiting` | Approve the stored request or reject it. |
| `pending` | Process due work or wait for the next scheduled dispatch. A previous failure can impose a delay. |
| `running` | An invocation started and completion is unrecorded. If interrupted, inspect the receiver and recover the installation first. |
| `checking` | The adapter requested another check. `due` is the earliest next invocation in Unix milliseconds. |
| `failed` | Review the receiver, route, account and error. Correct the cause and explicitly retry an eligible job, or reject it. |
| `done` | The adapter returned a valid final result. Check the receiving system for business confirmation. |
| `rejected` | No further local attempts are scheduled. |

A caller with `deliveries` and the target action can reject any unfinished job, even when the project is paused. Project operations are serialized. A rejection takes effect when the Hub processes it. **It cannot interrupt a running call or cancel work already accepted by another system.** The audit trail records the actor, job ID, decision and dispatch outcomes. The latest decision maker is shown in `approver`.

## Review a workflow change

Suppose a ticket has been opened and the announcement still needs approval. Removing its workflow can leave the queued notice without a valid route. A different repository, room, upstream configuration or component behind an unchanged name can have the same effect.

1. Use the [follow-up exercise](preview.md#approve-one-delivery) with a fresh `team` installation from 1.16. Stop at the first waiting request. In the operator tab reload the active project, open the blueprint title menu, select **Event workflows → Remove workflow**, close the editor and select **Deploy**.
2. Check **Delivery impact**. Expect `followup`, **Route removed**, **Awaiting approval · 1** and **Attempted · 0**. The protected example blocks deployment. Cancel. Under **Workspace operations → Deliveries**, check the event, destination and full input. In this disposable exercise reject the unused request. An operator could also approve it and confirm completion.
3. Return to the deployment preview, choose **Refresh plan** and verify that the request has disappeared from the impact list. Cancel to leave the workflow in place. For a shared proposal, reject the old proposal and submit a fresh one. Rejecting a proposal leaves the delivery alone.

The Hub stores a snapshot with each review and compares the affected work again before deployment. An approval, retry, new request or different job with the same status can make that review stale. A change to a separate, unchanged route does not invalidate it. If the Hub reports `Deliveries changed`, check the receiver and repeat the review. Do not retry approval automatically.

**Existing projects.** The new check for stale reviews is always active. To prevent retiring routes with any outstanding work, set `"protectDeliveries": true` in the relevant project in `hub.json`, alongside `policy` and `root`, then restart the Hub. This protects updates, restorations, pruning and destruction. Leaving the option out preserves ordinary retirement of outstanding work after a current review. Transfer and recovery checks below remain mandatory.

**Access and limits.** The list covers affected actions you may inspect. An empty view does not prove that the project has no outstanding work. Coordinate with an operator who can check each target. **Attempted** counts requests with at least one started invocation. A failed preflight can increment this number. Check uncertain outcomes at the destination before rejecting or retrying. Rejection stops local attempts and cannot undo a remote operation. Pending events still held by a source are outside this review.

For a Git example, run [the three-project exercise](connections.md). For clients, see the [v1 protocol](spec.md#delivery-impact).

## Resolve deliveries before a component transfer

When the plan includes a `transfer` operation, the Hub checks the queue at planning time and again under the project lock at apply. Any `waiting`, `pending`, `running`, `checking` or `failed` delivery on a route the change would retire blocks the transfer. This includes renamed and removed rules. Unchanged routes keep their approvals. Already obsolete jobs do not block the transfer. For older projects without route bindings, [reconcile the original revision first](#upgrade-to-15).

1. Stop new writes and scheduled runs. For a [ticket tracker replacement](ticket-history.md), reconcile the original project after opening the last ticket. A completed `review` can still have a `created` event stored only in the tracker. The Hub cannot see it until the adapter emits it.
2. Check [all delivery pages](#automate-a-review-list) with access to each affected action. Verify uncertain effects at the receiver before retrying or rejecting. Finish or explicitly reject outstanding work, including any new `notify` request. Take a [coordinated backup](operations.md#consistent-backups).
3. Plan and approve through the Hub. If an affected delivery arrives between those steps, the check stops apply before pausing the project or changing routes. Resolve the delivery and retry the proposal if it is still valid. Otherwise request a fresh review.

If execution began and failed, use [interrupted deployment recovery](recovery.md). The Hub checks affected routes from both the last successful revision and the interrupted design, even if the transfer has already finished. Check all delivery pages. While paused you can reject unfinished work after checking receiver records. Approval, retry and dispatch require an active project. Older pauses without saved route bindings can block recovery on any unfinished job.

The check also applies to `orgkit api plan` and `orgkit api apply`. Standalone `orgkit plan` and `orgkit apply` skip the Hub queue check. Standalone apply rejects blueprints with workflows. Keep standalone commands away from Hub storage.

## Automate a review list

The Hub advertises `deliveryPages: true` on `GET /v1/projects`. Save `{"status":"waiting"}` as `page.json` and supply a scoped access token via `ORGKIT_TOKEN`. In a local project trial run

```sh
node bin/orgkit.js api deliverypage page.json --url http://127.0.0.1:4344 --project project
```

The reply contains `items` in reverse insertion order and `next`. Submit the same filter with `"before"` set to that positive integer. Stop at `null`. Omit `status` for all states. A page contains up to 25 authorized jobs and may end early for large inputs. Keep the cursor opaque and use it only in this project. A concurrent insert appears on refresh. Status and permissions can change between reads. The older `GET deliveries` view prioritizes waiting decisions and returns at most 100 jobs.

Use [decide and dispatch](hub.md) with the appropriate grants. Each dispatch handles up to 20 due requests ordered by earliest due time and then insertion order. Set `deliverySeconds` to schedule dispatch. A job that requests repeated checks yields to earlier due work. `attempts` counts started invocations. `checks` counts persisted requests to wait. Ordinary invocation failures consume the configured retry budget with exponential backoff. An explicit retry retains the delivery ID and past counts. If the automatic retry budget is exhausted it allows one more attempt.

## What survives a restart

- The event and queued requests share one SQLite transaction. A wait deadline, state and counter are stored together. A [delayed response](providers.md#delayed-workflow-actions) releases the adapter process. The Hub stops before a further call after 256 waits or 24 hours from the first saved wait, evaluated when next due. An authorized retry grants a new confirmation window.
- At approval and before execution, the Hub checks the deployed plan, policy, action grants and concrete route. Each route covers the rule, exported leaf ports, dependency tree, configurations, provider pins and selected package digests and signers. A reviewed change to a binding retires the previous route. Returning to the original configuration leaves old approvals obsolete. Reapplying an unchanged route preserves its approvals.
- The Hub checks the stored approval against the configured project, actor, action and account binding. Restart the Hub to pick up account or route configuration edits. A removed or reassigned approver fails the delivery. Another authorized person can explicitly retry if the route remains current. Automatic routes can run without an individual approval.
- Static accounts bind to an environment variable name. OAuth accounts bind to issuer, audience, subject and client ID. Rotating a token for the same identity is supported. A queued approval persists beyond a token's expiry. Revoking a session alone cannot withdraw it. Reject queued requests or revoke the configured account grant. Keep worker accounts, storage and secret aliases stable. The Hub cannot detect an administrator silently reassigning the same alias, service URL or credential to a different tenant.
- If the receiver accepted a request immediately before a crash, another submission can occur. Use durable idempotency at the receiver and [preserve both stores](task-receiver.md). Keep a single writer. Follow the [recovery procedure](operations.md#health-actions-and-recovery) for stale locks.

## Reproduce the interruption

Run `node qualification/delivery-restart.mjs` with Node.js 24 and installed dependencies. The [exercise](../qualification/delivery-restart.mjs) terminates two disposable service processes **between** adapter calls, inspects the saved state, starts both again and checks one approval, one POST, one GET and a completed job. It leaves the receiver alive. This does not cover a power loss during a write, a lost receiver database, independent failover or multiple active controllers. See the [design decision](decisions/0006-delayed-delivery.md) for scope.

Run `node qualification/delivery-restart.mjs --during-post` in a checkout containing the second drill. A local SQLite receiver commits the ID and input. The test stops its own Hub before the HTTP reply, waits for the worker to finish and stops it. It checks the identities on two stale locks, copies the stopped stores to a fresh directory excluding those locks and restarts the services from that copy. The receiver gets two submissions with the same key and stores one record. The original process has no opportunity to log the interrupted attempt's result. The test relies on an intact receiver database and a single operator. Never use this fixture as a live restore tool.
