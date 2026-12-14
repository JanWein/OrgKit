# Share a team blueprint and supply your own Git source

[Deutsch](team-uebergabe.md) · [Wire profile](#part-transfer-v1) · [Decision](decisions/0037-part-transfer.md)

A team runs a ticket queue and a channel. It expects a Git revision at the input port `head`. Another project should be able to reuse this desk with its own repository. The archive carries the interface a reader must provide. The receiving project chooses the reader.

Use Node.js 24 and a [verified runtime](../START.md). Start each example in its runtime folder. Use fresh destinations in a private writable parent directory. The supplied policy, keys and snapshots are for this exercise. They all come from the same project. In real exchanges, confirm the expected package names, public keys, fingerprints and file digest independently. Inspect original package contents and licences before sharing them.

## Start from a verified runtime

The runtime contains four ready-made transfers. This command previews the local Git project directly. It writes no files. Follow the [binding review](#connect-a-local-project) below to save it, keeping the exact same arguments and destination.

```sh
node bin/orgkit.js bind-part examples/project-directory/parts/triage.orgkit.json examples/project-directory/parent.json ../author --policy examples/project-directory/sample/policy.json --sha256 27d1ecae41bbfabd54d0d1103b780a7cbf80fa477bebe1face20c0246d263327 --include forge/git@1.0.0
```

| Sample | SHA-256 |
| --- | --- |
| [SQLite · Teamlog](../examples/project-directory/parts/triage.orgkit.json) | `27d1ecae41bbfabd54d0d1103b780a7cbf80fa477bebe1face20c0246d263327` |
| [SQLite · Matrix](../examples/project-directory/parts/desk-tickets-matrix.orgkit.json) | `787fecf3c87448d9ca590b301df51cc65f33c7a7d9f4ea9017252d3eeaff87bb` |
| [Gitea Issues · Teamlog](../examples/project-directory/parts/desk-gitea-issues-channel-log.orgkit.json) | `ab3702630744d245aead65f300501baf63f567845308a7a301987caa53c5a436` |
| [Gitea Issues · Matrix](../examples/project-directory/parts/desk-gitea-issues-matrix.orgkit.json) | `2b7cf7be9d3551dacddc0254ce38d1e2dc1b7d3b6239b548d4a095796e273c09` |

## Send the desk

```sh
node bin/orgkit.js pack-blueprint forge/triage@1.1.0 ../team.orgkit.json --policy examples/project-directory/sample/policy.json --part
```

Review the six releases. The desk has two components and two provided contracts. A signed Git revision contract completes the set. Confirm `parentPorts.head.ref` is `forge/revision@1.0.0` and `adapters` is empty. Repeat the command with `--review REVIEW` using the printed review digest. Send only the resulting JSON file. Communicate its `sha256` through a separate authenticated channel. The file is unencrypted and can contain literal inputs and descriptions.

Exact parent requests need no additional argument. For a required range such as `forge/revision@^1.0.0`, choose an exact matching release with `--contract head=forge/revision@1.0.0`. Repeat for each ranged port. The same selection must survive offline resolution.

## Receive without registry access

Replace `SHA256` below with the confirmed file digest. The policy supplies local public keys and trust limits. The registry addresses can be unavailable. No provider is installed.

```sh
node bin/orgkit.js unpack-blueprint ../team.orgkit.json ../desk --policy examples/project-directory/sample/policy.json --sha256 SHA256 --part
```

Inspect each signer and the required ports. Only after approval repeat that command with `--review REVIEW` using the recipient's preview. To keep the dependency on a parent visible, create a local wrapper and inspect it.

```sh
node bin/orgkit.js starter blueprint agency/desk ../desk-design --policy ../desk/policy.json --from forge/triage@1.1.0
node bin/orgkit.js design ../desk-design/blueprint.json --part --policy ../desk/policy.json
node bin/orgkit.js studio ../desk-design/blueprint.json --policy ../desk/policy.json
```

The recipient can forward the same part with `pack-blueprint --part` using the imported policy. A part still needs a parent before deployment.

## Connect a local project

If you want a complete project, start directly from the received archive. This step works independently of the standalone unpack step. The [example parent](../examples/project-directory/parent.json) binds `desk.head` to `repo.head` and gives each write its own approval. Copy and edit the parent to change the example code `werkstatt`. Keep sensitive settings out of publishable drafts.

```sh
node bin/orgkit.js bind-part ../team.orgkit.json examples/project-directory/parent.json ../author --policy examples/project-directory/sample/policy.json --sha256 SHA256 --include forge/git@1.0.0
```

The part is checked offline again. Only the exact additional releases you list with `--include` are fetched from the author's approved registries. The example uses a local directory. With a remote policy that step contacts those services. Include each additional dependency explicitly. A release already in the part, an unrelated package and an adapter are all rejected. A selected contract must match every actual binding to the part, including nested instances.

Confirm one binding to `repo.head`, seven signed packages, three resources, both workflows with `approval: true` and zero provider grants. Check `inspect` against the local parent file. A custom blueprint can declare workflows without approval. Review those decisions separately. Repeat with the binding preview's own `--review REVIEW`. Changes to the project, workflow approvals, selected releases, policy or destination invalidate the review.

```sh
node bin/orgkit.js design ../author/draft.json --policy ../author/policy.json
node bin/orgkit.js studio ../author/draft.json --policy ../author/policy.json
```

The pinned `draft.json` is ready for [separate publication](design.md#sign-the-reviewed-release). Its digest is `draftSha256`. The sender's publication key never travels in the archive. Keep the new project's signing key separate from operator access. Bindings do not install executable code or grant access to repositories.

## Run the controlled exercise

Run `node qualification/part-transfer.mjs` with Git and Node.js 24. This uses the trusted local example adapter with your OS permissions and synthetic data. A team shares the desk, a second signing identity publishes the project and a separate local operator imports the result. The exercise applies one ticket and one notice, retains an open review across a Hub restart, rejects a further delivery and checks the retained results. Both signers and the operator are controlled by the trial.

Run `node qualification/project-directory.mjs --python` with the [reader dependencies](../examples/interop/README.md) to compare all four desks with another implementation.

## Part transfer v1

The [part schema](../spec/part-transfer.schema.json) is separate from the [complete blueprint format](transfer.md#wire-profile). Existing `orgkit/transfer-v1` files and the complete blueprint invocation are unchanged. Both endpoints must explicitly choose part mode.

1. Encode one compact UTF-8 JSON object with exactly `apiVersion`, `root`, `contracts` and `records` in that order. Use `orgkit/part-transfer-v1` and one exact published Blueprint reference. Apply the complete profile's canonical encoding, trailing LF, SHA-256, proof fields, original signed bytes, 32 MiB file limit, 1 MiB manifest limit and registry verification rules.
2. Require one to 100 entries in `contracts`, one per required root port in strictly increasing ASCII port order. Each object has `port` followed by `ref`. Use the v1 port name syntax and an exact stable release. The signed `requires` request must accept the named capability and version. Resolve each request to the highest satisfying version present in this archive. It must match the specified reference and have kind `Capability`. Reject a choice displaced by another included version. The contract is a reviewed example for binding, not an implementation.
3. Include exactly the signed root, its recursively pinned selections and the selected parent contracts. Deduplicate by exact reference. Sort the one to 512 proofs by exact reference as in v1. A provided capability may also serve as a parent contract. The parent's additional contracts are outside the root's dependency pins unless separately used inside the part. No adapter list or adapter release is allowed.
4. Require a prepared root with at least one export. Resolve the graph under the signed pins and placeholder parent bindings to the exact contracts. Apply the same composition limits and static checks as a [part design](spec.md#blueprint-parts). Verify all nested bindings and workflows. Reject additional records, unused pins, cycles, moves and transfers. Recheck local authorization, expiries and revocations on approval.
5. The part envelope is unsigned. Confirm its digest separately. The signatures cover the individual releases. The importer must not infer executable grants. The [Python reader](../examples/interop/README.md) verifies the signed inventory and parent contract choices. It does not evaluate the full graph, workflow behavior or local operator policy.
