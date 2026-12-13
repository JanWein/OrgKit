# 0003 · Portable package selections

Accepted for the optional 1.2 client profile.

A published blueprint may request a nested component through a compatible range. A later installation can resolve a different package despite receiving the same signed blueprint. A deployment lock includes local root and provider pins and cannot safely be reused across unrelated organizations.

## Decision

Keep the existing release format and sign a [dependency map](../../spec/dependencies.schema.json) in the optional `orgkit.dependencies` metadata of a prepared blueprint. Bind every resolved request in that subtree to the exact version, digest and verifying key. Verify each dependency using the consumer's own current trust configuration. Read the map only for resolution. The operator owns the executable policy and deployment lock. No browser, agent or registry needs access to a publisher's private key.

## Alternatives and consequences

Changing only direct requests misses nested ranges. Flattening the architecture loses encapsulation and update ownership. Copying all packages into a single publisher's namespace loses upstream signatures and may require redistribution rights. A separate unsigned list cannot bind constraints to the blueprint's release.

One request string has one resolution per composition. Conflicting pins abort the plan. Dependency constraints can therefore make some combinations impossible until their authors coordinate or use distinct explicit requests. A key rotation, replacement or change to a selected dependency requires deliberate evaluation and a new release. Older clients may ignore this metadata. Use a compatible consumer for enforcement and test it against [the rejection cases](../../tests/pins.test.js). The command-line review digest only checks for changes between inspection and publication. Organizations that require a separate approving identity must protect signing keys in their own publishing workflow.
