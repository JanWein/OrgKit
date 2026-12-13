# 0001 · Compare signed offers before selecting a registry

Accepted for the optional discovery extension. The stable manifest and registry protocols remain intact.

A publisher, a directory operator and an organization make different decisions. A service advertising third-party packages must be able to disappear without preventing an organization from operating its locked deployment.

[PEP 708](https://peps.python.org/pep-0708/) examines how merging repository namespaces can cause dependency confusion. [Backstage descriptors](https://backstage.io/docs/features/software-catalog/descriptor-format/) separate identity from descriptive metadata. [The Update Framework](https://theupdateframework.io/docs/security/) describes rollback and freeze risks that remain even with signed files.

We chose immutable signed offers, an optional HTTP projection and local comparison across a bounded set of sources. A single global catalog would require one namespace authority. Server-only filtering would disclose requirements and could hide competing claims. Downloading complete signed profiles costs bandwidth and verification CPU but allows clients to detect collisions before filtering. Registry and provider permissions remain local.

An operator can freeze release digests and explicitly review an additive update. A signed profile cannot install code. Never infer ownership from a display name. Independent key validation and retention of reviewed policy files are necessary. If many publishers, delegated keys or an offline root are required, evaluate a TUF repository and an established client before extending this small profile format. See the [protocol and tests](../market.md#wire-contract-and-limits).
