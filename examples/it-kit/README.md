# Engineering and software inventory

From the checkout on the development branch, with Node.js 22.13 or newer, npm and Git installed, run the exercise once.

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

Success prints `"systems": 5`, `"tickets": 1`, the exact message in `teamLog` and `"removed": 5`. Failed assertions exit with an error. On the development branch the optional [requirements](requirements.json) select two distinct ports from one inventory blueprint. The standalone 1.2.0 runtime skips this extra planner check and reports `"sourceSelectionTested": false`. Both versions use the explicit blueprints for deployment.

The two inventory results are informational. They have no authority over the review or delivery rules. To connect actual services, consult [IT projects](https://github.com/JanWein/OrgKit/blob/v1.2.0/docs/projects.md) and [the OpenAPI adapter guide](https://github.com/JanWein/OrgKit/blob/v1.2.0/docs/openapi.md). Use individually reviewed permissions and human decisions in real projects. The automated test driver only exercises disposable local services.
