# Move a signed registry between operators

OrgKit 1.3 adds a reviewed export and offline enrollment. Each copy is a static v1 registry for one namespace. An index references the exact signed manifest bytes by SHA-256. A detailed listing binds the selected releases, metadata, advertised registry URL and expiration to one signing key. Existing directories can keep serving other versions. No hosted account is needed.

## Try a complete consumer

From a trusted checkout of v1.3.0 with Node.js 22.13 or newer, run `npm ci` first. The default trial is local. The second command explicitly reads the [public indexes](../examples/public-catalog/sample/indexes.json) over HTTPS. Both use a temporary deployment with local fixture data.

```sh
npm run catalog:try
npm run catalog:try -- --online
```

The [consumer](../examples/public-catalog/try.mjs) discovers six releases, checks the [pinned keys](../examples/public-catalog/fingerprints.json) and matches each online listing against the authenticated checkout. It mirrors the exact files and refuses to plan before any executable has been approved. The two adapter bundles must match independent local regeneration from the example OpenAPI documents byte for byte. The consumer grants each native process a loopback test destination. It requests two named results from the nested `operations/tools` blueprint, deploys both readers, checks health and removes both resources. The version data is simulated. The [live integrations](acceptance.md) run separately.

| Namespace | Contribution |
| --- | --- |
| [inventory](../examples/public-catalog/sample/inventory/listing.json) | `inventory/version@1.0.0` with its behavior cases |
| [readers](../examples/public-catalog/sample/readers/listing.json) | Gitea and Nextcloud components and their installable adapters |
| [operations](../examples/public-catalog/sample/operations/listing.json) | A two-output blueprint that consumes components from another namespace |

All three example keys were created by the same operator and discarded after generation. They are public test identities with no authority over real installations. The shipped snapshots expire on 13 December 2027 at 00:00 UTC. Copies then fail closed. For a fresh exercise, [the generator](../examples/public-catalog/build.mjs) accepts a **new directory**, an HTTPS base URL for static hosting and a future ISO expiration. It prints the temporary public fingerprints for the example. It never uploads anything. Use persistent protected signing keys and an independently confirmed identity for a maintained publication.

## Export a reviewed listing

This walkthrough uses the shipped inventory example for reproducibility. A real exporter starts with a trusted source policy they control. Keep the output separate from your checkout, unpublished packages and key store. Use a fresh workspace for each run. These commands start from the repository root.

```sh
mkdir outgoing
node bin/orgkit.js trust examples/public-catalog/sample/inventory/listing.json 2b00a9683e1421cfe8957d639f68d89f6e012e0b1e1ee9f1f1f62c8fd94b3cb1 outgoing/operator.json --mirror
node bin/orgkit.js mirror examples/public-catalog/sample/inventory/listing.json outgoing/inventory --policy outgoing/operator.json
```

Read the result, inspect each proposed manifest, and check its license and redistribution rights. A listing may include private metadata and adapter source code. Review input defaults and examples for secrets. An export includes all releases in the listing, including executable adapters. Pass the exact review hash in place of `REVIEW` to write a new directory.

```sh
node bin/orgkit.js mirror examples/public-catalog/sample/inventory/listing.json outgoing/inventory --policy outgoing/operator.json --review REVIEW
```

Only the address in the operator policy is read. The signed listing cannot redirect an existing operator's credentials to a different host. The current key must authenticate the listing and every release. Retired-key releases need a separate migration. A changed listing, revoked release, changed public identity, altered manifest or different output directory invalidates the export. The total manifest limit is 32 MiB. A mirror contains at most 512 entries and each file is limited to 1 MiB.

Distribute only the newly written `outgoing/inventory` directory. It contains `index.json`, `listing.json` and signed manifest blobs. The listing is written last. Discard incomplete output. Use byte-preserving transfer. Keep the advertised signed URL unchanged on alternate hosts. As with other signed snapshots, the trust anchor must arrive through an authenticated channel independently of the untrusted copy. Never derive it solely from the transferred public key.

## Receive offline

Copy the mirror to a stable, access-controlled local directory. From a separate installation use the listing beside the index. The consumer owns a fresh policy directory.

```sh
mkdir receiving
node bin/orgkit.js trust outgoing/inventory/listing.json 2b00a9683e1421cfe8957d639f68d89f6e012e0b1e1ee9f1f1f62c8fd94b3cb1 receiving/policy.json --mirror
node bin/orgkit.js catalog --policy receiving/policy.json
```

`--mirror` implies a frozen snapshot, rejects registry credentials and records an absolute local path. It checks every listing entry, release signature, manifest digest, manifest identity and advertised port before writing trust files. It grants no provider rights. To add another namespace, supply `--policy receiving/policy.json` and a new output policy beside it. Use [the Python reader](../examples/interop/README.md) for a separate offline verification of this stable-version subset.

## Adopt an update and retain rollback

Receive a new complete directory. Retain the previous copy, operator policy, executable approvals and data checkpoint. Never overwrite the active mirror. For a new listing at `next/inventory/listing.json` run the following commands.

```sh
node bin/orgkit.js update-snapshot next/inventory/listing.json receiving/next.json --policy receiving/policy.json --mirror
node bin/orgkit.js update-snapshot next/inventory/listing.json receiving/next.json --policy receiving/policy.json --mirror --review REVIEW
```

The key must match the current publisher. New versions may be added. Prior releases must remain unchanged, and the receiving directory and additions are bound to review. A new review checks the files again. The old policy remains usable subject to expiry and revocation. Select the new policy explicitly, review the [contract changes](evolution.md), approved providers and deployment plan. Restoring a policy alone cannot restore modified business data.

This mechanism assumes protected local storage and an independently trusted key. It uses no transparency log and does not provide automatic key distribution, trusted time or offline revocation delivery. Check current revocations before accepting copies. A recipient cannot detect a still-valid older listing on first contact from the key alone. Record approved listing digests and retain the prior policy for later comparisons. The [TUF specification](https://theupdateframework.github.io/specification/latest/) describes stronger role separation and freshness guarantees for operators evaluating a full update framework.
