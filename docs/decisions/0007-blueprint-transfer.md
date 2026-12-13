# Portable blueprints across registry boundaries

**Status** · Accepted for 1.6.0

## Problem

The two-host Git trial rebuilt manifest files from parsed objects. A publisher using different whitespace could lose the exact bytes covered by the signature. A [mirror](../mirrors.md) carries a full listing for one namespace. Someone handing a project to a partner typically needs a small subset of several namespaces. Unrelated packages in the same registries may be private.

## Options considered

- Keep links to publishers and distribute a [prepared root](../sharing.md). This works well when recipients can reach all of the registries. A version pin describes what to retrieve. It cannot supply unavailable bytes.
- Use an [OCI image layout](https://github.com/opencontainers/image-spec/blob/main/image-layout.md) to store content-addressed blobs. This remains attractive for larger installations. The current registry already stores the same content by digest. Adopting another descriptor graph would require a mapping and a second representation for existing release proofs.
- Reuse the verified lock cache's release records and index them by exact reference. Like [PEP 751](https://peps.python.org/pep-0751/), keep the selection explicit and check hashes before installation. Package selection stays in the signed root. A small transport envelope supplies the corresponding bytes.

## Decision

Use the third option for [small offline transfers](../transfer.md). Carry optional signed adapters separately from the dependency graph. Verify with operator-controlled keys. Require a separately obtained digest for the entire transfer, including any optional executables. Reuse the registry verifier, the package resolver, dependency scopes, port compatibility and workflow mapping checks. The separate static walk returns only a set of references. It has no provider permissions and cannot return an executable plan. Tests compare it to an authorized nested plan.

Receiving creates a fresh frozen local registry per publisher and an empty set of grants. Existing policies, including any production deployment, stay intact. Changes to live revocations must be applied to each copy as well. This format has no time or update service. An installation requiring automatic freshness and rollback protection needs additional controls such as [TUF metadata](https://theupdateframework.github.io/specification/latest/).
