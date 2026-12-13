# Verification and release scope

Use `npm ci`, `npm test` and `npm run test:ui` on a clean checkout. [Prerequisites and example commands](../README.md) include the interpreter and browser requirements. The test runner creates temporary deployment directories. Network fixtures bind to loopback. No external publication, cloud credentials or live customer records are required.

| Goal | Reproducible evidence |
| --- | --- |
| 1. Publish a new component without a core patch | [CLI test](../tests/cli.test.js) runs the generator in a separate working directory, publishes a second component version and deploys a locked consumer. |
| 2. Introduce a new capability or integration | [Ecosystem test](../tests/ecosystem.test.js) creates a Python provider, a numeric metric contract and a counting component in a fresh namespace. It imports no platform SDK. |
| 3. Declare dependencies and compatible interfaces | The metric consumes another publisher's contacts. Its incompatible next release requires a different major version and fails planning. |
| 4. Discover, select, configure and connect | [Browser test](../tests/browser.js) edits a stage, adds a component, exercises undo and redo, disconnects a source, reconnects ports by dragging, exposes a new output and reloads the edited graph. It searches and adds a component on a narrow screen. |
| 5. Compose reusable blueprints | [Outreach kit](../examples/packages/north/outreach-1.0.0.json) connects two integrations to an external input. [Sales hub](../examples/packages/north/sales-hub-1.0.0.json) encapsulates a versioned database provider. |
| 6. Nest a blueprint inside a blueprint | [Enterprise](../examples/enterprise.json) wires the two packages together. The external publisher test nests a sales hub in a new company blueprint, then inserts that company into another organization. |
| 7. Deploy, connect and operate | [Operations tests](../tests/operations.test.js) verify actual SQLite data, CSV rows, generated drafts, action responses, health checks, missing-file repair, interrupted-run recovery and reverse teardown. |
| 8. Update independently | The registry fixture adds a new component minor release and a separate company patch. Locked output stays reproducible. Unlocked output changes from five contacts to three. A SQLite schema upgrade preserves an existing edit. |
| 9. Retrieve independent releases | Two HTTP paths in the test serve separate signed registries. One accepts anonymous reads, one requires a bearer token. A third publisher is a local directory. Wrong credentials fail and the token is absent from the provider environment. |
| 10. Identify and reject invalid or untrusted contributions | Negative cases cover corrupted blobs, forged signatures, wrong keys, namespace violations, overbroad transports, duplicate versions, changed executables, invalid settings, binding cycles, wrong outputs, stale plans, denied actions, concurrent application and cross-origin browser writes. |

## Additional release checks

| Area | Reproducible evidence |
| --- | --- |
| Independent distribution | [Publisher test](../tests/distribution.test.js) pushes signed releases to an authenticated registry and stages a verified executable before explicit authorization. |
| External systems and SDKs | [Developer tests](../tests/developer.test.js) detect an upstream change in a read-only HTTP directory and run Node and Python adapters through the same conformance cycle. |
| Execution | [Worker and Wasm tests](../tests/execution.test.js) check independent grants, scoped storage and restricted imports. [Three service processes](../tests/stack.test.js) run a complete deployment, event read, action, health check and teardown. |
| Team governance | [Hub tests](../tests/hub.test.js) cover signed OAuth access tokens, project separation, reviewer permissions, rejection, stale reviews, restoration, audit, metrics and repair after restart. The browser test covers planner and operator sessions. |
| Event consumption | [Event tests](../tests/events.test.js) reject malformed batches and exercise cursor pagination and source identity. |
| Agent integration | [MCP test](../tests/mcp.test.js) connects the official client over stdio, discovers tools, plans, proposes and exercises the allowed action. |
| Deployment evolution | [Evolution tests](../tests/evolution.test.js) check edits after nested renames, reversal, implementation swaps, protected storage, version selection, offline pins, key rotation and a schema-valid incorrect search. |
| Independent offers | [Federation test](../tests/federation.test.js) stages and runs two signed bundles from distinct loopback services. A third policy controls trust, release pins and revocation. |
| Delivery | [Workflow tests](../tests/workflows.test.js) exercise nested subscriptions, mapping, action denial, retries, rotation and duplicate suppression after a lost response. |
| Recovery | [Stack test](../tests/stack.test.js) restores two stores and checks live queries. The Hub test also promotes a standby on the same host. |
| Isolation | [Container test](../tests/container.js) runs a provider as a non-root user and checks interfaces and mounts on Linux in CI. |
| Distribution quality | [CI](../.github/workflows/verify.yml) checks generated schemas, tests the release on Linux, packs the CLI and runs a deployment inside a read-only container. |

The tests model independently maintained projects with separate keys and processes on one machine. They do not measure adoption by independent publishers, live SaaS tenant behavior, sustained production load, hostile multi-tenant isolation, high availability or disaster recovery. [Architecture decisions](architecture.md) describe those limits.

The [pilot protocol](preview.md#independent-trial) separates reproducible in-house results from independent validation. Run `npm run benchmark` for a short four-project measurement. No service level follows from that run.
