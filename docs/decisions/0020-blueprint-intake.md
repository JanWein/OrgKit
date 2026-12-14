# 0020 · Resolve a blueprint across approved registries

Accepted for runtime 1.18.0.

## Context

The public tools listing advertises two ports and no required parent bindings. Its manifest also references components from another namespace, and its contract comes from a third publisher. A consumer who trusted only the root discovered one missing package at a time. The existing sample consumer already knew which three catalogs to enroll.

## Alternatives

An [offline transfer](../transfer.md) works well when the sender can prepare a pinned package. A live collection of independently maintained registries may have no such sender. Requiring a new service or a new listing format would delay adoption and leave existing publications undiscoverable.

[NuGet source mapping](https://learn.microsoft.com/en-us/nuget/consume-packages/package-source-mapping) associates package identities with eligible sources. The [npm lockfile](https://docs.npmjs.com/cli/v11/configuring-npm/package-lock-json/) records an exact resolved tree. [The Update Framework](https://theupdateframework.github.io/specification/latest/) addresses repository metadata consistency and freshness through signed metadata roles. OrgKit can reuse its existing namespace, digest and expiration checks. A local review digest cannot provide a global freshness guarantee.

## Decision

Use the recipient's configured locations and keys. Read all verified listings once per preview and select one per required namespace. Follow dependencies only from verified package bytes. Preserve scoped pins and validate the graph with the existing design checker. Collect known missing branches in the same report. Require local selection of each adapter. A URL advertised by a publisher never authorizes sending a credential.

On explicit approval, repeat the comparison and reuse the offline transfer writer for just the selected files. An optional [Studio draft](../intake.md) nests the signed root and pins its dependency tree. An older publisher can participate without installing this client. The design and deployment decisions stay separate.

## Consequences

Discovery can continue when a mirror fails. The report calls out failed indexes, conflicting keys and competing releases. A missing parent can still hide dependencies. Unbounded history and transition signers cannot assign new trust. An existing offline catalog needs current withdrawal checks and a new review for updates. Inventory verification cannot prove how an adapter behaves. Pair this process with [behavior evidence](../behavior.md#releases-v1) and test in an appropriately isolated environment.
