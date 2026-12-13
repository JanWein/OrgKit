# Contribute one package

Use `orgkit starter` when you own just one part of a design. A contract publisher can describe a value, a component author can implement it and a project team can compose the published component. Each can work in a separate repository. Use `orgkit create` for a self-contained demo with its own keys and provider policy.

| Start with | Supply in `--from` | Generated package |
| --- | --- | --- |
| `capability` | Omit the flag | A nonempty string contract to edit |
| `component` | Exact value-only Capability | A typed component and a stateless Node adapter |
| [`adapter`](adapter-starter.md) | Exact Capability or Component | An editable Node.js or Python project including action and event routing and verified contract definitions |
| `blueprint` | Exact Component or Blueprint with exported values | A wrapper with forwarded inputs, parent bindings and exported ports |

Each command requires a fresh directory with an existing parent. It writes one checked v1 manifest at version `1.0.0`, a README and Git settings. For a dependency, the command reads the catalog in `--policy`, verifies the release and records its SHA-256 and signing key fingerprint in the README. A range like `@^1.0.0` is rejected. Generation never publishes, creates keys, changes policy or runs adapter code.

## Try three local publishers

Run these commands from a checkout after `npm ci`. With the [portable runtime](../START.md), work in a separate private folder and substitute the full path to `bin/orgkit.js`. Use an unused `.orgkit/trial` directory and disposable keys. In a real exchange each publisher holds its own private key and the operator [reviews the publisher independently](market.md).

### 1. Describe the data

The contract in this trial is a short ticket summary. Keep the sample string schema for the first run. For your own package, edit `capability.json` before signing.

```sh
node bin/orgkit.js keygen .orgkit/trial/keys/contracts
node bin/orgkit.js starter capability contracts/summary .orgkit/trial/contract
node bin/orgkit.js check .orgkit/trial/contract/capability.json
node bin/orgkit.js publish .orgkit/trial/contract/capability.json .orgkit/trial/registries/contracts --key .orgkit/trial/keys/contracts.key
```

Save the following as `.orgkit/trial/policy.json`. Paths resolve beside the policy. Only the contract registry exists at this point.

```json
{
  "sources": {
    "contracts": { "location": "registries/contracts", "publicKey": "keys/contracts.pub" }
  },
  "providers": {}
}
```

### 2. Supply a local component

The example adapter returns the configured `value`. OrgKit validates the input and checks the output against the capability. Use synthetic values because the deployment can store them. The adapter has no network connection or persistent resources. Its health check tests only whether the local process responds.

```sh
node bin/orgkit.js starter component tools/fixture .orgkit/trial/component --policy .orgkit/trial/policy.json --from contracts/summary@1.0.0
node bin/orgkit.js check .orgkit/trial/component/component.json
node bin/orgkit.js keygen .orgkit/trial/keys/tools
node bin/orgkit.js publish .orgkit/trial/component/component.json .orgkit/trial/registries/tools --key .orgkit/trial/keys/tools.key
node bin/orgkit.js adapter tools/local 1.0.0 .orgkit/trial/component/adapter.mjs .orgkit/trial/registries/tools --key .orgkit/trial/keys/tools.key
```

Add `tools` to `sources`. The complete trial policy is now

```json
{
  "sources": {
    "contracts": { "location": "registries/contracts", "publicKey": "keys/contracts.pub" },
    "tools": { "location": "registries/tools", "publicKey": "keys/tools.pub" }
  },
  "providers": {}
}
```

The generator rejects capabilities with actions, including read actions, or events. Implement those operations explicitly with the [provider protocol](providers.md). For HTTP reads see the [OpenAPI generator](openapi.md). The component input adds one level around the capability value. If that would exceed the schema depth limit of ten, design a shallower input mapping in your own component.

### 3. Compose and test the project

```sh
node bin/orgkit.js starter blueprint projects/triage .orgkit/trial/project --policy .orgkit/trial/policy.json --from tools/fixture@1.0.0
node bin/orgkit.js check .orgkit/trial/project/blueprint.json
node bin/orgkit.js install tools/fixture@1.0.0 tools/local@1.0.0 .orgkit/trial/stage --policy .orgkit/trial/policy.json
```

Inspect `.orgkit/trial/stage/code/adapter.mjs`, the component, its contract and the printed release digests. The first install only stages code. To authorize this local trial, replace `INSTALL_DIGEST` with the reviewed `review` value.

```sh
node bin/orgkit.js install tools/fixture@1.0.0 tools/local@1.0.0 .orgkit/trial/stage --policy .orgkit/trial/policy.json --review INSTALL_DIGEST
```

Use the returned `output` path for `APPROVED_POLICY` below. The original policy still denies execution. Save `{"value":"Review ticket IT-17"}` as `.orgkit/trial/input.json`. The `verify` command executes the adapter, repeats the deployment, checks health and tears down its resources. Use a fresh state directory on every run.

```sh
node bin/orgkit.js verify .orgkit/trial/project/blueprint.json --policy APPROVED_POLICY --state .orgkit/trial/test --input .orgkit/trial/input.json
node bin/orgkit.js prepare .orgkit/trial/project/blueprint.json --policy APPROVED_POLICY --input .orgkit/trial/input.json --save .orgkit/trial/release.json
```

Inspect `release.json` and its pinned dependencies. Replace `RELEASE_DIGEST` with the `review` value from `prepare` to sign the project under its own namespace.

```sh
node bin/orgkit.js keygen .orgkit/trial/keys/projects
node bin/orgkit.js publish .orgkit/trial/release.json .orgkit/trial/registries/projects --key .orgkit/trial/keys/projects.key --review RELEASE_DIGEST
```

A consumer can now [enroll the project publisher and reuse the blueprint](sharing.md). The consumer still needs the contract and component registries and its own provider review.

## Adapt the wrapper

- The `source` node refers to one exact release. Every exported port keeps its original name and contract. The README records the source seen at generation. Use [`design`](design.md) to review and pin nested dependencies before installing adapters, or `prepare` to use a configured deployment plan.
- A `$input` reference must resolve during composition. Supply every input without a default, including those optional on the source. To make one optional again, add a suitable default or remove both the wrapper input and its mapping. Review copied defaults before publishing.
- If the source needs other capabilities, the wrapper forwards all slots through `$parent`. Use the wrapper as a child and bind those slots in a containing blueprint. Plan and test that containing root.
- A source needs a provided port. Remove one-time moves and transfers before reuse. Check nested workflows, grants and data flows with `plan` under the intended policy. Generating a wrapper checks the manifest shape only.
- For a new release, edit the draft and increment its version before signing. Already signed versions are immutable. Review contract changes using [compare-capabilities](evolution.md).
