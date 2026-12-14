# Catch up on Git changes after a ticket migration

[Deutsch](git-nachlauf.md) · [Component](../examples/git-cursor/git.json) · [Adapter](../examples/git-cursor/provider.mjs) · [Blueprint](../examples/git-cursor/engineering.json) · [Protocol](spec.md#source-checkpoints)

Two commits arrive while the restored project is still paused. Replaying a migration against the tip of the checkout can fail because that tip is absent from the ticket snapshot. Reading only the latest tip after recovery can also skip the first of those commits.

Use `forge/git-cursor@1.0.0` when you want one review per observed first-parent revision in a local Git checkout. It implements the existing `forge/revision@1.0.0` capability. The original `forge/git@1.0.0` continues to sample the latest head. Neither requires pushing to an OrgKit service.

## Run the exercise

From the [portable runtime](../START.md), run on a trusted machine with Node.js 24, Git and Python 3.12 with SQLite as `python`.

```sh
node qualification/portable/recovery.mjs . --ordered
```

Allow several minutes. The exercise builds signed contributions, installs reviewed adapters, operates a Hub and a loopback worker, then removes the temporary project. Native processes have your account's rights. One administrator controls all the keys and the temporary checkout.

1. For commits A and B, approve two ticket deliveries and the first team message. The second message is still in the tracker's private store.
2. Refuse an unapproved migration. Then move the tracker to Python under [directional grants](migration-routes.md). Interrupt the worker after import. Restore the Hub and worker together.
3. Add commits C and D while recovery is paused. The checkout stays on D. Review and approve resumption. The Git reader returns B, the last confirmed input. Verify the copied history before using it.
4. Interrupt a normal reconciliation after the reader sees C but before the tracker receives it. Restart the Hub. Its retry uses the same operation and dependency. Only after a successful pass can the new review enter the queue.
5. Keep C's review waiting through another reconciliation. Approve the ticket, observe D on the next pass and finish the deliveries. Check four tickets, four notices, eight individual approvals and one attempt per completed delivery.

Look for `"passed":true`, `"replayedInOrder":2` and `"duplicatesAfterReconcile":0`. The [automated scenario](../qualification/portable/recovery.mjs) checks the history, approvals, identities, restore and readback. Its team channel is a local log. The [hosted tools exercise](project-destinations.md) uses different adapters.

## Try both roles in Studio

```sh
node qualification/portable/recovery.mjs . --ordered --studio
```

This version pauses after the two new commits. The second injected fault is disabled. The terminal prints the loopback address and the location of a private sign-in file. Open two tabs. Use the planner token in one and the operator token in the other. Select **engineering** in each. Keep the terminal open.

1. As planner, open **Operations → Revisions → Review interrupted deployment**. Check **Hold** beside `repo` and expand **Manifest SHA-256 pins** to inspect the tracker's signed source, target and history contract. Select **Submit recovery**.
2. As operator, open **Operations → Proposals**, select **Resume interrupted deployment** and review the same hold and transfer. Choose **Approve deployment**. Under **Actions**, select `tracker · queue.recent`, enter `{}` and click **Invoke action**. Expect tickets 2 and 1.
3. Use **Revisions → Reconcile now** for each row below. In **Deliveries**, approve only the indicated jobs, refresh activity after each decision, then choose **Process due deliveries**. Check `repo · head.current` in **Actions** to compare the observed commits.

| Pass | Reader | Decisions |
| --- | --- | --- |
| 1 | C | Approve `notify` for B. Leave `review` for C waiting. |
| 2 | C again | Approve `review` for C. |
| 3 | D | Approve `notify` for C and `review` for D. |
| 4 | D | Approve `notify` for D. |
| 5 | D | Check that no new work appears. |

Check `tracker · queue.recent` and `team · channel.recent`. Each should have four entries. Check the commit values, since repeating a project code does not establish identity. Stop with Ctrl+C. The two roles are a demonstration of separate permissions on one machine.

## Reuse the reader

Package the [one-file adapter](../examples/git-cursor/provider.mjs) under your publisher identity. Keep the contract, package scope and provider checks consistent if you rename it. The [installer exercise](../qualification/portable/history.mjs) shows the signing, inventory review and exact installation steps. An operator adds these fields to the matching installed provider grant.

```json
{
  "packages": ["forge/git-cursor"],
  "durableApply": ["forge/git-cursor"],
  "checkpointSources": ["forge/git-cursor"],
  "actions": ["forge/revision#current"],
  "readOnly": ["forge/revision#current"],
  "secretFiles": { "REPOSITORY": "checkout.path" }
}
```

This fragment omits the installed file, digest, release permissions and origin. Keep those reviewed values. Write the absolute path to the checkout root in the operator's `checkout.path` file. A remote deployment keeps this alias on the worker, requires matching checkpoint grants and uses the worker's new execution pin. Supply a separate checkout per resource with [connection bindings](connections.md) when needed. A blueprint cannot grant these permissions.

Use a new reader resource for initial deployment. The first read observes the checked-out tip once. Existing commits before that point are outside the stream. Plan and approve changes through normal project controls. Each **Hub reconciliation** can advance one first-parent commit. A deployment review reuses the confirmed observation. A waiting, queued, in-flight, deferred or failed job originating from that source holds it. Completion or rejection releases that hold. A pending notification originating from the tracker is separate. A failed downstream apply can still require a replay before advancing.

## Operational boundaries

- Use a trusted, complete local worktree. The reader never runs checkout, fetch or push. It samples one immutable tip and follows Git's [first-parent chain](https://git-scm.com/docs/git-rev-list). A merge contributes its merge commit. Commits reachable only through a second parent do not get individual reviews.
- If the previous position is missing, the checkout was replaced, ancestry diverged, history is shallow or more than 1,024 unseen first-parent commits have accumulated, stop and investigate. The adapter checks the root, Git directory and common directory using real paths and filesystem identities. A recreated directory can require a new deployment even at the same path. Status reports outstanding commits until caught up.
- Keep the project journal, event database, reader and consumer stores together in [consistent backups](operations.md#consistent-backups). A mismatched receipt or predecessor needs investigation. Do not remove individual checkpoints or alter Git history to force a retry. Restoring every store to an older consistent position can still repeat externally visible work.
- The [ticket history](ticket-history.md) has its own bounds of 1,024 observed revisions and 1,024 tickets for transfer. Check capacity before migrating. Pause writers to both ticket stores. The exercise covers a moving Git tip during a ticket migration. It does not cover simultaneous changes to a ticket store during copying.

## Test the reader separately

From the extracted runtime with Git and Node.js 24, run the short check or a full backlog. Both use a temporary Git repository and invoke the native adapter with your account's permissions. No Hub, Python service or credentials are required.

```sh
node qualification/portable/git-cursor.mjs . --commits 16
node qualification/portable/git-cursor.mjs . --commits 1024
```

The [standalone trial](../qualification/portable/git-cursor.mjs) speaks `orgkit/provider-v1` on standard input and output. It directly compares every output and event with the expected Git history, samples status, replays requests, then checks a second backlog of 1,025 commits. Refusal must leave the last confirmed value readable. Allow time for more than a thousand separate processes in a full run.

Check `passed`, `total`, `callerRetries` (zero), `recoveredTimeouts` and `lastConfirmed`. Deliberate replay checks are counted separately. `elapsedMs` covers catching up, sampled status and replay during the loop. Per-request timings cover new reads during catch-up. The recovery count spans committed observations in the whole trial, including initial and unchanged reads. A healthy status can still report a previous recovery.

## Diagnose a stopped reader

| Observation | Operator action |
| --- | --- |
| `N commits pending` | Review the oldest outstanding ticket approval or failed delivery. Check the unfinished plan before advancing. |
| `recovered Git timeouts N` | A new observation committed after one timed-out Git command succeeded on a second attempt. This figure accumulates per cursor. Check local process and disk latency if it grows. |
| `Git … timed out` | Check local Git responsiveness. Resume the pending request through the normal controls, preserving its ID. |
| `Git executable unavailable` or `Git checkout is unavailable` | Check Git on the executing host and its access to the original working copy. |
| `Git cursor database busy` | Check for another writer. Resume only once the store is available. |
| `Git cursor database damaged` or a receipt mismatch | Stop advancing. Investigate and restore consistent stores together. |
| History or replacement check failed | Check repository identity, completeness, ancestry and backlog. Investigate divergence before resuming. |

The reader shares one retry across its read-only Git commands. The [decision](decisions/0034-git-read-timeouts.md) describes the time limits. History checks, SQLite errors and nonzero Git exits receive no automatic retry. Connection-bound calls may show only a generic failure. Inspect the approved environment on the executing host. Never post credentials or raw command output.

## Upgrade an existing reader

The exercise in 1.29.1 signs `forge/cursor-adapter@1.0.1` for the same `forge/git-cursor@1.0.0` component. Existing deployments keep the reviewed adapter. A runtime upgrade alone does not change it. Replacing the binary, grant or source pin under a live cursor will fail the identity check.

For a separate reader, first finish interrupted work, drain the review queue, pause changes and check the last approved commit against the checkout. Back up the entire deployment. Review the new release and its grants, then deploy a fresh resource with a new identity in an isolated project. Its first observation is the current tip. Resolve that first review explicitly to avoid opening a duplicate ticket. Check for gaps before resuming writes. Do not copy or edit `cursor.sqlite` to force a handoff. This release has no in-place transfer of a live cursor.
