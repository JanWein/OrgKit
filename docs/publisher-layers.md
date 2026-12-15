# Publish an IT organisation with three separate keys

[Deutsch](getrennte-herausgeber.md) · [Offline command builder](../examples/project-directory/publish.html) · [Publisher CLI](../examples/project-directory/publish-layer.mjs)

Each publisher signs its own part of the Gitea, CI, Issues and Matrix setup. The next publisher receives a directory of public files. The recipient can verify the entire organisation without collecting anyone's private key. Publishing grants no execution rights and runs no adapters.

Work from left to right in each row. Numbers count all signed definitions in each directory, including earlier editions.

| Edition | `forge` · team and project | `departments` · IT department | `organisations` · organisation |
| --- | --- | --- | --- |
| 0 · CI result | 10 | 11 | 12 |
| 1 · add ticket counts | 12 | 14 | 16 |
| 2 · add message counts | 14 | 17 | 20 |

## Set up one publisher

Use Node.js 24 from inside the extracted [OrgKit 1.36.0 runtime](../START.md). Keep a private `../vault` on each publisher's machine outside Git, shared folders and publications. Run `keygen` once for your role. For the other publishers substitute `departments` or `organisations` for `forge` in both paths.

```sh
node bin/orgkit.js keygen ../vault/forge
node bin/orgkit.js fingerprint ../vault/forge.pub
```

Back up the key separately. Use the returned `fingerprint` as `SIGNER_SHA256` for this role in all editions. Replace digest placeholders with 64 lowercase hexadecimal characters. You can rehearse with three local identities. Shared administration cannot establish independent adoption.

## Preview and sign edition 0

Start with `forge`. Choose a new output directory. The preview needs no private key and writes no files.

```sh
node examples/project-directory/publish-layer.mjs forge 0 ../forge-0 SIGNER_SHA256
```

Expect `published: false`. Inspect every `releases[].manifest`, its version and digest. Check dependency pins, project inputs, the approval rules for opening a ticket and posting a message, and the exposed outputs. Compare each fingerprint in `signers` with the value confirmed directly by that publisher through a separate trusted channel. Stop on any mismatch.

Only after approval, repeat the preview command with `--review` and your own key path. Replace `REVIEW` with this preview's `review`. Changing the target or inputs requires a new preview.

```sh
node examples/project-directory/publish-layer.mjs forge 0 ../forge-0 SIGNER_SHA256 --review REVIEW --key ../vault/forge.key
```

Expect `published: true`. Save the returned `sha256` of `policy.json` separately. Preserve the directory unchanged for the next edition. Share **only the complete public directory** with the next publisher. Confirm its policy digest separately. A checksum delivered with the files alone cannot establish their origin.

## Pass the project to the next publisher

The department receives `../forge-0`. Verify its policy digest and the issuer's fingerprint against the separately confirmed values.

```sh
node bin/orgkit.js hash ../forge-0/policy.json
node bin/orgkit.js fingerprint ../forge-0/key-forge.pub
```

Use the approved policy digest as `UPSTREAM_SHA256` and the department's own fingerprint as `SIGNER_SHA256`. Review the preview before running the second command.

```sh
node examples/project-directory/publish-layer.mjs departments 0 ../departments-0 SIGNER_SHA256 --upstream ../forge-0/policy.json --upstream-sha256 UPSTREAM_SHA256
node examples/project-directory/publish-layer.mjs departments 0 ../departments-0 SIGNER_SHA256 --upstream ../forge-0/policy.json --upstream-sha256 UPSTREAM_SHA256 --review REVIEW --key ../vault/departments.key
```

The organisation receives `../departments-0` and its own copy of the confirmed fingerprints for both publishers. Use the department's policy digest and the organisation's signing identity.

```sh
node examples/project-directory/publish-layer.mjs organisations 0 ../organisations-0 SIGNER_SHA256 --upstream ../departments-0/policy.json --upstream-sha256 UPSTREAM_SHA256
node examples/project-directory/publish-layer.mjs organisations 0 ../organisations-0 SIGNER_SHA256 --upstream ../departments-0/policy.json --upstream-sha256 UPSTREAM_SHA256 --review REVIEW --key ../vault/organisations.key
```

## Publish editions 1 and 2

Each publisher now also supplies **its own previous edition** and the saved policy digest as `PREVIOUS_SHA256`. For example, the department combines the new project with its own earlier release.

```sh
node examples/project-directory/publish-layer.mjs departments 1 ../departments-1 SIGNER_SHA256 --upstream ../forge-1/policy.json --upstream-sha256 UPSTREAM_SHA256 --previous ../departments-0/policy.json --previous-sha256 PREVIOUS_SHA256
```

Use the [command builder](../examples/project-directory/publish.html) for each role and edition. Only `forge` omits the upstream pair. Repeat the review and signing steps with the original keys. If a publication stops midway, keep the partial output private and start again in a fresh directory. This profile fixes the template family and the signers. For other designs see [authoring](authoring.md).

## Install as the recipient

Confirm all three fingerprints directly and verify the organisation's policy digest for each delivery. Keep your own installation keys separate.

- **Receive updates later.** Start at [step 2](late-updates.md#2-install-as-the-recipient). Skip all `publish-edition.mjs` commands. Replace `../edition0`, `../edition1` and `../edition2` with the corresponding `../organisations-0`, `../organisations-1` and `../organisations-2` directories. Review each catalog and deployment separately.
- **Approve all three up front.** Follow [prearranged updates](organisation-updates.md#prepare-a-fresh-installation). Skip the rehearsal generator and use `../organisations-2/policy.json` and its approved digest for the installation with `--updates`.
