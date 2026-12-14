# Run OrgKit with a team

## Try a reviewed deployment

From a clean source checkout, run `npm ci` and `npm run team`. The launcher creates `.orgkit/team/` and listens on IPv4 loopback. Keep the printed demo tokens in your own terminal. For each missing credential the launcher generates a new one on startup. It leaves existing files and configured environment variables alone.

1. Open [Hub](http://127.0.0.1:4320), paste the planner token and select **sales**. Set **Audience filter → Lifecycle stage** to **Lead**. Choose **Propose** and **Submit proposal**.
2. Open Hub in another tab, sign in with the operator token and select **sales**. Under **Workspace operations → Proposals**, review the four resources, configuration and release pins within five minutes. Choose **Approve deployment**.
3. Under **Events**, inspect the export. Under **Actions**, invoke **export · file.summary** with `{}`. Expect two rows. Inspect **Audit** and **Revisions**. The planner cannot approve the deployment.
4. Sign in with the agent token. It can propose a blueprint, check health and invoke the export summary. It cannot deploy or search the underlying contacts.

![Reviewing a proposed change to four resources in Hub](hub.png)

Hub keeps bearer credentials in browser memory. Reload to sign in again. The standalone Studio at port 4317 is a separate, unauthenticated development application.

## Draft an adapter

When `workspace.canDraftAdapter` is true, the project accepts `POST /v1/projects/{id}/draftadapter`. Supply the bearer token and JSON containing exactly `name` (a new publisher/name), `language` (`node` or `python`), `from` (an exact Component or Capability reference), `sha256` and `signer` (the two lowercase hex digests from the verified catalog record). The endpoint requires both `plan` and `catalog`. Hub audits the request digest and result. Standalone Studio uses `POST /api/draftadapter` with same-origin JSON.

Both return these fields plus `files`, a map of ten relative paths to UTF-8 strings. The [adapter starter](adapter-starter.md) resolves against the current catalog. Recheck the selected ports against the caller's view before saving. Use only the documented filenames. A stale digest or signer requires a fresh review. Drafting writes no project files, changes no deployment or permissions and executes no adapter.

## Split the services

Run `npm run build` once. Generate a **fresh** installation with `node bin/orgkit.js init-stack ../orgkit-lab`. The example creates the following configuration files, publisher fixtures and a root blueprint. File paths in configuration resolve relative to the containing file.

| Service                                  | Config          | Default demo port | Environment variable names                                                            |
| ---------------------------------------- | --------------- | ----------------- | ------------------------------------------------------------------------------------- |
| [Registry](../spec/registry.schema.json) | `registry.json` | 4322              | `ORGKIT_READER` for private reads of north                                            |
| [Worker](../spec/worker.schema.json)     | `worker.json`   | 4321              | `ORGKIT_WORKER` maps the Hub to a worker client                                       |
| [Hub](../spec/hub.schema.json)           | `hub.json`      | 4320              | `ORGKIT_READER`, `ORGKIT_WORKER`, `ORGKIT_OPERATOR`, `ORGKIT_PLANNER`, `ORGKIT_AGENT` |

Inject a distinct random value for each name through your secret manager. A service credential must have at least 24 characters with no whitespace. Share the same value only between the intended client and server. In separate terminals with those variables set, start the services in order.

```sh
node bin/orgkit.js registry ../orgkit-lab/registry.json
node bin/orgkit.js worker ../orgkit-lab/worker.json
node bin/orgkit.js hub ../orgkit-lab/hub.json
```

The generated registry is read-only. See the [publisher tutorial](../CONTRIBUTING.md) to enable authenticated writes. The worker verifies its own local copy of the signed catalog and installed adapters. The Hub reads the served catalog. Keep approved releases available to both. The generated developer layout puts signing material near the services. **Before distributing the installation**, move signing keys to separate offline storage. Give each service a dedicated OS account, its own writable storage and read-only access to just the config, public keys and artifacts it needs. Never copy the entire generated directory to every host.

For OAuth-based service access, see [renewable worker credentials](workload-identity.md). The development profile binds each Hub grant to a named worker client and supports externally refreshed access tokens and local revocation checks.

When components sharing a provider need different credentials or paths, configure [per-resource connections](connections.md) before first deployment. For a remote worker, generate the connection pins from its local policy and copy them into the Hub grant. [Try the three-repository exercise](connections.md#inspect-the-upgrade-in-studio) to review separate Git checkouts and ticket decisions in Studio.

For a network listener set `host`, `port` and `"tls":{"cert":"server-chain.pem","key":"server.key"}`. Use service certificates trusted by the clients. In the Hub's policy update each registry location to `https://registry.example.org/<namespace>` and each remote grant to `https://worker.example.org/v1/execute` **before** the first deploy. Restrict worker access to the Hub and expose only needed registry paths. An alternative is an HTTPS reverse proxy on the same host as a loopback service. Apply request, concurrency and rate limits at the network boundary. Protect logs from bearer tokens and request bodies.

The [Dockerfile](../Dockerfile) provides the CLI and built Studio as a non-root image. Run `docker build -t orgkit:local .`. To exercise the local workflow without persistent storage or networking, use the [container smoke test](../.github/workflows/verify.yml). For services, mount read-only config, certificates and artifacts separately from writable state under `/data`. A container loopback port cannot be reached through ordinary port publishing. Configure the TLS listener for the container network. Give native workers separate trust domains.

## Identity and authorization

Each entry in `identities` maps an account to its per-project grants. Use a unique `tokenEnv` or a `subject` plus `clientId` matched against a signed OAuth access token. For the latter, configure the Hub's top-level verifier, for example

```json
{
  "jwt": {
    "issuer": "https://id.example.org/",
    "audience": "https://hub.example.org",
    "jwks": "https://id.example.org/keys",
    "algorithm": "RS256"
  },
  "identities": {
    "designer": {
      "subject": "person-17",
      "clientId": "portal",
      "projects": { "sales": { "permissions": ["catalog", "plan"] } }
    }
  }
}
```

Merge this fragment into a generated configuration. Obtain tokens from your identity provider. The verifier accepts a local public JWKS file or an HTTPS JWKS URL. It checks a single configured algorithm (RS256, ES256 or EdDSA), issuer, audience, type `at+jwt`, signature, expiry, issue time, maximum age of one hour, subject, client ID and presence of `jti`. This follows the [JWT access token profile](https://www.rfc-editor.org/rfc/rfc9068.html) and [JWT validation guidance](https://www.rfc-editor.org/rfc/rfc8725.html). Local grants determine authority. A token identifier alone provides no replay prevention. Restart the service after changing identity mappings or static credentials. Use short-lived tokens and revoke compromised credentials upstream.

Each project selects `root` and `policy`. The default allows remote and Wasm providers only. Setting `trustedLocal: true` also allows privileged native processes under the Hub's OS account. Set `dualControl: true` to require a proposed change and a different approving identity for every deployment including destruction. Give two separate principals the required permissions. In particular a destroy proposer needs `plan` and `destroy`, and the approver needs `deploy` and `destroy`. Keep the operator policy outside project authors' write access.

## HTTP and CLI

Send `Authorization: Bearer <access-token>`. Use `GET /v1/projects` for the caller's grants. All other paths have the form `/v1/projects/{project}/{operation}`. Use POST with an `application/json` object on any project route. Read routes marked GET also accept a bodyless GET. Successful responses are JSON. Errors have an `error` string. Authentication failures return 401, missing route permissions 403, unknown routes 404 and invalid operations or failed checks generally 400.

| Operation                                  | Required grant               | Request or result                                                                                                                                                                                                                                                                                  |
| ------------------------------------------ | ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `workspace` GET                            | catalog                      | Root, inputs, verified descriptors, current revision and grants. Includes project configuration.                                                                                                                                                                                                   |
| `check`                                    | plan                         | `{"root":…}` checks blueprint shape.                                                                                                                                                                                                                                                               |
| [`design`](design.md#use-studio-or-an-api) | catalog and plan             | POST exactly `{"root":…}` to review nested packages, ports and workflows without provider grants. Returns a manifest and signing digest. Creates no deployment proposal.                                                                                                                           |
| [`reviewupdate`](updates.md#client-contract) | catalog and plan | POST `{"root":…, "updates":…}`. With `canPinUpdate` add `"pin": true` for a pinned handoff. The authoring response creates no deployment proposal. |
| `plan`                                     | plan                         | Supply `root`, optional `inputs` and optional `lock`. With history access, select `{"revision":1}` or [review an interrupted apply](recovery.md#use-the-hub-api-or-cli) with `{"recovery":"ID"}`. Use `{"destroy":true}` with destroy access for teardown. Add `"propose":true` to share a review. |
| `proposals` GET, `reject`                  | deploy                       | Read pending shared proposals or reject one with `{"review":"…"}`.                                                                                                                                                                                                                                 |
| `apply`                                    | deploy                       | Submit the returned `review`. Removal also requires `prune` permission and `"prune":true`. Full teardown requires destroy permission and `"confirm":"sales"` for project sales.                                                                                                                    |
| `status` GET, `history` GET, `metrics` GET | same as route                | Resource health, last 100 revision summaries with any pause reason and recovery summary, or aggregate operation counts and durations.                                                                                                                                                              |
| `audit` GET, `events` GET                  | same as route                | POST `{"after":0}` and continue from `cursor` for up to 100 items per page.                                                                                                                                                                                                                        |
| `reconcile`                                | reconcile                    | POST `{}` to reapply current locked configuration.                                                                                                                                                                                                                                                 |
| `actions` GET, `invoke`                    | specific actions             | List allowed actions or submit `{"id":"export","port":"file","action":"summary","input":{}}`. Requires both `actions:["export.file.summary"]` in account grants and a corresponding provider grant.                                                                                                |
| `discover`                                 | catalog                      | POST `{"profiles":[...],"query":"contacts"}`. Checks user-supplied signed profiles without changing policy or fetching external content.                                                                                                                                                           |
| `deliveries` GET                           | deliveries and target action | Inspect up to 100 authorized jobs, with waiting decisions first.                                                                                                                                                                                                                                   |
| `deliverypage`                             | deliveries and target action | POST `{}` or `{"status":"checking"}`. Returns `items` and `next`. Continue with the same filter and `before` set to that cursor until `next` is null.                                                                                                                                              |
| `decide`                                   | deliveries and target action | POST `{"id":"…","decision":"approve"}`. Other decisions are `reject` and `retry`.                                                                                                                                                                                                                  |
| `dispatch`                                 | deliveries and target action | POST `{}` to run up to 20 due jobs. Scheduled processing uses project route grants.                                                                                                                                                                                                                |

See [delivery states and upgrades](deliveries.md) for withdrawing approvals, delays, account changes, older jobs and recovery after a failed dispatch.

When `GET /v1/projects` advertises `canReviewDeliveries: true`, plans and proposals can show [outstanding work on changing routes](spec.md#delivery-impact). This flag indicates server support. The reader needs both `deliveries` and each target action to see the corresponding counts. A planner can create a proposal without seeing them. The MCP bridge omits these additional review fields.

New `init-stack` and `team` examples enable `"protectDeliveries": true` on the generated `sales` project. For an existing installation, set this boolean inside the appropriate `projects` entry in `hub.json` and restart Hub. This applies to every operator and client. [Try the change in Studio](deliveries.md#review-a-workflow-change).

### Design a blueprint in Studio

`workspace.canDesign` indicates that the caller has both `catalog` and `plan`. For a project with these permissions, no provider grants, no prior revision and no pause, the Hub also returns `authoring: true`. Studio shows **Design only**, skips automatic deployment planning and offers **Prepare design → Review design**. The project menu's **Prepare release** still defaults to **Deployment plan**. Selecting **Design only** there requests an explicit [catalog review](design.md#use-studio-or-an-api). Its signing digest cannot authorize `apply`.

When the workspace advertises `canPlanChecks: true`, Studio requests `includeChecks: true` in the same design call. This adds a [static checklist](spec.md#behavior-checklist). The Hub never receives the operator's proof file paths through this option. With `canFindHarnesses: true`, send `harnessOffset: 0` alongside `includeChecks: true` for [matching test blueprints](spec.md#signed-test-blueprints). The same design permissions apply.

Studio can [assign several of those tests](combine-checks.md) using the returned mappings. The selection stays in the browser. The operator runs `prepare-checks` and `combine-checks` against local files. The Hub does not read or sign these files.

### Call the Hub from the CLI

With the relevant access token in `ORGKIT_TOKEN`, try

```sh
node bin/orgkit.js api projects --url http://127.0.0.1:4320 --project sales
node bin/orgkit.js api status --url http://127.0.0.1:4320 --project sales
```

Pass a JSON filename after the operation to send POST. For JavaScript, the locally installed package exports `client` from `orgkit/client`. See the [three-process test](../tests/stack.test.js) for the full review and execution cycle.

## Agent access

Configure an [MCP stdio client](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports) to launch this command with an absolute path to the CLI. Supply only the scoped agent credential through `ORGKIT_TOKEN` in the subprocess environment.

```sh
node bin/orgkit.js mcp --url http://127.0.0.1:4320 --project sales
```

The bridge advertises [tools](https://modelcontextprotocol.io/specification/2025-11-25/server/tools) according to grants. These can include catalog search, planning, proposing, status, events and read-only actions. It checks the current tool list again before each invocation. There is no deploy, destroy, delivery approval or arbitrary command tool. Treat all package text, events and action results as untrusted input. Restrict the credential itself and require user approval in the client before side effects.

When `GET /v1/projects` advertises `canReviewUpdate: true`, [`orgkit_review_update`](updates.md#client-contract) accepts the same request as `reviewupdate` with both `catalog` and `plan`. It returns structural differences. If `canPinUpdate` is also true, `pin: true` adds the count `pinnedDependencies`. Review digests, signing keys and package hashes stay outside the tool result. Operators can match a pinned blueprint to the `blueprintSha256` shown on the deployment plan and proposal using [the full clients](updates.md#hand-a-pinned-blueprint-to-an-operator).

When `GET /v1/projects` advertises `canDesign: true`, an identity with `catalog` and `plan` can use the read-only [`orgkit_design`](design.md#use-studio-or-an-api) tool to inspect a draft's parameters, resources, bindings and workflows. The manifest and signing digest stay outside the tool response. With `canPlanChecks: true`, the tool also accepts `includeChecks: true` to list static requirements. This view omits fixture names and suite digests, and cannot verify evidence.

With `history`, the read-only `orgkit_recovery` tool accepts no arguments and returns `paused`, `latestRevision` and the recovery summary or `null`. Use the [Hub recovery procedure](recovery.md) to review and authorize an interrupted deployment.

An action requires an explicit provider `readOnly` grant to qualify for MCP. A contract declaring `effect: "write"` always excludes it. Direct Hub writes require both the `write` permission and `confirm` set to the exact action path in the invocation body. A client with those rights can supply the confirmation itself. Give agents a separate identity. Use [reviewed deliveries](preview.md#approve-one-delivery) to approve individual event payloads.

## Project health and workload

Open **Workspace operations → Metrics** or call `GET /v1/projects/{project}/metrics` with the `metrics` permission. The response includes the current `revision`, whether reconciliation is `paused`, persisted operation aggregates, and delivery counts grouped by status. A missing status means zero. Counts cover the project. Job details require separate action and delivery permissions.

Each project serializes worker operations. At most 64 can be running or queued together. A full queue rejects more work. For a rejected write, check the last audit entry and current state before retrying. The `queue` fields reset on Hub restart. `depth` includes active work, `peak` is the maximum depth, `completed` counts finished requests through this queue and `waitMs` sums time spent waiting by requests that have started. Check failed jobs and paused projects first, then compare queue growth with operation durations. See the [workload test](../qualification/load.mjs).

![Studio project activity and delivery status](operations.png)

## Reconciliation and recovery

Reviews expire in five minutes, are consumed on execution and disappear on restart. The server checks revision, policy, plan and affected outstanding deliveries again. A successful apply persists root, inputs and release lock as a new SQLite revision. Reapplying an older revision restores desired configuration. Data migration or backup restoration remains the operator's responsibility.

An optional `reconcileSeconds` between 5 and 86400 schedules locked reapplication with backoff after failures. It never approves pruning or upgrades. For a paused deployment, open **Workspace operations → Revisions** and follow [interrupted deployment recovery](recovery.md). The saved attempt survives a restart and requires fresh review. Check `history`, `metrics` and `status` before retrying.

Use one Hub writer per storage directory. Back up the stopped Hub's entire storage including `control.sqlite`, deployment state and event databases, plus corresponding worker storage, keys, artifacts and external data. Restore a consistent set in an isolated environment and inspect health before reconnecting. Audit entries cover proposals, rejections, execution, reconciliation, invocation and route permission denials. Reads and every validation failure are not individually audited. The server verifies each returned page's hash chain. Keep an independent record of chain heads for comparison. An administrator with storage access can rewrite history. Plan retention, capacity and backups for growing event and audit tables.

## Client transport behavior

The Node client retries a GET once if its connection resets, breaks or closes before the response headers arrive. It uses the original deadline. HTTP errors, partial response bodies and POST requests receive no automatic application retry. After an interrupted write, inspect the audit trail and target state before authorizing another attempt. The [disconnect test](../tests/http.test.js) covers this distinction. See [RFC 9110 on idempotent methods](https://www.rfc-editor.org/rfc/rfc9110.html#section-9.2.2).
