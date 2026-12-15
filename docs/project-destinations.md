# Run several Gitea projects with separate Matrix rooms

[Deutsch](projektziele.md) · OrgKit 1.35.0

One Studio workspace, `portfolio`, manages **1–12 teams**. Each team has a Gitea repository, a required CI check, an issue tracker in that repository and a Matrix room. A successful check requests approval for a real issue. After Gitea confirms the issue, a second approval controls the room message. Start with private test destinations.

The [single-project setup](projects.md#connect-an-existing-repository-and-room) still supports local defaults and optional services. Here every service is required. The standalone [Portfolio 1.0.0](../examples/portfolio/README.md) uses local checkouts, JSON reports, tickets and logs. It has separate templates and an incompatible transfer format.

To add teams in two stages, [publish both versions and adopt them on a separate host](portfolio-handoff.md). The publisher needs only team IDs and project codes. The receiving operator keeps control of the repositories, CI rules and rooms.

[Connect a signed organisation](../examples/project-directory/README.md#connect-one-to-twelve-projects) to use the same private connection format with a separately published team, project, IT department and organisation. The nested profile has its own setup command and resource paths.

## Prepare the operator files

**Runtime ZIP.** Install Node.js 24 and follow the [download and verification instructions](../START.md#verify-and-open). Run the portfolio commands from the extracted `orgkit-runtime-1.35.0` directory. Studio and dependencies are included. Skip the npm steps.

**Optional source build.** With Node.js 24 and npm, build Studio once from the OrgKit 1.35.0 source root.

```sh
npm ci --ignore-scripts
npm run build
```

In either directory, run `node examples/projects/portfolio.mjs --help` to check the commands. Keep all private files and installations outside the runtime, version control and synced folders. Adjust the example paths accordingly. Save this example as `../private/connections.json` in UTF-8, up to 1 MiB. Replace the sample destinations and CI identifiers. Use exactly the fields shown, with unique keys in every JSON object.

```json
{
  "teams": [
    {
      "id": "billing",
      "project": "Billing",
      "gitea": {
        "url": "https://git.example.org/api/v1/repos/acme/billing/",
        "credentialFile": "secrets/billing-issues.secret"
      },
      "commitStatus": {
        "context": "orgkit/verify",
        "creator": "ci-bot",
        "credentialFile": "secrets/billing-reader.secret"
      },
      "matrix": {
        "url": "https://chat.example.org/_matrix/client/v3/rooms/%21b7X9%3Aexample.org/",
        "credentialFile": "secrets/billing-room.secret"
      }
    }
  ]
}
```

- Add one object per team. Give each a unique `id` matching `^[a-z][a-z0-9-]{0,47}$` except `constructor` and `prototype`, and a unique `project` matching `^[A-Za-z0-9][A-Za-z0-9_.-]{0,47}$`. These values travel with the blueprint.
- Use a distinct repository and room per team. Keep the final slashes. Use canonical HTTPS URLs of up to 512 characters without credentials, query, fragment or explicit default port. HTTP is accepted only on `127.0.0.1` for local tests. Use the exact repository owner and name and the Matrix room ID (`!b7X9:example.org` in this example) encoded as one path segment.
- Prepare **three different protected files per team** before setup. Store one raw UTF-8 token per file. Relative paths start at the JSON file's directory. Setup checks file identities. Verify token values, accounts and access separately.

| Field          | Account and purpose                                                                                                                                                                          |
| -------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `gitea`        | Enable issues and create at least one commit. The issue account uses `read:repository` to recheck the commit and CI status and `write:issue` to create the issue.                            |
| `commitStatus` | A separate `read:repository` token reads both the default branch head and its status. Existing CI publishes the result. Match its context and Gitea publisher login exactly, including case. |
| `matrix`       | Use an account already joined to an unencrypted room with permission to read room state and send messages. The adapter refuses encrypted rooms.                                              |

See the [service requirements](projects.md#connect-an-existing-repository-and-room) and [CI rules and status codes](commit-status.md). OrgKit samples the current head on deployment and reconciliation. It runs no builds. Intermediate changes can be missed.

## Create or adopt a portfolio

Choose one path per installation. Each command requires a new directory, creates local policies and returns `projects`, `port`, `sha256`, `publisher` and `deployed: false`. Setup makes no upstream requests. Deployment review happens in Studio.

**Create a new design.** Protect the new signing key in `catalog/forge.key`. The default ports are 4344 for the Hub, 4345 for the worker and 4346 for the registry. Use `--port` to choose another block of three consecutive free ports.

```sh
node examples/projects/portfolio.mjs init ../private/live ../private/connections.json
```

Share only `blueprint.json`, `forge.pub` and `SHA256.txt` from `../private/live/Outbox` with authorized recipients. Check the visible team IDs and project codes first. The eleven signed releases include `forge/live-portfolio@1.0.0`. URLs, credentials, CI rules, executable adapters, grants, private keys and runtime data stay local.

**Adopt a received design.** Place the three files in `../receiver/Outbox`. Obtain both expected values from the publisher over a trusted channel independent of these files. Replace `HASH` with the printed `sha256` of `blueprint.json` and `FINGERPRINT` with the printed `publisher` fingerprint of `forge.pub`. Each has 64 lowercase hexadecimal characters. The accompanying checksum alone cannot establish trust.

Create your own `../receiver/connections.json` using the same structure. Match every exported ID and project code exactly. Supply your own destinations, CI rules and credentials.

```sh
node examples/projects/portfolio.mjs adopt ../receiver/live ../receiver/connections.json --from ../receiver/Outbox --sha256 HASH --publisher FINGERPRINT --port 4350
```

Adoption checks both values, signatures and all eleven releases against the local templates. Stop on any mismatch. The recipient uses local adapter code and wraps the signed design in `recipient/company` at node `projects`. Its own `Outbox` preserves the original transfer.

## Review the installation and deploy

To compare the installation with the proposal and check deliveries later, first prepare the expected account names and repository IDs in [Portfolio Audit](../examples/portfolio-audit/README.md). Record the proposal before approval. Capture local records after stopping services and before disconnecting any resource.

Inspect `policy.json` for the expected releases and connection pins, `worker/policy.json` for each URL, token path and adapter, and `hub.json` for roles and routes. Compare the two sets of CI rules.

- In `worker/check/rule.json`, check the reader's `context` and `creator` for each path such as `projects/billing/check`.
- In `worker/issues/rule.json`, find the full tracker path, for example `projects/billing/desk/tracker`, under `rules`. Verify the same `context` and `creator` plus the project code (`project`) and repository URL (`destination`). A separate inventory digest covers all of `worker/issues/`, including the rules and `checked-issues.mjs`.

Start the installation you reviewed. For the issuer, run

```sh
node bin/orgkit.js team ../private/live
```

For the recipient, run

```sh
node bin/orgkit.js team ../receiver/live
```

1. Open the printed Hub address, normally `http://127.0.0.1:4344` or `http://127.0.0.1:4350` for the receiver above. Keep the generated tokens private. In separate sessions enter the respective `ORGKIT_PLANNER` and `ORGKIT_OPERATOR` values under **Access token → Continue → portfolio**.
2. As planner, choose **Propose → Submit proposal**. As operator, open **Operations → Proposals**. Expect four resources per team. Under `projects/billing/`, verify that `repo`, `check` and `desk/tracker` use the Billing repository and `desk/team` uses its room. Check every team before choosing **Approve deployment**.
3. Under **Actions**, select `projects/billing · head.current` and `projects/billing · result.current` in turn. Use **Invoke action** with `{}`. Compare the stored project, full commit, context, creator and state with Gitea. After CI updates, choose **Revisions → Reconcile now**. Only the first verified `success` for the commit and rule requests a ticket. A changed head or status leaves waiting requests in place. Reject stale requests.

## Approve the two writes separately

1. Under **Deliveries**, inspect `projects/billing/review` targeting `projects/billing/desk.queue.open`. Check the repository URL, project and full commit. Choose **approve → Back to deliveries → Process due deliveries**. This can process up to 20 due requests across teams, including those outside the current view. Confirm the issue in Gitea and in **Actions** using `projects/billing · queue.recent` with `{}`.
2. Choose **Revisions → Reconcile now**. In **Deliveries**, open `projects/billing/notify` targeting `projects/billing/desk.channel.post`. Check the room URL and exact message, including project, issue number and commit. Approve and process it separately. Confirm the message in Matrix and with `projects/billing · channel.recent`. Choosing **reject** leaves the issue intact.

Reconciliation and dispatch are manual by default. The operator can approve deliveries. Direct writes are disabled. The agent can only read the four stored results per team.

### If an approved ticket fails

Shortly before the first issue POST, `worker/issues/checked-issues.mjs` uses only the issue account to fetch the default branch head and verify `success` again for the approved commit, context and creator. Each read has a two-second timeout. The regular reader keeps its separate token. The portfolio pins a separate rule and project code for every team. [New single-project installations with CI](commit-status.md#before-the-first-issue-write) also recheck before creation, with a planner-selected project code.

The reads and POST cannot be atomic. Keep checking the live commit and CI result before approval.

- **Before a creation attempt**, a mismatched head or unverifiable success stops the delivery without a POST. In **Deliveries**, choose **reject** for a superseded request. If the same commit is current again and its check passes, review the request and choose **retry → Back to deliveries → Process due deliveries**.
- **After the worker records a creation attempt**, a retry for that delivery can only confirm an existing issue. It never repeats the POST, even if the response was lost. Check Gitea for the matching commit and `orgkit-delivery-` marker followed by the **Delivery ID**. The attempt count in Studio includes failed checks, so it cannot tell you whether Gitea received a POST.

### Operating limits

Before changing a repository or room, check **Delivery impact**. The Hub refuses a stale teardown proposal if someone has since approved an affected ticket or notice. [Project protection](deliveries.md#review-a-workflow-change) can additionally block retirement until the work is resolved.

The launcher runs all services under one OS account, so separate tokens alone provide no host isolation. Protect local files and restrict worker network access. Review [connection changes](connections.md), [delivery recovery](deliveries.md) and [service isolation](hub.md) before changing a live target. Removing resources leaves external issues and messages in place.

## Reproduce the checks

`node --test tests/checked-issues.test.js` covers stale commits, mismatched rules and lost or failed POST responses.

`node --test tests/project-destinations.test.js` runs the [two-team trial](../qualification/project-destinations.mjs) with local HTTP fixtures. Billing's CI status changes from `success` to `failure` between approval and first dispatch. No issue is created until CI recovers and the operator retries. Changing a room after approval also blocks delivery. Stock stays pending and gets its own ticket and notice after success.

With Python 3.12 and Linux Docker, `python qualification/projects.py` also verifies the results directly in disposable Gitea and Synapse instances after teardown. The trials simulate the operator roles under one administrator.
