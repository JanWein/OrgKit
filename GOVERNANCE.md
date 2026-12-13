# How OrgKit evolves

## Independent contributions

Anyone can create and host a capability, component, adapter or blueprint under their own signing key. An operator chooses which key a publisher name denotes in their installation. A name in one catalog confers no right to that name in another. No submission to this repository, global account or payment is required.

Publishers own compatibility, licensing, availability, incident response and migration instructions for their releases. Keep old versions accessible for locked consumers. Document semantics and data ownership alongside the schemas. Use a new major version for incompatible contracts. If two publishers use the same local name, resolve that choice explicitly in the consumer's trust policy before combining their work.

## Changes to this repository

Use [issues](https://github.com/JanWein/OrgKit/issues) for reproducible bugs, design proposals and compatibility questions. Follow [the security policy](SECURITY.md) for sensitive reports. Use a pull request for a change to the shared implementation. Review and merge authority belongs to the repository maintainers. Independent implementations and forks are welcome under the [MIT license](LICENSE).

Changes to a shared protocol should state the problem, alternatives, compatibility impact, migration path and test vectors. Update normative schemas, prose and tests together. Preserve old examples or explain how to migrate them. Keep domain-specific decisions in packages. Document a decision in [the architecture notes](docs/architecture.md) when it affects interoperability or trust.

Application releases and protocol identifiers evolve separately. During the 0.x preview, review release notes before upgrading. Keep copies of state and provider-owned data and test a rollback on a separate installation. The public verification suite is the baseline for reviewing changes. A passing run establishes behavior for those fixtures only.
