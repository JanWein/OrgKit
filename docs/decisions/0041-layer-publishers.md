# 0041 · Publish an engineering organisation one layer at a time

The [late-update rehearsal](0039-late-updates.md) creates every public edition with access to three private keys. That arrangement is useful for a disposable trial. The publisher of a project, its department and the organisation need a way to build successive versions without handing over their private keys.

## Decision

Use ordinary v1 signed releases, exact dependency pins and offline catalogs. The [publisher](../../examples/project-directory/publish-layer.mjs) receives only the preceding layer's current public directory and, for an update, its own previous public directory. The author confirms the corresponding policy digests separately. A preview reconstructs the reviewed templates, projects the forthcoming release digests with the author's public fingerprint and shows the manifests without opening any private key. The signing request binds those inputs, the destination, stage and releases to the review. Only this author's additions receive new signatures.

The next publisher verifies the full cumulative prefix. Check every selected release, workflow order, signers, expiry, revocations and snapshot continuity. Reconstruct the dependency closure from the eight shared definitions through the highest available blueprint. An incoming release cannot replace an old selection under the same name and version. Preserve the signed bytes of earlier releases. Rebuild public indexes from the verified records. Publish the new policy last in a fresh directory. An interrupted write needs a fresh destination.

The [operator](../../examples/project-directory/activate.mjs) still requires a complete three-publisher organisation. Neither partial publication nor approval to sign permits an adapter to run. The recipient retains the separate local signing identity, catalog admission, dual-control deployment and delivery approvals.

## Alternatives and limits

A common signing service would require a new trusted operator. Passing an unverified directory to the next author could carry credentials or additional code. [The Update Framework](https://theupdateframework.github.io/specification/latest/) supports role delegation and snapshot metadata. That model would be relevant to delegated publication across broader namespaces. This profile retains the existing signer pins, exact templates and separately confirmed policy digests. It implements neither TUF metadata nor automatic key succession. The holder of an old but internally consistent snapshot still needs a trusted external record of the latest accepted state.

The [controlled workflow](../../.github/workflows/verify.yml) runs a [reusable job](../../.github/workflows/edition-publisher.yml) three times on separate runners. [GitHub artifacts](https://docs.github.com/en/actions/tutorials/store-and-share-data) carry public files. [Job outputs](https://docs.github.com/en/actions/how-tos/write-workflows/choose-what-workflows-do/pass-job-outputs) carry the digest and each publisher's fingerprint directly to downstream jobs. The recipient checks exact file membership, public keys, signatures, manifests and index contents. The signers, approval automation and runner environment share the repository's administration. A genuine deployment needs independently verified identities and human review.

The controlled publisher roles cover one IT template family across three editions. For a different contract, component or namespace use the [general authoring workflow](../authoring.md) and obtain separate operator approval.
