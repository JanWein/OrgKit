# IT projects with Git, tickets and Matrix

For several repositories, see [one workspace with separate Gitea and Matrix destinations](project-destinations.md) or [die deutschsprachige Anleitung](projektziele.md). The portfolio uses one CI rule, issue tracker and room per project. This page covers the single-project setup.

This pack starts with a real local Git repository, an SQLite issue tracker and a private local channel log. Approve an issue for the observed Git revision. Once the tracker confirms its number, review the exact text of a separate team notice. The same workflow can connect to Gitea and Matrix.

![The Project delivery blueprint with a repository, issue tracker and team log in Studio](projects.png)

When a CI service publishes results to Gitea, you can [require a successful check for the observed commit](commit-status.md) before requesting ticket approval. See [delivery operations](deliveries.md) for delayed confirmations, reviewing older jobs and stopping further attempts.

## Run a local project

For a temporary session, use the [portable runtime](../START.md) and [IT demo](../examples/it-kit/README.md). Select **project** for the manual steps below. For a persistent project, use Node.js 22.13 or newer, npm and Git on PATH. Start in the source directory.

```sh
npm ci
npm run projects
```

Open [127.0.0.1:4344](http://127.0.0.1:4344). Keep the temporary tokens printed by the launcher in your own terminal. It uses ports 4344–4346 and creates `.orgkit/projects/` on first launch. The sample repository is isolated from this checkout. Only a disposable first commit is created. All trial tickets and messages stay on this machine.

1. Sign in as **planner** and open **project**. Select **Git checkout**. Set a project code of 1–48 letters, digits, periods, underscores or hyphens, beginning with a letter or digit. Select **Propose → Submit proposal**.
2. In another tab sign in as **operator**, open the same project and select **Workspace operations → Proposals**. Inspect the three resources and approve deployment. Creating the project records the first observed commit.
3. Under **Deliveries** open the waiting `review` request. Verify the commit and destination. Choose **approve**, **Refresh activity** and **Process due deliveries**. This creates one issue. To verify the number, use **Actions → tracker · queue.recent → Invoke action** with `{}`.
4. Under **Revisions** select **Reconcile now**. The tracker turns its confirmed receipt into a `created` event. Open **Deliveries** and inspect the new `notify` request. Review the exact text, number, commit and destination before deciding. Choose **approve**, refresh and process due deliveries. **Actions → team · channel.recent** shows the confirmed post. Rejecting the notice leaves the ticket intact.
5. Reconcile again. With no change to the repository, no new review is created. To try another change, make a commit in the sample repository or update the trusted checkout selected below. The next reconciliation observes the current head. Intermediate commits between reconciliations are skipped. The example uses manual scheduling.

![Operator checking the issue number, Git revision and team message before approval](team-notice.png)

Since 1.4.0, **Actions** shows the project, commit and issue number together in the [ticket result](ticket-result.png). Use **Back to actions** to read the [team message on mobile](team-result-mobile.png). Compare the commit IDs. The preview shows up to five records with eight fields each. Expand **Full JSON** to inspect all returned data.

The **enterprise** project combines [Engineering and Company overview](../examples/projects/blueprints/enterprise.json) under a single root. Expand **Inside this blueprint** on each card to inspect the two branches. The 13 leaf components include a real Git checkout, issue and team records, sales and account reviews and their databases. The engineering rules run under the `engineering/` path. Only the two engineering deliveries are enabled here. The agent can also read `office.overview.read`. The remaining three projects are described in [Company components](office.md). Supplying your own connections creates a dedicated project installation without the synthetic Office projects.

The independent **engineering** project shows the same steps with tickets and messages behind one reusable node, `desk`. Open **Inside this blueprint** to inspect the implementation. Each project has separate data. The local demo uses a single operating system account for the three services. For independent operators, separate service accounts, credentials and stores as described in the [Hub guide](hub.md).

## Choose one project and keep intermediate revisions

In OrgKit 1.34.0 open [the offline configurator](../examples/projects/configure.html) from the extracted runtime or write the settings by hand. The page shows the signed blueprint names that setup will create. It never opens your checkout or credentials. The downloaded JSON can contain private paths and destinations. Save it outside source control.

Start from a fresh stack. To try the nested project with a checkout you own, save the following as `../connections.json` outside the source tree. Point `checkout` to the root of a complete, trusted working copy with an initial commit. The path is relative to that JSON file. When choosing the project code, use 1–48 ASCII letters, digits, periods, underscores or hyphens, beginning with a letter or digit.

```json
{
  "checkout": "../my-project",
  "ordered": true,
  "layout": "engineering"
}
```

```sh
node examples/projects/setup.mjs ../review-stack ../connections.json 4350
```

Inspect `engineering.json`, `hub.json`, `policy.json` and `publisher/policy.json` under `../review-stack`. Start with `node bin/orgkit.js team ../review-stack`. Open **engineering** and choose the project code on **repo** before the first deployment. The signed **desk** blueprint exposes `queue.recent` and `channel.recent`. Its two components use local SQLite stores unless you configure an external destination. The initial ticket corresponds to the current checkout tip.

While the first review is pending, add two commits on the same branch and restart the services. Reconcile again. The open review and `repo.head.current` should still point to the initial commit. Approve and dispatch the ticket, reconcile, then inspect the proposed notification and the next review separately. After three ticket approvals and three message approvals the two histories should contain three distinct records each. Removing the project while a delivery is outstanding requires resolving or rejecting that delivery first.

| Connection option | Result |
| --- | --- |
| `"layout": "engineering"` | One project with a signed, reusable ticket and channel desk. Gitea supplies both repository and issues when selected. A configured CI gate uses `check.result.passed` for the desk and [rechecks before creation](commit-status.md#before-the-first-issue-write). |
| `"layout": "project"` | One project with separate tracker and team cards. Both layouts keep ticket and notice approvals separate. |
| `"ordered": true` | Select the [checkpoint reader](git-cursor.md) for a local checkout, optionally with Matrix. Defaults to the single flat project when layout is omitted. Incompatible with Gitea and its CI gate. |
| Neither option | Existing setup behavior, including two views for a local checkout. The default reader samples the current tip. |

The ordered reader never fetches or pushes. It follows at most 1,024 unseen first-parent commits. The worker keeps the checkout reference. Review the adapter digest and checkpoint permissions in both policies. The local tracker here uses `forge/tickets@1.0.0`. The [migration exercise](git-cursor.md) uses a separate history-capable tracker. An existing installation keeps its original reader and policies.

## Connect an existing repository and room

Use a fresh directory outside source control and synced folders. For a trusted local repository with local tickets and a local log, create a JSON file containing `{"checkout":"../my-project"}`. The path resolves relative to that file. The adapter runs `git rev-parse --verify HEAD^{commit}` on the worker. It neither fetches nor pushes. Give the worker access only to trusted repositories.

For [Gitea](https://docs.gitea.com/development/api-usage/) and [Matrix](https://spec.matrix.org/latest/client-server-api/#put_matrixclientv3roomsroomidsendeventtypetxnid), use the following shape. Replace both example URLs and file paths. Set the Gitea URL to the repository API root and the Matrix URL to the room root with a percent-encoded room ID. Keep the final slashes. Supply separate, restricted UTF-8 files with one token each. Do not put credentials in the JSON or in a blueprint.

```json
{
  "gitea": {
    "url": "https://git.example.org/api/v1/repos/example/roadmap/",
    "credentialFile": "secrets/git.secret"
  },
  "matrix": {
    "url": "https://chat.example.org/_matrix/client/v3/rooms/%21room%3Aexample.org/",
    "credentialFile": "secrets/chat.secret"
  }
}
```

- `gitea` replaces both local Git and the local issue tracker. Use a dedicated test repository with at least one commit, issues enabled and a service account with repository read and issue write permissions. The default branch supplies the newest observed commit. Omit `checkout` when configuring Gitea.
- `matrix` replaces the local channel log independently. Use a dedicated account already joined to an unencrypted test room, with room state read and message send permissions. The adapter checks for encryption before sending. It refuses encrypted rooms and does not implement end-to-end encryption.
- Omit either service to keep its local equivalent. A project with only Matrix configured uses an isolated Git sample by default. Use one installation per destination pair. Review data flows and restrict outbound connections on the worker.

```sh
npm run build
node examples/projects/setup.mjs ../project-stack ../connections.json 4350
```

Review `project.json`, `policy.json`, `publisher/policy.json` and `hub.json` in the generated directory. Start with `node bin/orgkit.js team ../project-stack` and open [127.0.0.1:4350](http://127.0.0.1:4350). An approved dispatch now writes to the configured destination. The initial local demo remains separate.

## Contracts, receipts and recovery

| Layer | Reusable package | Behavior |
| --- | --- | --- |
| Source control | [Git checkout](../examples/projects/catalog/git.json) or [Gitea commits](../examples/projects/catalog/gitea.json) | Emit the project code and observed commit hash through [revision](../examples/projects/catalog/revision.json). No author or commit message is forwarded. |
| Issue tracking | [SQLite tracker](../examples/projects/catalog/tickets.json) or [Gitea issues](../examples/projects/catalog/gitea-issues.json) | Accept a reviewed commit through [queue](../examples/projects/catalog/queue.json). Require a previously observed revision. Emit the confirmed number and proposed notice on reconciliation. |
| Communication | [Team log](../examples/projects/catalog/channel-log.json) or [Matrix room](../examples/projects/catalog/matrix.json) | Accept an approved [channel](../examples/projects/catalog/channel.json) request. Verify its text and store the returned message reference. |
| Workflow | [Project delivery](../examples/projects/blueprints/project.json) | Two separate approval routes. The operator cannot use the direct write API. |
| Department | [Review desk](../examples/projects/blueprints/triage.json) | Consume a compatible revision port, export ticket and channel interfaces. |
| Organization | [Engineering](../examples/projects/blueprints/engineering.json) | Bind a repository to the desk. Use the same routes through exported ports. |
| Agent | [MCP](hub.md#agent-access) | The project agent can read the last observed head, recent tickets and confirmed notices. It has no deployment or delivery permissions. |

The provider stores project state and receipts on the worker. Repeated dispatch of a completed ID returns the stored receipt. Matrix uses that ID as the transaction identifier. An interrupted Gitea POST is ambiguous. A retry searches up to ten pages of issues for the original title, commit and delivery marker. It never blindly repeats the POST. If no match is found, the job stays failed. Inspect Gitea and the audit log before deciding how to recover. Preserve worker storage with the Hub checkpoint. A changed destination or revision rule requires a fresh review.

Decommissioning disconnects the repository and keeps local ticket and notice records. It never deletes Git, Gitea or Matrix records. The tracker handles issues created through these deliveries. It does not import arbitrary issue changes, close issues or post on every push.

## Reproduce the checks

`node --test tests/projects.test.js` uses a fresh Git repository, tests a second commit, verifies rejection and exercises lost-response and encryption cases. `npm run test:ui` runs the review and message flow in Chromium. With Python 3.12 and Linux Docker, `python qualification/projects.py` runs disposable [Gitea](https://docs.gitea.com/installation/install-with-docker/) and [Synapse](https://github.com/element-hq/synapse/blob/develop/docker/README.md) instances. It creates a private repository and a private non-federated room, verifies exactly one issue and one matching message after teardown, then removes the services.
