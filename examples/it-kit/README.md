# Engineering and software inventory

## Try the IT workspace

From the extracted OrgKit runtime, use Node.js 22.13 or newer and Git on your PATH. In a source checkout, first run `npm ci --ignore-scripts` and `npm run build`.

```sh
node examples/it-kit/studio.mjs --example
```

Open [Studio](http://127.0.0.1:4381) and the private `demo-access.txt` file whose path appears in the terminal. Use disposable data only. This exercise runs the bundled native adapters as your OS user. All services bind to loopback. Git, a SQLite issue tracker and a private team log run locally. A local HTTP fixture simulates Gitea and Nextcloud versions. No account or network connection to those products is needed.

1. Paste the **Operator** token, choose **it**, and open **Workspace operations → Actions**. Invoke `engineering · queue.recent` with `{}`. Compare the first ticket's commit with the message returned by `engineering · channel.recent`. The launcher made both delivery decisions in this disposable workspace.
2. To make your own decisions, sign out and choose **project** with the Operator token. Open the same URL in a second tab using the **Planner** token and select **project** there too. This project has its own empty ticket and message stores.
3. As Planner choose **Propose → Submit proposal**. As Operator open **Workspace operations → Proposals** and review the three resources before choosing **Approve deployment**.
4. Open **Deliveries**, check the Git revision, approve `review`, refresh activity and choose **Process due deliveries**. Use **Revisions → Reconcile now**. Then inspect and decide on the separate `notify` delivery. After approval, refresh and process again. Look up `tracker · queue.recent` and `team · channel.recent` in **Actions** to compare the receipts.

Use **Ctrl+C** for normal shutdown. The launcher removes its temporary project, keys, login file and records. An abrupt process termination can leave the private directory behind. Start a new session after 24 hours when the generated listings expire. Each session signs eight sample listings under one operator, including three offline mirrors. The example uses its own generated fingerprints. A real operator must verify publisher keys independently.

Omit `--example` to start with every deployment empty. Choose `--port 4500` to change the first of three consecutive ports. The fixture uses an additional ephemeral port. For an automated check, run `node examples/it-kit/studio.mjs --check`. It reads both records back, checks access denials and health, disconnects all five resources, and prints counts without creating a login file. This check uses HTTP and the Hub API. It does not automate a browser.

## Test recovery in a full source checkout

Use Node.js 22.13 or newer, npm and Git.

```sh
npm ci
node examples/it-kit/try.mjs
```

To use an extracted copy of this kit with the [1.2.0 source archive](https://github.com/JanWein/OrgKit/releases/tag/v1.2.0), run `npm ci` in that archive. Pass its extracted directory to `node try.mjs /path/to/orgkit-1.2.0` from the kit. Use a trusted full source tree. The script imports the project launcher, test harness and generator from that tree. It runs native code under your account and cannot isolate a malicious checkout. The script does not read settings from your projects.

## Follow one Git revision

1. The exercise creates a temporary repository with a single commit. It generates disposable signing keys and starts a registry, Hub and worker on dynamic loopback ports. There are four visible publisher namespaces under one operator.
2. The two example OpenAPI mappings convert two different response fields to `inventory/version@1.0.0`. The test generates, signs, stages and installs the two reader bundles locally. An HTTP fixture supplies simulated versions for both services. No user credentials are involved.
3. [Tool inventory](tools.json) exports the two versions. [Engineering](engineering.json) combines this blueprint with `forge/engineering`. That blueprint contains Git and the nested review desk. The resulting design has five components. The script prepares exact dependency selections and deploys a reviewed proposal with separate test credentials.
4. Two simulated operator decisions let the SQLite tracker record a ticket and the local channel record a message. The agent can read these records and gets a denial on each decision. No messages leave the computer.
5. The fixture returns HTTP 503 for Nextcloud. Only `inventory/cloud` should fail its health check. After a successful response with a changed version, the exercise reapplies the same blueprint and checks for one ticket and one message containing the original Git revision. It tears down five resources and cleans up its own temporary directory.

Success prints `"systems": 5`, `"tickets": 1`, the exact message in `teamLog` and `"removed": 5`. Failed assertions exit with an error. In 1.3.0 the optional [requirements](requirements.json) select two distinct ports from one inventory blueprint. The standalone 1.2.0 runtime skips this extra planner check and reports `"sourceSelectionTested": false`. Both versions use the explicit blueprints for deployment.

The two inventory results are informational. They have no authority over the review or delivery rules. To connect actual services, consult [IT projects](https://github.com/JanWein/OrgKit/blob/v1.2.0/docs/projects.md) and [the OpenAPI adapter guide](https://github.com/JanWein/OrgKit/blob/v1.2.0/docs/openapi.md). Use individually reviewed permissions and human decisions in real projects. The automated test driver only exercises disposable local services.
