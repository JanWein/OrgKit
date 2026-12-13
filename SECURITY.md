# Security

Security fixes target the latest 1.x release. Test upgrades with synthetic data before using real records. The [verification suite](docs/acceptance.md) includes automated dependency and code checks. No independent human security audit or production support commitment accompanies this release.

## Report a problem

Keep exploit details, credentials, private manifests, reports and customer data out of public issues and pull requests. If **Report a vulnerability** is available in this repository's Security tab, use that private channel. Otherwise open a public issue requesting a private contact channel without including sensitive details. For an independently distributed adapter or a private installation, contact its publisher or operator directly.

Include the affected release, relevant execution mode, expected behavior, observed impact and a minimal reproduction with dummy data in the private report. Rotate exposed credentials immediately.

## Before running a contribution

For 1.7 deployments, follow the [withdrawal and recovery guide](docs/revocation.md) before resuming from a checkpoint. Preserve approved release denials outside deployment storage and verify their current digest separately. Earlier readers ignore this setting. Replace compromised keys and review all affected permissions independently.

* Verify the publisher key out of band. Review permissions, adapter entry file, imports, external destinations and every data flow. Keep accepted locks and tested backups. A registry can hide or replay valid old releases.
* Isolate native code by trust domain. A scoped bearer credential protects a network operation. It cannot contain a malicious process running as the same OS user.
* Keep standalone Studio on loopback. The team demo prints generated credentials that remain valid for the running service. Protect terminal logs and stop the launcher after use. Configured static credentials persist until rotated.
* Use HTTPS, least-privilege credentials, separate storage and service accounts, restrictive network rules and independent audit retention. Do not mount publisher private keys into workers or Hub. Treat catalog metadata, adapter responses and event payloads as untrusted input to agents.
* Use a dedicated test installation for `verify`. It invokes actual adapters and teardown. Keep signing keys, local policies, state and backups away from source control.
* Treat a signed profile as a claim by the key holder. Verify key fingerprints independently. Check the complete bundle, runtime image and external dependencies. Remove compromised keys from every trust list and revoke affected artifact digests on Hub and workers.
* Treat delivery approval as authorization to send the displayed data to the configured destination. Keep the route in review mode, verify receiver deduplication and pause dispatch before changing credentials or endpoints. Restrict access to the event database and snapshots. They contain data in clear text.

Read [Operations](docs/operations.md), [Hub](docs/hub.md), [deployment controls](docs/one.md) and [Design decisions](docs/architecture.md) for boundaries and recovery procedures.
