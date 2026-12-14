# Send one signed blueprint across organizations

If the blueprint requires an input from its parent, follow [the part transfer guide](part-transfer.md) or [die deutsche Anleitung](team-uebergabe.md). A complete project uses the original profile below.

Use a transfer when a recipient needs a project and its dependencies without access to the publisher registries. Use a [mirror](mirrors.md) to carry a publisher's full listing or [share a prepared release](sharing.md) to keep using online registries.

## Try a project offline

Use the prebuilt [runtime](../START.md) and Git. From its directory run

```sh
node examples/project-transfer/try.mjs --check
```

This runs the [local Git project](../examples/project-transfer/README.md) with two separate reviews for the ticket and the team notice. Local fixture assertions simulate approval. For a test with no pre-existing publishers, run `node qualification/portable/transfer.mjs .`. It starts with three fresh Git repositories, makes a signed project, removes the sending directories and uses the project twice in one recipient blueprint. Both exercises use controlled keys.

## Receive the sample without executing an adapter

An organization can use [a current external denial list](revocation.md#try-the-git-project) with an older policy. Both pack and unpack enforce it, including on the approval pass. Keep checking imported copies when new notices arrive.

Start in a trusted checkout after `npm ci` or in an unpacked runtime. Keep `../received-project` available as a **new** directory. The supplied [policy](../examples/project-transfer/sample/trust.json), keys and digest are suitable for reproducing this example only. Here the verified runtime is the trust anchor.

```sh
node bin/orgkit.js unpack-blueprint examples/project-transfer/sample/review.json ../received-project --policy examples/project-transfer/sample/trust.json --sha256 7debd806800add892022dc41111b37590f4b138be61c4e8219c7d02cb0314ad8
```

Review the exact root, every package and signer, explicit adapter list, byte count and absolute destination. Repeat that same command with `--review REVIEW` using the printed review value. A changed policy, destination or transfer requires a new review. The command creates local registries, copies the receiver's public keys and writes `policy.json` last. Discard incomplete output if any write failed. Use an operator-owned parent directory with no other writers.

```sh
node bin/orgkit.js catalog --policy ../received-project/policy.json
node bin/orgkit.js starter blueprint partner/engineering ../my-project --policy ../received-project/policy.json --from lab/review@1.0.0
node bin/orgkit.js design ../my-project/blueprint.json --policy ../received-project/policy.json --save ../engineering-release.json
```

The [design review](design.md#read-the-design-review) checks the wrapper and its nested dependencies before you grant provider access. Save to a fresh file. Verify the four resources, two workflows and ten pinned requests, then [sign the prepared manifest](design.md#sign-the-reviewed-release) separately if you want to share it.

Inspect each manifest before use. The generated wrapper references the signed project and exposes its ports. The directory can be moved as a unit before installation. With this policy any attempt to plan the project still fails at provider authorization. Choose the [adapter installation procedure](preview.md#review-a-bundle) for each component, check the exact staged files, grant the minimum required actions and supply local resources. Choose the resulting policy explicitly and review a normal plan, a lock and a test deployment. The [example receiver](../examples/project-transfer/try.mjs) shows the decisions for a controlled local fixture. Never authorize a stranger's code just because a signature matches.

## Pack a publication

First [prepare and sign](sharing.md) a root under your own namespace, then make it available in the exporter's registry policy. For a full local round trip reuse the policy you just received.

```sh
node bin/orgkit.js pack-blueprint lab/review@1.0.0 ../project.json --policy ../received-project/policy.json --adapter forge/project-adapter@1.0.0 --adapter lab/check-adapter@1.0.0
```

Review the original signed manifests, contracts, embedded data, code and redistribution terms before export. The summary contains references and digests. Literal inputs, URLs, defaults, domain metadata, descriptions and binary contents inside packages all travel with them. A transfer has no confidentiality layer. Omit both `--adapter` flags to share the architecture alone. Repeat the command with `--review REVIEW` and distribute **only the new JSON file**. Repacking the same releases and adapters yields identical bytes.

Obtain confirmation of the publisher keys, intended root, expected adapter inventory and whole-file SHA-256 through trusted channels. A digest sent alongside a file by an unknown party cannot establish that party's identity. Use authenticated, private transport for private packages. The receiver supplies a local [operator policy](../spec/policy.schema.json) with each namespace's public key and approved restrictions. Registry locations are mandatory in policy but are never contacted by unpack. Use a local placeholder such as `unavailable/forge` if no registry is available.

## Trust and updates

Only signatures by each operator's current publisher key qualify. Historical and transition keys are excluded, even when valid for other purposes. A revoked, expired, missing or out-of-snapshot selection fails. Existing deadlines and revocations from the receiving policy are preserved. Each new source pins the verified key and exactly the transferred release digests. Registry credentials, execution grants, action permissions, user roles, state and locks are never copied from the exporter's policy or installation.

A transfer does not prove freshness or delivery of withdrawals. Review [revocations](revocation.md) before import and continue applying changes to every offline copy. For an update, review the new publisher snapshot if necessary, receive a new directory, compare the locks and migration instructions and rehearse rollback. Explicitly approve any new installations and deployment changes. Keep the prior directory and data checkpoint. The [two-host test](../qualification/handoff/README.md) adopts a new project version while preserving existing tickets and notices.

## Wire profile

The [schema](../spec/transfer.schema.json) describes the wrapper. [Design decision](decisions/0007-blueprint-transfer.md) and [Python verifier](../examples/interop/README.md) cover alternatives and independent implementation.

1. Encode one compact UTF-8 JSON object with a single trailing LF. Use exactly the fields in schema order, no BOM, extra whitespace, duplicate fields or alternate escapes. All wrapper strings are ASCII. The file is limited to 32 MiB including base64. The sender communicates lowercase hexadecimal SHA-256 of those exact bytes.
2. `apiVersion` is `orgkit/transfer-v1`. `root` identifies an exact published Blueprint. `adapters` lists zero to 32 exact Adapter references. `records` contains one to 512 unique proofs. Sort each array separately by exact `namespace/name@version` in ascending ASCII order. Use stable v1 triples only.
3. Each proof has `entry` followed by `bytes`. The entry has `name`, `version`, `sha256` and `signature` in order. Use canonical standard padded base64 for the 64-byte signature and original manifest bytes, preserving the publisher's formatting. Enforce the [v1 registry](spec.md) digest, signature, manifest and identity rules with the receiver's own keys. Each manifest is limited to 1 MiB.
4. Require the exact root, all and only its recursively [pinned selections](sharing.md#dependency-resolution), and the listed adapters. Multiple requests can resolve to the same exact package. Check every nested scope, version range, digest and signer. Reject cycles, unused pins, unbound ports, wrong package kinds, invalid workflow links, moves and transfers. Apply the same 256-instance and 24-ancestor bounds as composition.
5. The static check is limited to the package graph. Local inputs, configuration defaults, executable bindings, approved destinations, data flows and operational behavior require separate planning and testing. An adapter entry is an explicit candidate. The signed root does not authorize or select it. No receiver may infer executable rights from this file.
