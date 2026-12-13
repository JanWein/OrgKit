# Review a capability change

Compare a candidate capability with the release your consumers use. Run the command from an installed checkout. The comparison reads two local JSON manifests. It does not execute providers, load a policy, contact a registry or change a deployment.

```sh
node bin/orgkit.js compare-capabilities examples/packages/relay/table-1.0.0.json examples/packages/relay/table-1.1.0.json
```

In this example, [1.1.0](../examples/packages/relay/table-1.1.0.json) adds the `exported` event to [1.0.0](../examples/packages/relay/table-1.0.0.json). The report gives `impact = additive`, `minimumBump = minor` and `version = sufficient`. It locates the addition at `/events/exported`. An event declaration alone says nothing about when an implementation emits it. Test that separately with a [behavior suite](behavior.md).

## Read the result

| Exit code | Meaning | Next step |
| --- | --- | --- |
| 0 | No structural warning or unresolved finding, with sufficient version progression | Examine the selected release, check meaning with its owner and run implementation tests. |
| 1 | Invalid inputs, unreadable files, different capability names or another processing error | Fix the input or compare versions of the same named contract. |
| 2 | Breaking risk, manual review, or insufficient version progression | Read the JSON findings, prepare migration guidance and revise the release if necessary. |

Both files must be [v1 capabilities](spec.md#capability) with the same publisher and slug. The command checks each parsed manifest against a 1 MiB compact JSON limit. Verify provenance and signatures separately before relying on local copies.

The report includes `name`, `before` and `after` version strings, `impact`, `minimumBump`, `version`, `counts`, `findings` and `truncated`. Each finding includes a level, a path and a message. The report lists up to 32 findings with breaking risks first. Counts include omitted findings. Paths escape property names using [JSON Pointer](https://www.rfc-editor.org/rfc/rfc6901) and may refer to a field removed from the candidate. Paths and messages are shortened to 256 and 192 UTF-16 code units respectively. Review field names before sharing output.

| Highest impact | Minimum version advice for a stable baseline |
| --- | --- |
| `breaking` | Raise the major version for an incompatible public contract. A major increment still returns exit code 2 because existing consumers need a migration decision. |
| `review` | A domain owner should assess the change. Semantics, examples and policy assumptions can affect consumers. |
| `additive` | Allow at least a minor increment for a new declaration, expanded request support or stronger output guarantees. |
| `unchanged` | Use at least a patch increment to publish another release. A presentation-only icon change has no structural effect. |

Version advice follows the [OrgKit compatibility policy](../GOVERNANCE.md#compatibility-and-retirement) and [Semantic Versioning](https://semver.org/spec/v2.0.0.html). The tool compares two releases which may have intermediate releases. It checks version progression and minimum impact, leaving release history and reset conventions to the publisher. Equal or decreasing versions give `version = insufficient`. An increasing version from a 0.x baseline gives `version = review`. A patch that adds functionality remains insufficient even if other findings require review.

## Check both directions

The check considers an **existing consumer using a provider of the proposed contract**. This follows the distinction between requests and responses in [API compatibility guidance](https://google.aip.dev/180). Old providers may need additional changes to implement the new contract.

| Surface | Required relation | Example of a risk |
| --- | --- | --- |
| Action input | Every previously accepted request should still be valid. | A previously optional project code becomes required. |
| Port value, action output and existing event | Every new value should fit the previous reader's schema. | A new optional field appears in responses to a reader that rejects unknown fields. |
| Operations | Previously available actions and events should remain available. | A read action starts writing, or the provider drops an event. |
| [Resource snapshot](spec.md#resource-snapshot-profile) | Both implementations must export, import and reproduce the same representation. | A change to the receipt format prevents a reverse transfer even though the live count still matches. |

The [implementation](../core/evolution.js) checks types, integer bounds, lengths, arrays, required fields, open and closed records, and finite enumeration choices in the [structural profile](spec.md#capability). It flags potential incompatibilities conservatively. Some constraints may prevent a flagged value from ever occurring. Changes to descriptions, defaults, examples and metadata require review. The checker inspects behavior case identifiers, declared read actions, events and literal expectations. Values containing fixture placeholders require the executable suite.

Static results cannot establish business equivalence, physical data ownership, replay behavior, external side effects or migration safety. Re-run the old expectations against the proposed implementation and also run its own suite. Use isolated data and separately reviewed grants. Preserve old signed releases and locks until consumers have tested a replacement and rollback. See the [regression tests](../tests/capability-evolution.test.js) for specific cases and limits.

## Evolve a snapshot contract

Adding, removing or changing `metadata["orgkit.snapshot"]` produces a `breaking` finding at `/metadata/orgkit.snapshot`, even when the ordinary schema stays identical. For a stable capability publish a new major version. Treat changes to the meaning of identifiers, ordering or replay rules as breaking even if the schemas compare equal.

Without this profile the ordinary value doubles as the transfer format. A compatible change for a reader can still prevent an older writer from importing data. Inspect both directions even when the report says `additive`.

A direct transfer requires one exact contract on both sides. To introduce history without changing an existing queue, publish a companion capability and first upgrade the source in place to provide the new port. Test export, import and reverse transfer against that same release before switching implementations. The [ticket history example](ticket-history.md) follows this sequence. Check that old delivery IDs still return the same receipts and that previously announced tickets stay silent.
