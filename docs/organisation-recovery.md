# Recover an interrupted organisation update

[Deutsch](wiederherstellung.md) · [Planned editions](organisation-updates.md) · [Later releases](late-updates.md) · [General Hub recovery](recovery.md)

In the `portfolio` workspace, the revision number identifies the last successful deployment. An interrupted update can already have changed some resources. **Check the actual Git revision, CI result, Gitea issues, Matrix messages and pending deliveries before approving another deployment.** Fix the cause of the interruption first. The Hub suspends dispatch and reconciliation while paused.

## Choose the target

| Situation | What to review | Which blueprint digest to use |
| --- | --- | --- |
| Paused, and you want to replace the interrupted design with a different one | Only the last successful revision, for example `1` | Its approved company file, for example `company.json` |
| Paused, and you want to finish the saved attempt, including when it matches the last revision | `resume` | The interrupted update's approved file, for example `final-company.json` |
| Active, and you want to return to an earlier configuration | An earlier successful revision listed in history | That revision's approved company file |

Both paths create a **new revision** on success. Restoring a configuration uses the saved blueprint, inputs and release pins. It cannot rewind the queue, recover earlier counter values or undo an issue or message. If the Hub requires the previous plan to finish, preserve its journal and complete that exact operation before considering a different design.

## Review in Studio

1. As planner, select the project and revision button **Workspace operations → Revisions**. Choose **Review #1** for revision 1 or **Review interrupted deployment** for the saved attempt.
2. Verify the target digest, changes, destinations and delivery protection. Check whether approval replaces the interrupted deployment. Choose **Submit restoration** or **Submit recovery**.
3. As a different operator, open **Workspace operations → Proposals**. Inspect the proposal and the comparison with the running version. Check that the Hub verified the planner's preview. Choose **Approve deployment** only after agreement. Reject a superseded proposal.

## Use the local command line

Use Node.js 24 from the extracted [runtime](../START.md). The [helper](../examples/project-directory/recover.mjs) targets the nested Gitea, CI, Issues and Matrix editions on `127.0.0.1`. Replace `4360` with the trusted Hub port. Each person supplies only their own credential through `ORGKIT_TOKEN` in a separate private session.

The helper requires dual control and delivery protection. Teams, components, contracts, providers, workflows and destinations must stay the same. Only `check` and `update` operations are allowed. For transfers, teardown or an interrupted first deployment, follow [Hub recovery](recovery.md).

**Operator.** Check [project history, resource status and deliveries](hub.md#http-and-cli) before and after the change. Use Studio for the full queue if more than 100 jobs are visible. Keep the results private.

```sh
node bin/orgkit.js api history --url http://127.0.0.1:4360 --project portfolio
node bin/orgkit.js api status --url http://127.0.0.1:4360 --project portfolio
node bin/orgkit.js api deliveries --url http://127.0.0.1:4360 --project portfolio
```

**Planner.** Replace `TARGET_SHA256` with the independently approved lowercase SHA-256 of the chosen company file. For a saved attempt, replace `1` with `resume` in both commands. Check the private preview, then use its `historyReview` as `HISTORY_REVIEW` to submit the same plan.

```sh
node examples/project-directory/recover.mjs preview 4360 1 TARGET_SHA256
node examples/project-directory/recover.mjs propose 4360 1 TARGET_SHA256 HISTORY_REVIEW
```

**Operator.** Use the proposal's `review` as `REVIEW`. Confirm the same target digest separately. Inspect the revision, selected releases, outputs and resource changes. Use `approval` as `APPROVAL` only if you accept the changes.

```sh
node examples/project-directory/recover.mjs inspect 4360 REVIEW TARGET_SHA256
node examples/project-directory/recover.mjs apply 4360 REVIEW TARGET_SHA256 APPROVAL
```

Proposals expire after five minutes and disappear on restart. If a check fails, read [history](spec.md#hub-deployment-recovery) again and start with a fresh preview. After success, verify the new revision, cleared pause, healthy resources and original pending deliveries. Approve each ticket and message separately.

## Rehearse locally

```sh
node --test --test-name-pattern="two nested projects" tests/project-destinations.test.js
```

The test uses disposable identities and local HTTP substitutes for Gitea and Matrix. It interrupts Stock twice while Billing has work waiting. It checks restoration after restart, refusal of an unsafe change and resumption of the exact pending operation. Never withhold production credentials to repeat this drill.
