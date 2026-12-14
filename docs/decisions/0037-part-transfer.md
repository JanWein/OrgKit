# 0037 · Transfer a blueprint that needs a parent

Accepted for runtime 1.32.0.

## Evidence

In the [project directory](../../examples/project-directory/README.md), 48 of the 52 blueprints could travel as complete projects. A standalone ticket desk failed at `head`. This was correct for the full [transfer](0007-blueprint-transfer.md). Removing that check would also allow incomplete projects to pass as complete. Sending the containing project bundles the original author's choice of Git source. Sending only the desk manifest loses signatures for dependencies and a usable description of the input.

## Options

The [npm peer dependency model](https://docs.npmjs.com/cli/v11/configuring-npm/package-json/#peerdependencies) describes compatibility with a host provided separately. An OrgKit parent also needs a concrete signed interface to review offline. [OCI image layouts](https://github.com/opencontainers/image-spec/blob/v1.1.1/image-layout.md) can carry content by digest over different transports. They do not decide whether a parent port is satisfied. The existing [part graph](../spec.md#blueprint-parts) and signed registry proofs already express these checks.

## Decision

Use an optional [part profile](../part-transfer.md#part-transfer-v1) with a different version identifier. Require explicit selection on both ends. Retain the complete profile's signed bytes and canonical proof format. Include the exact capability for each parent port, with an explicit version for each range. The offline resolver must select that version from this inventory. Keep all adapter releases outside the part. Retain strict mode separation in Python.

A receiver may inspect the part alone or supply a local parent and exact additional releases. Check the original archive offline, fetch only operator-selected additions using the operator's policy and verify the combined proofs. Every occurrence must bind to the exact reviewed contract. Require a second review when the parent, package selection or policy changes. Materialize a new inert catalog and pinned local draft. Signing that draft and enabling a provider are separate decisions.

## Consequences

The [controlled exercise](../../qualification/part-transfer.mjs) uses two project signing identities and a separate local operator. The host chooses Git and both approval routes. A package signed by a trusted key can still encode a dangerous workflow or disclose literal inputs. Review the parent and signed manifests before publication. This feature does not migrate running instances, install a provider, promise compatibility of implementations or establish operator independence. A newer compatible contract requires a new reviewed transfer if the project wants to use it.
