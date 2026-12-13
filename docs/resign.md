# Re-sign a reviewed snapshot for a planned key change

Use this publisher procedure while the current signing identity and its releases are still trusted. If you suspect compromise, stop distribution of the affected releases, notify operators through an independently trusted channel and review canonical sources before issuing replacements. Re-signing a compromised release would endorse the same bytes again.

## Prepare a separate registry

Start from an operator-approved `policy.json` and an unexpired, signed [detailed listing](market.md) named `listing.json`. Every listed release must verify with the current publisher key. The policy controls the source location. The export only reads that namespace and honors the approved snapshot and revocations. It never uses the advertised address to override the local policy.

In the repository root, create a fresh Ed25519 key pair in a protected directory outside the served tree. Use an existing protected pair instead if you already have one. Never send the private key to the registry or its consumers.

```sh
node bin/orgkit.js keygen ../private/next
node bin/orgkit.js fingerprint ../private/next.pub
node bin/orgkit.js resign-snapshot listing.json ../next-registry --policy policy.json --key ../private/next.key
```

The preview loads the new key and checks the old signatures without signing or writing any files. Compare `previousFingerprint` and `fingerprint` with the intended keys. Review the destination, URL, expiration, license, selected versions, every digest and all adapter source code. Inspect the original listing and manifests for material you cannot redistribute. Check the migration items below before proceeding.

Replace `REVIEW_DIGEST` with the preview's `review` value.

```sh
node bin/orgkit.js resign-snapshot listing.json ../next-registry --policy policy.json --key ../private/next.key --review REVIEW_DIGEST
```

The command rechecks the input and signs each [v1 index entry](spec.md) and the unchanged listing data with the new key. It copies the exact manifest bytes, including any adapter code. It creates a new directory containing only `index.json`, `listing.json` and the referenced manifests. It verifies the result before returning `exported: true`. If a write or verification fails, keep that directory unpublished and retry with a fresh destination. The source registry, published URL, trust policies and running services remain untouched.

## Coordinate the switch

- **Blueprints.** The preview lists `affectedBlueprints` whose [portable selections](sharing.md) pin a dependency in this namespace to the outgoing signer. Those pins stay unchanged. Identical bytes under a different signer fail the comparison. Prepare and review a new blueprint version against the new registry. Notify downstream owners to review their own pins too. The preview only sees the supplied releases.
- **Local caches.** Existing proofs can still carry the outgoing signature under an unchanged manifest hash. Test the new policy in separate storage with a fresh cache. Resolve and verify the locked selections there, then check offline operation. Preserve the old evidence and application checkpoint for recovery while the old key remains trusted.
- **Adapters.** Revisit the signer of each installed grant. Stage and explicitly approve any replacement and review the resulting permissions, connections and data retention. The export grants no execution rights.
- **Delivery.** Confirm the new fingerprint and registry address with consumers over a separate trusted channel. Stage the new directory as an immutable [mirror](mirrors.md) or plan a coordinated registry cutover. A service accepting uploads must use the matching new public key. Update any marketplace references to the new signed listing. The original expiry still applies.

For an existing offline consumer, use a fresh directory for the new mirror and a new filename beside the original snapshot policy. Substitute the independently confirmed key fingerprint. Review the result before repeating the command with `--review REVIEW_DIGEST` from **this consumer's** preview.

```sh
node bin/orgkit.js rotate-publisher ../next-registry/listing.json NEW_FINGERPRINT next-policy.json --policy consumer.json --mirror
```

Run `node --test tests/resign.test.js` for a controlled local rehearsal. It includes a nonstandard JSON whitespace convention, invalidated reviews, unchanged dependency pins, old cache proofs and a separate consumer adapter approval.
