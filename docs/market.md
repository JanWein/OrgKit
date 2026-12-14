# Find a component across independent indexes

Already have an exact blueprint reference? [Review its dependencies across multiple sources](intake.md) and prepare a local Studio draft without granting execution rights.

To build with a contract, a component or several releases from these listings, [review an authoring catalog](authoring.md). Verify the key and registry through a channel independent of the index before approving a source.

Run `npm ci` in a checkout of this branch and start `npm run market`. Open [Studio](http://127.0.0.1:4357), choose **3 verified sources → Compare independent publishers**, enter `contact-list` and select **Search indexes**. Inspect the source and key before choosing **Add to blueprint**. The editor adds the exact version to your draft. Select **Undo** to remove it. Search for `blueprint sales-hub` to see one release mirrored in two indexes or `capability contacts` to find a contract.

![Studio matching a signed listing to a local component](market.png)

The demo creates three temporary registry servers, two independently queryable indexes and one Studio on loopback. A single operator generates all three key pairs. The example uses fresh temporary files on each launch and leaves them in the printed directory. The trial listings expire after 24 hours. Use a disposable environment. For persistent operation follow the steps below.

## Publisher

Create and publish releases with the [contributor guide](../CONTRIBUTING.md). Use a policy that verifies the registry you wish to advertise. Keep the signing key on a separate machine from the public index. Create `details.json` with your public contact or source URL, license, real registry base URL, expiration and an optional link to verification evidence.

```json
{
  "namespace": "acme",
  "owner": "Example cooperative",
  "license": "MIT",
  "source": "https://example.org/source",
  "location": "https://registry.example.org/acme",
  "expires": "2027-12-01T00:00:00Z",
  "compatibility": "https://example.org/reports"
}
```

```sh
node bin/orgkit.js profile details.json --policy publisher/policy.json --key publisher/keys/acme.key --detailed > offers.json
```

Review the file before sharing. All published descriptions and names in this namespace will be visible, including capabilities and adapters. A signature authenticates the key holder's statements. Ownership, license and compatibility claims need separate verification. Omit `--detailed` to produce a legacy profile limited to components and blueprints.

## Index operator

Host the signed document as static JSON, or collect several documents into a JSON array. To serve the file with the reference implementation put this in `market.json` beside `offers.json`.

```json
{
  "apiVersion": "orgkit/market-v1",
  "storage": "offers.json",
  "port": 4358,
  "access": { "public": true }
}
```

Run `node bin/orgkit.js market market.json`. Read [all profiles](http://127.0.0.1:4358/v1/profiles) or request [profiles containing a matching item](http://127.0.0.1:4358/v1/profiles?q=blueprint). A matching profile includes all its packages so clients can verify the signature. For a private server replace the access object with `{"tokenEnv":"INDEX_READER"}` and provide a dedicated bearer credential of at least 24 non-whitespace characters through the environment. Non-loopback listeners require TLS certificates and a key as in the [service schema](../spec/market.schema.json). Do not expose private offers via a public index. Set operator rate limits at the ingress.

The server checks all signatures at startup, refuses malformed snapshots and filters expired profiles on each read. Restart to replace the in-memory snapshot. Writers prepare a new file offline. The server never contacts a publisher URL or stores a publisher's private key.

## Consumer

Create `indexes.json`. Use the complete endpoint URL or a file relative to this configuration. Substitute a real directory for the example mirror.

```json
{
  "apiVersion": "orgkit/indexes-v1",
  "indexes": {
    "cooperative": { "url": "http://127.0.0.1:4358/v1/profiles" },
    "mirror": { "file": "offers.json" }
  }
}
```

For private indexes add `tokenEnv` beside `url`. Use a credential specific to that index. The CLI retrieves unfiltered snapshots and searches locally. It reports unavailable sources and invalid profiles individually, including when every source fails. Check `errors` before interpreting an empty response. Matching words can span fields. Results sort by package, newest version first, then listing ID.

```sh
node bin/orgkit.js search indexes.json "acme component"
node bin/orgkit.js search indexes.json "acme component" --listing LISTING_DIGEST --save selected.json
```

Use the exact `listing` digest of a reviewed match. Resolve any warnings about conflicting keys or releases directly with the publisher. Independently confirm the SPKI fingerprint **and** the registry location before granting trust. For a private registry confirm ownership of the destination before allowing it to receive its own read token. A signed profile from an unknown source cannot establish this relationship by itself.

Obtain the publisher's public key through a channel you already trust. Run `node bin/orgkit.js fingerprint publisher.pub` and compare its `fingerprint` field with the search result. This command accepts one PEM-encoded Ed25519 public key and computes SHA-256 over its SPKI DER. A raw file hash is different. If either the fingerprint or the address disagrees, stop and check with the publisher. Computing the fingerprint alone grants no permissions.

```sh
node bin/orgkit.js trust selected.json CONFIRMED_KEY_FINGERPRINT operator.json --snapshot
node bin/orgkit.js catalog --policy operator.json
```

To add another namespace use a fresh destination beside the first policy and supply `--policy operator.json`. Trust authorizes no provider. The [staging and review procedure](preview.md) handles adapters separately. A verified artifact can run with your operating system privileges if you choose native execution. Use isolated execution and separate service identities for unfamiliar code.

To search from standalone Studio supply `--indexes indexes.json` to `studio`. On Hub set `indexes` to a path relative to the Hub configuration in each participating project. `POST /v1/projects/{id}/search` accepts `{"query":"acme","offset":0}` with catalog permission. The optional `orgkit_search` MCP tool has the same scope. The browser and agent cannot supply new network destinations or save files on the server. Studio also accepts uploaded envelopes for inspection. Only a matching name, version, kind, signer and digest in the verified workspace enables use. Conflicting listings disable the shortcut. Imported nodes are ordinary draft edits subject to planning and approval.

## Upgrade without changing a running installation

A snapshot policy restricts registry reads and offline cache reads to approved release digests. A missing reviewed release fails an unlocked catalog read unless revoked. Use a lock for offline operation. Policies without snapshots retain v1 behavior.

1. Fetch and save a new detailed listing. Inspect release and migration evidence.
2. Run `node bin/orgkit.js update-snapshot new.json proposed.json --policy operator.json`. Review the additions, registry, fingerprint and **new trust expiry**. Re-run with `--review REVIEW_DIGEST`. Only the current key at the same registry may extend the snapshot. All previous releases must remain unchanged.
3. Inspect the new policy and catalog. Executable permissions remain pinned. Use `install` with a fresh staging directory and `--replace` on **both** passes to update an installed single-package adapter with the same runner. The resulting separate policy resets privileges, actions, destinations and retention settings. Re-establish required controls and test data migration before activating it. A container or a shared provider needs a separate manual review.
4. Plan against test data, compare locks, exercise rollback, then submit the new plan for the normal deployment review. Preserve the earlier policy, adapter tree, lock and checkpoint. The update commands never edit those files.

New installations record the adapter signing fingerprint. Removing it from the namespace's current and previous keys blocks use, including offline operations. For older grants revoke explicit digests or stage the reviewed release again.

Use the [planned key transition](rotation.md) to limit an outgoing signer to previously approved releases and a deadline. See [re-signing a snapshot](resign.md) for the publisher procedure and [revoking packages offline](revocation.md) for selective denial.

## Wire contract and limits

The [detailed listing](../spec/listing.schema.json) follows the [profile signing procedure](spec.md#optional-v1-features) with `orgkit/listing-v1` as the signature domain. Order the properties of each object as in the generated schema. Use compact ECMAScript JSON and UTF-8. A listing identifier is SHA-256 of compact JSON of `{data,publicKey,signature}` in that order. Use SPKI PEM with LF and final LF and a padded base64 signature. Each package digest authenticates the same manifest bytes as the registry's release entry. Keep the original release signatures for verification. A stored consumer snapshot is an explicit operator pin map keyed by exact release reference.

`GET /v1/profiles` returns a JSON array. A static source may return a single envelope. A server may also implement `?q=` for direct searches. The reference federator accepts [one to eight sources](../spec/indexes.schema.json), one MiB and 128 envelopes per source, 512 releases per envelope. Searches return up to 50 results per page. Supply `--offset` with the returned `next` value. Indexes can change across pages. Re-select by digest, never by position. Identical envelopes collapse across mirrors. Conflict detection examines the full retrieved collection before filtering. The identity of a conflicting claimant cannot be resolved automatically.

These are small, curated indexes. Operators can still omit results or replay a valid profile until it expires. An approved snapshot protects previously selected content and can miss later releases. It provides no global freshness proof, signature threshold, public transparency log or independent safety certification. [Executable checks](../tests/market.test.js) cover collisions, restricted reads, bounded responses, updates, key retirement, cache enforcement and a live nested plan.
