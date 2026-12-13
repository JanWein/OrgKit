# Publish a reusable blueprint

Use this workflow when the next organization should start from the same package releases, including dependencies inside nested blueprints. OrgKit 1.2 and compatible clients check the optional [dependency extension](../spec/dependencies.schema.json). Older clients may ignore this metadata. Establish consumer support before relying on it.

## Prepare and inspect

If you have the signed catalog and want to share a design before installing adapters, use [`design` or Studio's **Design only** option](design.md). This path checks nested dependencies without runtime inputs or a deployment lock. Both paths produce a manifest with dependency pins and a signing digest.

For a configured installation, open the Studio project menu and choose **Prepare release**. Keep **Deployment plan** selected. Give the copy a publisher name and version you control. Select **Review release**. Expand the JSON and review all content before downloading. The working draft stays unchanged. Use **Blueprint settings** and the JSON editor to replace local constants with public parameters if needed.

The same procedure runs in a clean checkout after `npm ci`.

```sh
node bin/orgkit.js demo
node bin/orgkit.js prepare examples/onboarding.json --save ../onboarding-1.0.0.json
```

This example uses the `workspace` namespace. Use a fresh directory and keys for the trial. Pass `--policy`, `--input` and `--locked` to prepare from your existing installation. For a lock the blueprint and inputs must still match. The command creates a new file, prints the manifest, a dependency count, paths to inspect and a `review` digest. It does not publish. The Hub exposes `POST /v1/projects/<project>/prepare` for users with both catalog and planning permissions. Its body follows the same format as [`model`](semantics.md). This operation has no server signing keys, outbound publication or deployment step.

The root must export a capability and the resolved design must be free of one-time moves or transfers. Runtime input values, grants, worker addresses and stored outputs stay local. **All content already in the blueprint is included**. This includes literal node inputs, input defaults, descriptions, metadata, workflow predicates and project names. The paths in `inspect` are review hints. They cannot detect every secret or confidential fact. Review the entire file and dependency licenses before publishing.

## Sign on a separate machine

Keep private keys away from providers and the browser. The example creates a disposable signing key beside the checkout. For real publication use your own protected key location. Substitute the reviewed digest for `REVIEW_DIGEST`.

```sh
node bin/orgkit.js keygen ../workspace-trial
node bin/orgkit.js publish ../onboarding-1.0.0.json ../workspace-registry --key ../workspace-trial.key --review REVIEW_DIGEST
```

The digest covers the exact serialized manifest bytes used for publication, including the dependency extension. The CLI refuses changed content and missing confirmation for prepared releases. Signing outside this tool is allowed. A review digest is a local check, with no assurance that any specific person actually read the content. The registry still verifies publisher signatures and immutable versions. See [marketplace discovery](market.md) to advertise your release.

## Reuse in another deployment

For recipients without access to the original registries, [pack the exact signed releases](transfer.md) after publication. The recipient can reuse the resulting local registries under a separate policy.

The receiving organization must independently enroll the blueprint publisher and the underlying publishers. The original signed packages must remain available, including the same public keys. Generating new demo keys on the receiving side will fail. Review the required providers and grant the necessary permissions in the receiving policy. A blueprint can request dependencies but cannot change that policy. For a local trial copy the original demo policy to another file in the same folder and add the following source under `sources`. Supply absolute paths to the registry and public key created above.

```json
"workspace": {
  "location": "/path/to/workspace-registry",
  "publicKey": "/path/to/workspace-trial.pub"
}
```

Use the signed release in another blueprint.

```json
{
  "apiVersion": "orgkit/v1",
  "kind": "Blueprint",
  "name": "partner/operations",
  "version": "1.0.0",
  "title": "Partner operations",
  "nodes": { "sales": { "use": "workspace/onboarding@1.0.0" } },
  "provides": { "file": "relay/table@1.0.0" },
  "exports": { "file": "sales.file" }
}
```

Save the root in `../partner.json`. Use the reviewed policy copy and an isolated deployment directory. Inspect the plan and create a fresh consumer lock.

```sh
node bin/orgkit.js plan ../partner.json --policy .orgkit/partner.json --state ../partner-state
node bin/orgkit.js lock ../partner.json ../partner.lock.json --policy .orgkit/partner.json --state ../partner-state
node bin/orgkit.js apply ../partner.json --policy .orgkit/partner.json --state ../partner-state --locked ../partner.lock.json
```

## Dependency resolution

A prepared blueprint has `metadata["orgkit.dependencies"]` with `apiVersion` equal to `orgkit/dependencies-v1`. Its `selections` map uses the original request strings, including ranges. Each value carries the exact version, the SHA-256 of the registry manifest and the SHA-256 fingerprint of the Ed25519 SPKI key in DER form. Use lowercase hexadecimal. A release can pin up to 1024 requests, subject to the 1 MiB manifest limit.

Check every requested component, blueprint and provided capability in that subtree. Validate the range, current trust policy, selected digest and verifying key. If a consumer lock or retained selection already applies, it must agree. Nested constraints must all match. An identical request cannot select two different versions in one design. Reject absent, unused or conflicting pins. Sibling branches remain free to select their own explicit requests. A prepared package never grants execution and never chooses the host implementation of an adapter.

Create a new release for a dependency update or a signer change. Start from the editable source, evaluate the new selection and repeat the review. The previous release and deployment lock stay immutable. Remove stale dependency metadata only in a new draft you intend to review from scratch. Use the [sharing tests](../tests/pins.test.js) for the successful deployment, competing ranges, signer substitution and denial cases.
