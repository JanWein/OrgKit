# Build a contribution outside the platform

You can [choose a role in the exchange trial](docs/exchange.md#participate-independently), implement a standard in a language of your choice or publish your own blueprint. The [interoperability report](.github/ISSUE_TEMPLATE/interoperability.yml) is optional. Do not share private configuration or keys.

You can distribute an OrgKit package without submitting a change here. A consumer chooses the publisher key, registry location and provider bindings. Each publisher can use its own repository, release cadence and license.

To implement an existing standard or replace a component, [create a Node.js or Python adapter](docs/adapter-starter.md) in Studio or the CLI. The [ticket exercise](examples/adapter-author/README.md) shows how to publish a compatible implementation with its own code, key and repository.

Already have a JSON read API? [Start with an OpenAPI mapping](docs/openapi.md) and generate a component, provider and reusable blueprint. Share [portable test vectors](docs/behavior.md) with other implementers.

For a working design, [prepare a release in Studio or the CLI](docs/sharing.md). The recipient keeps their own policy, keys, deployment lock and operator approvals.

Document which actions each workflow calls, which credentials the adapter needs and which services it contacts. A recipient can [review those rights before activation](docs/activation.md). If components share a provider, explain how each receives its own credentials and which grants apply to both.

## 1. Start a publisher

For a single contribution, [start from an existing verified release](docs/starter.md) or define a contract of your own. For a complete local example with signing keys and an approved demonstration adapter, follow the commands below.

Run them from the [extracted runtime](START.md) or from an OrgKit checkout after `npm ci`. Use a fresh private directory on local storage. All examples below use `../my-publisher`.

```sh
node bin/orgkit.js create acme/notice ../my-publisher
node bin/orgkit.js fingerprint ../my-publisher/keys/acme.pub
node bin/orgkit.js check ../my-publisher/capability.json
node bin/orgkit.js check ../my-publisher/component.json
node bin/orgkit.js check ../my-publisher/blueprint.json
node bin/orgkit.js apply ../my-publisher/blueprint.json --policy ../my-publisher/policy.json
```

Inspect the files the generator wrote.

| File | Purpose |
| --- | --- |
| `capability.json` | Defines `acme/notice-value@1.0.0` as a nonempty string. |
| `component.json` | Declares the message input, its default, an adapter ID and the typed output. |
| `adapter.mjs` | Implements reconciliation, health and decommissioning as a standalone process. |
| `blueprint.json` | Instantiates the component and exports its value. |
| `registries/acme/` | Contains the public index and signed, content-addressed releases. |
| `keys/acme.pub` | Public Ed25519 verification key. Share its fingerprint through a separate trusted channel. |
| `keys/acme.key` | Private signing key. Keep it private and outside the served tree. |
| `policy.json` | Example operator decisions, relative to this project. The generator pins the local adapter for testing. |

Send the `fingerprint` value and registry address through a channel your consumers already trust. A consumer with a separately obtained copy of the public key can run the same command and [compare the result before accepting a listing](docs/market.md). The `hash` command measures raw file bytes, which change with PEM line endings.

Commit the generated `.gitattributes` and `.gitignore`. To preserve signed bytes in an older starter, add `registries/** -text` and `/adapter.mjs -text` on separate lines in its `.gitattributes`. Start from known good files, then check the signed registry and adapter against the existing lock in a fresh checkout. Check staged files individually before sharing. Ignore rules have no effect on files already tracked.

Use `node bin/orgkit.js studio ../my-publisher/blueprint.json --policy ../my-publisher/policy.json --port 4320` after `npm run build` to edit the new project visually.

## 2. Issue a compatible update

Edit `component.json`. Change `version` to `1.1.0` and change `inputs.properties.message.default` to `"Hello again"`. Leave the blueprint and the capability untouched.

```sh
node bin/orgkit.js publish ../my-publisher/component.json ../my-publisher/registries/acme --key ../my-publisher/keys/acme.key
node bin/orgkit.js plan ../my-publisher/blueprint.json --policy ../my-publisher/policy.json
node bin/orgkit.js apply ../my-publisher/blueprint.json --policy ../my-publisher/policy.json
```

The blueprint requests `acme/notice@^1.0.0`. The planner selects 1.1.0 and the export changes to `Hello again`. Attempting to republish that version fails. Keep earlier files available for consumers with locks.

For a new adapter behavior, modify `adapter.mjs`, test both releases, then run `node bin/orgkit.js hash ../my-publisher/adapter.mjs`. After reviewing the change, put the new digest in `providers["acme/notice"].sha256` in your test policy. Publish a new component version. Consumers review, install and pin the adapter separately. Use a new provider ID if incompatible releases need different executables side by side.

## 3. Consume the release from a second installation

Serve **only** `registries/acme/` on a static HTTPS host. A private endpoint can check a bearer token. For a local experiment run this in another terminal.

```sh
python -m http.server 8831 --bind 127.0.0.1 --directory ../my-publisher/registries/acme
```

The following example assumes the consumer has created its own directory, copied the verified public key to `acme.pub`, reviewed and installed `adapter.mjs`, and copied `blueprint.json` as a local entry point. Save a consumer-owned `policy.json` alongside them. Replace the digest placeholder with the result of hashing the installed adapter.

```json
{
  "sources": {
    "acme": {
      "location": "http://127.0.0.1:8831",
      "publicKey": "acme.pub"
    }
  },
  "providers": {
    "acme/notice": {
      "file": "adapter.mjs",
      "runner": "node",
      "sha256": "<64 lowercase hex characters>",
      "packages": ["acme/notice"]
    }
  }
}
```

Run `node bin/orgkit.js catalog --policy ../consumer/policy.json` from the platform repository, then plan and apply with the same option and `../consumer/blueprint.json`. To use the publisher in an existing workspace, merge the two entries into that workspace's policy and adjust relative paths. For an authenticated host, add `"tokenEnv": "ACME_REGISTRY_TOKEN"` to the source entry and set it in the parent environment.

Another developer can write a new blueprint with a node such as `"communications": {"use":"acme/notice-suite@^1.0.0"}`. It exposes `communications.value` like a leaf. The consumer does not need your private key or your source repository.

## 4. Distribute executable code separately

The starter pins a local file. To publish that file as a signed artifact and verify the full lifecycle, run

```sh
node bin/orgkit.js adapter acme/notice-runtime 1.0.0 ../my-publisher/adapter.mjs ../my-publisher/registries/acme --key ../my-publisher/keys/acme.key
node bin/orgkit.js fetch-adapter acme/notice-runtime@1.0.0 ../review.mjs --policy ../my-publisher/policy.json
node bin/orgkit.js verify ../my-publisher/blueprint.json --policy ../my-publisher/policy.json --state ../my-publisher/trial
```

The fetch command requires a new file and grants no permissions. Review the source and dependencies before selecting that file in a consumer's provider grant. The verification command uses the existing test policy and performs real teardown in a new state directory.

To offer remote publication, save a `registry.json` in a separate server directory containing a verified copy of `acme.pub`. For a loopback trial, set `ACME_WRITER` to an independently generated random credential of at least 24 characters in the registry and publisher environments.

```json
{
  "apiVersion":"orgkit/registry-v1",
  "port":8832,
  "storage":"store",
  "namespaces":{"acme":{"publicKey":"acme.pub","public":true,"writeTokenEnv":"ACME_WRITER"}}
}
```

Start `node bin/orgkit.js registry ../server/registry.json` with the appropriate path. From the publisher terminal try

```sh
node bin/orgkit.js publish ../my-publisher/capability.json http://127.0.0.1:8832/acme --key ../my-publisher/keys/acme.key --token-env ACME_WRITER
```

Repeat with the component and blueprint. The `adapter` command accepts the same destination URL and token option. To require authenticated reads, replace `"public":true` with `"readTokenEnv":"ACME_READER"` and configure the consumer's matching token variable. For shared access use [TLS and separate services](docs/hub.md). See the [complete distribution test](tests/distribution.test.js).

## 5. Design for reuse

Publish [portable behavior vectors](docs/behavior.md) alongside structural schemas. Operators can run the same cases against each implementation, including outputs, explicitly permitted reads and events. Keep evidence signing separate from the machine that runs third-party software.

For recipients who have yet to install your adapter, supply the harness, public synthetic fixtures and a mapping from provider names to exact signed Adapter releases. Arrange a [separate review](docs/behavior.md#releases-v1). A recipient chooses the publisher and reviewer keys locally. The [Python reader](examples/interop/README.md#verify-a-reviewers-endorsement) can check an endorsement offline against a previously approved statement.

Run [the checklist](docs/plan-checks.md) on your design before sharing it. Publish a [workflow-free test blueprint](docs/harnesses.md#share-a-test-blueprint) with the relevant ports exported. Explain how to obtain each test value and try `find-harnesses` in a grant-free recipient catalog. Keep the choice of trusted reviewers and statement digests with the recipient.

If your test covers only one output, try [combining it](docs/combine-checks.md) with another publisher’s test. Document the extra providers your test needs. Use a reviewer key separate from every publisher key in both the deployment and the selected tests, including their helpers.

To support [blueprint installation](docs/install-blueprint.md), provide a reviewed harness export for every port of each component release. A contribution mentioned as a dependency in someone else's test still needs its own observation. Document which components can share the same provider and which require separate privileges.

Need a contract or a component from someone else's registry? [Build a local authoring catalog](docs/authoring.md) with `intake --catalog-only`. Use the same signed releases with the adapter starter and Studio. A reusable blueprint can leave an input for the parent project with `design --part`. [Deutsche Anleitung](docs/bausteine.md).

Implementing an existing contract a second way? [Test both implementations](docs/shared-tests.md) with the same signed cases. Use a separate signed Blueprint for your wiring and a separate statement for your release. [Deutsch](docs/gemeinsame-tests.md).

Can you test an existing capability? [Contribute a signed test Blueprint](docs/signed-suites.md) with read examples, expected events and synthetic inputs. Consumers can verify your test release separately and keep the original contract bytes. [Deutsche Anleitung](docs/signierte-tests.md).

Publishing a blueprint across several registries? Publish detailed signed listings for each selected namespace and share the root reference, intended provider mappings and any pinned dependency requirements. Recipients can [review your blueprint across indexes](docs/intake.md) with their own trust configuration. They should obtain publisher fingerprints separately. Keep service addresses, credentials and execution grants in operator-controlled files.

* Define one small business contract before designing product-specific settings. Specify units, cardinality, ownership of IDs, missing values and side effects in the contract description or linked metadata.
* Use an existing capability if its semantics match. To extend a package, wrap it in a blueprint, add sibling integrations, and re-export the public ports. See [Outreach kit](examples/packages/north/outreach-1.0.0.json) and its [parent](examples/enterprise.json).
* Add a new component type by declaring its own provider identifier. See the [provider protocol](docs/providers.md). Never require a new hard-coded switch in core or Studio.
* Use `keygen <prefix>` to start another publisher. Validate with `check`, publish to a directory, then run `plan` on a consumer graph. Shape validation alone cannot verify remote compatibility or actual provider behavior.
* Include positive and negative fixtures. Exercise apply twice, inspect health, test a version transition, swap a compatible implementation, verify action permission denial and destroy twice. The [external Python test](tests/ecosystem.test.js) covers this boundary with independently served packages.

## Contribute to OrgKit itself

Keep package-specific logic under `examples/` or in your own repository. For a protocol change, supply a failing conformance case, a backwards compatibility or migration plan, a schema change where relevant and an update to the specification. Run `npm test` and `npm run test:ui`. Format changed source files with the pinned Prettier in this project. Exclude signing keys, real records, registry credentials and local state from patches. Report security issues privately to the operator or maintainer of the affected installation and omit live credentials from reports.

## Exchange with another publisher

Publish a [signed listing](docs/market.md#publisher) to advertise your capability definitions, components, blueprints and adapters. Anyone can operate an [independent index](docs/market.md#index-operator). Review the [decision and alternatives](docs/decisions/0001-independent-indexes.md) before proposing a change to the protocol.

Follow the [profile and bundle tutorial](docs/preview.md#compare-publishers) to describe an offer, verify an independent key and stage code for review. Include expected action results, supported versions and migration limits. The [independent trial](docs/preview.md#independent-trial) describes how to record interoperability without sharing keys or customer records.

## Describe a component layer

Studio reads an optional `metadata` entry such as `{"orgkit.layers":["Storage","Agent tools"]}` on components and blueprints. Choose short labels relevant to your users. It shows up to eight nonempty strings of up to 48 characters each. Labels are searchable presentation hints. They grant no authority and do not participate in port matching. The [project pack](docs/projects.md) and [company pack](docs/office.md) show how to implement a source, operation, workflow, department and enterprise in independent packages.
