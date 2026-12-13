# How OrgKit evolves

## Independent contributions

Anyone can create and host a capability, component, adapter or blueprint under their own signing key. An operator chooses which key a publisher name denotes in their installation. A name in one catalog confers no right to that name in another. No submission to this repository, global account or payment is required.

Publishers own compatibility, licensing, availability, incident response and migration instructions for their releases. Keep old versions accessible for locked consumers. Document semantics and data ownership alongside the schemas. Use a new major version for incompatible contracts. If two publishers use the same local name, resolve that choice explicitly in the consumer's trust policy before combining their work.

## Changes to this repository

Use [issues](https://github.com/JanWein/OrgKit/issues) for reproducible bugs, design proposals and compatibility questions. Follow [the security policy](SECURITY.md) for sensitive reports. Use a pull request for a change to the shared implementation. Review and merge authority belongs to the repository maintainers. Independent implementations and forks are welcome under the [MIT license](LICENSE).

Changes to a shared protocol should state the problem, alternatives, compatibility impact, migration path and test vectors. Update normative schemas, prose and tests together. Preserve old examples or explain how to migrate them. Keep domain-specific decisions in packages. Document a decision in [the architecture notes](docs/architecture.md) when it affects interoperability or trust.

Application releases and protocol identifiers evolve separately. The 1.x compatibility commitment covers the documented v1 package, registry, lock and provider formats, CLI operations and Hub v1 routes. Patch releases correct defects. Minor releases can add opt-in fields, permissions and operations. New features may require upgrading consumers and workers first. Internal modules, SQLite layouts and demo fixtures can change. Keep copies of state and provider-owned data and test a rollback on a separate installation. The public verification suite is the baseline for reviewing changes. A passing run establishes behavior for those fixtures only.

## Compatibility and retirement

For this repository, announce deprecations in release notes and the affected specification with a replacement, last compatible version, test and migration procedure. Keep existing supported interfaces throughout 1.x. Breaking changes require a new major release and incompatible wire semantics require a new protocol identifier. A reader must reject unsupported execution fields. Document any urgent restrictions on unsafe behavior in an advisory or release note.

Publish [compatibility results](docs/acceptance.md) with the tested version, fixture, runner and limitations. External authors can host a report beside their signed profile. Follow the [independent trial](docs/preview.md#independent-trial) to reproduce an exchange. No author has to register or disclose private deployments.
