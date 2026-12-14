# Wait for a Gitea commit check

Enable this option when an existing CI service publishes commit statuses to Gitea. A successful check opens a **manual ticket review**. A separate decision controls the team notice. The monitor only reads Gitea. It never schedules a build, executes repository code, submits a status or follows a link from a build result.

Omit `commitStatus` to keep the [standard project workflow](projects.md). The local demo stays unchanged.

## Configure a test project

Use a private test repository with at least one commit, issues enabled and an existing CI integration. Find the exact check context and the Gitea login of the account that posts it. Store the following settings in `../connections.json` outside source control and synced folders. Replace the sample values.

```json
{
  "gitea": {
    "url": "https://git.example.org/api/v1/repos/acme/checkout/",
    "credentialFile": "secrets/issues.secret"
  },
  "commitStatus": {
    "context": "orgkit/verify",
    "creator": "robot",
    "credentialFile": "secrets/ci.secret"
  }
}
```

- Supply separate restricted token files relative to the settings file. Give the issue account repository read and issue write access. Give the monitor its own token with only `read:repository` access. New checked setups share this read-only credential with the Git reader. Only the issue writer gets the issue account. Setup checks the files. Verify their permissions and the token scopes yourself.
- Match the context and creator exactly, including case. Use 1–100 printable ASCII characters for the context without leading or trailing spaces. A login can contain up to 100 letters, digits, periods, underscores and hyphens, beginning with a letter or digit. Keep control of that login. A renamed or reassigned account changes who can satisfy the check.
- The monitor inherits the repository URL. Keep the final slash. Use HTTPS outside loopback tests. To send notices to a test room, add the [Matrix connection](projects.md#connect-an-existing-repository-and-room). The default channel is a local log.

From the source directory, build Studio and create a fresh installation.

```sh
npm ci --ignore-scripts
npm run build
node examples/projects/setup.mjs ../ci-stack ../connections.json 4350
```

Inspect `project.json` (or `engineering.json` for the nested layout), `hub.json`, `policy.json` and `publisher/policy.json` in the generated directory. The worker pins `publisher/check/provider.mjs` and `publisher/check/rule.json` together. The rule contains the required context and creator. A planner cannot edit those values through blueprint inputs. Use a fresh installation to change the rule. For independent services, [isolate accounts and stores](hub.md) and limit worker network access.

## Observe and review

1. Run `node bin/orgkit.js team ../ci-stack` and open [Studio](http://127.0.0.1:4350). Keep the temporary tokens private. Propose **project** as the planner, then review and approve the four resources as the operator.
2. Select **Actions → check · result.current** with `{}`. Both the operator and agent can read the last observation. Look for `project`, `commit`, the expected `context` and `creator`, and the observed `state`. This action reads local storage.
3. Choose **Revisions → Reconcile now** after the external check updates. Each new reconciliation samples the current default branch head. To schedule observations, set `projects.project.reconcileSeconds` in `hub.json` to an integer from 5 to 86400 before starting the Hub. This leaves approval decisions manual.
4. Only `success` emits `check.result.passed`. In **Deliveries**, compare the waiting `review` with the full commit hash, destination and current CI result in Gitea. A later change of head or check status does **not** retract a waiting request. Reject stale requests. Approve a current request, refresh activity and process due deliveries to open the issue.
5. Reconcile again to inspect the separate `notify` request. Verify the issue number, commit and exact text before approving or rejecting the notice.

## What counts as a pass

The [reader](../examples/projects/status/provider.mjs) makes one GET to `commits/{sha}/status?limit=50&page=1` under the selected repository. It uses [Gitea's combined status endpoint](https://raw.githubusercontent.com/go-gitea/gitea/main/routers/api/v1/repo/status.go) and checks the [individual status fields](https://raw.githubusercontent.com/go-gitea/gitea/main/modules/structs/status.go). It requires a matching SHA and repository full name, a complete page and exactly one entry for the expected context from the expected creator. Only that entry's `status` matters. Other contexts and the aggregate result have no vote.

| Observed state | Effect |
| --- | --- |
| `missing` | No matching context. Reconcile after CI publishes a result. |
| `pending`, `running` | The external service is still working. Each adapter invocation ends promptly. |
| `failure`, `error`, `warning`, `skipped` | The check did not pass. Inspect CI. |
| `unverified` | The identity, result or page could not be verified. Check the rule, response fields and number of contexts. |
| `unavailable` | The request failed, timed out, redirected, returned a non-200 response or produced unreadable JSON. Check connectivity and access. |
| `success` | The first verified success for this project, repository, context, creator and commit produces one waiting review. |

The reader allows 4.5 seconds and 1 MiB for a single page of up to 50 contexts. It rejects inconsistent counts and pagination that indicates more results. Health reflects monitor availability and verification. A reported build failure is a valid observation.

The [component](../examples/projects/status/gitea-status.json) consumes a revision and exports a [commit status](../examples/projects/status/commit-status.json). It samples the current head. Intermediate commits and status changes between observations can be missed. This workflow supplies review evidence and does not enforce branch protection.

## Before the first issue write

From 1.30.0 a new single project configured with `commitStatus` rechecks **after approval**. This applies to the flat tracker and the nested desk. The operator should still inspect the commit, destination and current result. The stored `check.result.current` remains a snapshot from reconciliation.

1. Inspect `publisher/issues/rule.json` for the exact resource ID (`tracker` or `desk/tracker`), repository API URL, CI context and creator. Compare these with the reader's rule. Inspect the executable and inventory digests in `publisher/policy.json` and the worker pin in `policy.json`. The [bundle builder](../examples/projects/status/bundle.mjs) and [project policy](../examples/projects/status/project-rule.mjs) keep operator settings out of the signed blueprint.
2. On the first attempt the writer requires a locally observed project and commit pair. It uses its own issue account to fetch the [default branch head](https://raw.githubusercontent.com/go-gitea/gitea/main/routers/api/v1/repo/commits.go) and to check the approved commit against the same combined-status rules above. Each fresh read has a two-second timeout. A different head, missing or invalid evidence, or a failed check prevents the issue POST. The check and the write cannot be atomic across Gitea requests.
3. A failed delivery stays failed until an operator intervenes. Reject an obsolete request. If the approved commit is still current and CI has recovered, explicitly retry **that same delivery**. A failed preflight has no creation marker and must pass both fresh reads on retry. Approving a notice is still a separate decision.
4. Once a possible POST has been recorded, the adapter may only look up its issue marker, even if the head or CI has since changed. A saved receipt is returned locally. If no issue can be found, investigate rather than creating a second job. A lost response and a crash before sending the request can be indistinguishable.

An existing stack keeps its installed adapters. Review outstanding deliveries and back up paired stores before provisioning a separate stack. Do not copy a checkpoint or overwrite an installed program. A new monitor can propose the same commit again. The [connected portfolio](project-destinations.md) keeps its existing per-team rules. [Decision and trade-offs](decisions/0035-project-dispatch.md).

## Recovery and tests

The worker stores the latest operation ID, response and success history together in SQLite. Retrying an interrupted [durable apply](providers.md#durable-apply) returns the saved event batch even if Gitea has changed. Keep worker storage and the Hub checkpoint together. Follow the [recovery guide](operations.md#health-actions-and-recovery) for stale locks. Teardown clears the monitor's local history. A fresh installation can propose the same revision again. External statuses, commits and issues remain in Gitea.

Run `node --test tests/ci-status.test.js tests/projects.test.js tests/project-checked.test.js tests/checked-issues.test.js` for the [isolated reader and restart cases](../tests/ci-status.test.js) and existing project behavior. With Python 3.12 and Linux Docker, run `python qualification/projects.py`. The [qualification controller](../qualification/projects.py) first checks issue creation and a Matrix message. In a separate disposable private repository it holds a check pending for at least 16 seconds, verifies zero issues, then publishes success. The [trial](../examples/projects/status-trial.mjs) approves one issue and rejects the local notice. The controller checks the issue again after project teardown.

A second, nested trial uses an isolated Gitea repository and a private Matrix room. The controller changes success to failure after the operator approves, without reconciling the monitor. It verifies zero issues and messages, restores success, retries the original delivery and checks the exact issue marker and Matrix event after teardown. These accounts are operated by one test controller.
