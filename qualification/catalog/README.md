# Verify a federated catalog near the v1 registry limit

Run from the repository root with Node.js 22.13 or newer.

```sh
npm ci
node qualification/catalog/verify.mjs
```

The trial creates two temporary signing keys, two [registry](../../core/distribution.js) servers and two [market](../../docs/market.md) servers on random loopback ports. It signs 511 small synthetic Capability releases per registry in one pass using the [v1 format](../../docs/spec.md). OrgKit reads each local registry before signing its listing. The last update uses the standard publisher. All servers close and the temporary files are removed at the end.

The consumer checks 1,022 results across all search pages, pins the two fingerprints obtained directly from the generated keys and verifies every release over HTTP. It locks and caches two selections without granting execution rights. The trial then checks that

- the 512th release succeeds and the 513th leaves the index unchanged
- one unavailable market still allows discovery of 511 releases from its peer
- an altered listing cannot create an updated policy
- a bad signature at the end of the first selected index stops the read before any manifest is requested while the old snapshot still works
- restoring the signature allows version 1.1.0, while the existing lock still selects 1.0.0
- after both registries stop, the full read fails, the two cached releases remain verifiable and a local revocation takes effect even offline.

Successful runs print one JSON record. Compare `restored`, `locked` and `cached` for full, selective and offline reads. Each measured phase reports elapsed milliseconds and HTTP requests received by the services. Totals include intermediate steps outside those phases. An unavailable server cannot count connection attempts. `processMaxRssMiB` covers the client, signing, fixtures and servers in one process.

The reader checks the signatures of the selected index records for each source before requesting that source's files. It fetches up to four files at a time per catalog read, finishes the current group on failure and validates content in index order. Separate concurrent readers have their own limits. The [ordering test](../../tests/catalog-batches.test.js) reverses responses, introduces two different errors in one group and checks that no later group starts.

This is a controlled single-client exercise. Results depend on disk, runtime, CPU and operating system. The process neither transfers large adapters nor crosses administrative or network boundaries. The timings give no production throughput guarantee.
