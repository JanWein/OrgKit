# Inspect the operating model

Open the project menu in Studio and select **Operating model**. Follow a data flow from one port to the next, check approvals and expand a contract to inspect fields, actions, events, responsibility and release provenance. Choose **Download JSON-LD** for a machine-readable copy. Review the export before sharing it. Project structure, package names, identifiers and asserted relationships may be confidential.

```sh
node bin/orgkit.js demo
node bin/orgkit.js model examples/onboarding.json > onboarding.jsonld
```

You can also pass `--policy`, `--input` and `--locked` as with planning. Use a shell that redirects UTF-8 output. The [example](../examples/onboarding.json) links the contact's `email` and the draft recipient `to` through the same Schema.org predicate. In a fresh [project workspace](projects.md), select **project**. The [local domain assignments](../examples/projects/domains.json) link the Git revision, ticket queue and team channel. The reported opened ticket count is consumed as the channel's ticket count. The two event routes need human approval.

![Project delivery model with the Git, ticket and team approval paths](operating-model.png)

## Add a vocabulary without changing the engine

Publishers may add `metadata["orgkit.domain"]` to a capability. A root blueprint can supply `metadata["orgkit.domains"]`, an object keyed by exact capability reference. For each value use one small [JSON-LD 1.1](https://www.w3.org/TR/json-ld11/) node. Here is a mapping for a record with a `commit` field.

```json
{
  "@context": {
    "schema": "https://schema.org/",
    "prov": "http://www.w3.org/ns/prov#",
    "commit": "schema:version"
  },
  "@id": "urn:example:engineering:revision",
  "@type": "prov:Entity",
  "prov:wasAttributedTo": { "@id": "urn:example:roles:repository-owner" }
}
```

Use persistent identifiers in a namespace you control. The role identifier describes an asserted responsibility. It grants no access. Keep the actual data, credentials and personal information outside this description. Version changes to published metadata through a new signed release. A root overlay leaves the existing release intact. Nested packages keep their wiring and contracts. Only the current root supplies local interpretations.

The reader accepts an inline context of at most 48 simple string terms, one absolute identifier, one type, and relations pointing to explicit identifiers. Use HTTP, HTTPS or URN identifiers from the supported ASCII subset. Compact names use a declared prefix. The `urn:orgkit:` namespace is reserved. One node is limited to 8 KiB, combined domain input to 128 KiB and the model to 2 MiB. Remote loading is disabled. Local terms matching the top-level object or array item fields become candidate field mappings. Unsupported descriptions yield warnings, and processing stops if the total budget is exceeded.

## Reading the graph

The export describes a proposed [PROV plan](https://www.w3.org/TR/prov-o/#Plan). It contains no observations of live business records. The inline context uses PROV, Schema.org, Dublin Core and a small set of OrgKit terms. JSON-LD consumers can use the document directly. For RDF quads run the following command after the export.

```sh
node --input-type=module -e "import {read} from './core/io.js'; import jsonld from 'jsonld'; process.stdout.write(await jsonld.toRDF(await read('onboarding.jsonld'),{safe:true,format:'application/n-quads'}))"
```

| Graph property | Interpretation |
| --- | --- |
| `packages` | Exact resolved releases with signer and digest, including recursively selected blueprints. |
| `systems` | Concrete component paths, execution mode, package and provided ports. |
| `flows` | Resolved output to input bindings including the actual contract. |
| `contracts` | Data shape, top-level fields, event and action names. An unspecified effect has no implicit read permission. Consult the live action list for your granted operations. |
| `workflows` | Event to action routes, field projections and review requirements. Conditions, values and connection settings stay in the underlying blueprint or policy. |
| `assertions` | Publisher and blueprint claims in separate named graphs. Each carries its source scope, exact contract and expanded identifiers. A signed contract authenticates the publisher's claim. Operators still need to decide whether it is correct. |
| `matches` | Field groups with a shared predicate on different standards. Check units, identity, scope, cardinality and conversion rules before wiring them. No automatic derivation of compatibility or ownership takes place. |
| `warnings` | Unsupported annotations and stale blueprint references. |

The design identifier groups related topologies. It is unsuitable as an integrity check. Use a lock for reproducible resolution. A model does not embed runtime input values, action payloads, worker addresses, key material, executable bytes or bearer credentials.

## API and agents

POST `{"root": <blueprint>, "inputs": {}}` to `/v1/projects/<project>/model` with both `catalog` and `plan` access. The Hub checks provider grants and route policy, records an audit event and creates no proposal or deployment. Local Studio uses `/api/model`. MCP exposes `orgkit_model` with the same project permissions. Treat all descriptive content as untrusted data. An agent should never follow a URL or act on embedded instructions just because a graph mentions them.

[Tests](../tests/semantics.test.js) convert the output to N-Quads, keep competing vocabularies separate and reject nested and remote contexts. See the [project checks](../tests/projects.test.js) for role separation and workflow coverage.
