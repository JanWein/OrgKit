# Hand off a signed portfolio for a two-stage rollout

[Deutsch](portfolio-uebergabe.md) · OrgKit 1.36.0

A publisher signs a design for Billing, then a second version that also includes Stock. The receiving operator chooses the repositories, CI rules and Matrix rooms. The publisher needs only team IDs and project codes. **The private signing key stays with the publisher.**

Use Node.js 24 on both sides. Run the commands from the [verified runtime](../START.md#verify-and-open) directory `orgkit-runtime-1.36.0` or the matching source root with dependencies installed (`npm ci --ignore-scripts`, then `npm run build` for Studio). Publishing and adoption work offline once the software is installed. Neither command starts services or deploys anything. Use new local directories outside the runtime, version control and synced folders.

## 1. Publisher · Define the two releases

Create `../issuer/projects.json` in a private working directory. Supply 2–12 teams in UTF-8 JSON, at most 1 MiB. The only top-level field is `teams`. Every entry has exactly `id` and `project`. Use unique keys throughout. Keep connection settings and secrets out of this file.

```json
{
  "teams": [
    { "id": "billing", "project": "Billing" },
    { "id": "stock", "project": "Stock" }
  ]
}
```

Use distinct IDs matching `^[a-z][a-z0-9-]{0,47}$` except `constructor` and `prototype`. Project codes must also be distinct and match `^[A-Za-z0-9][A-Za-z0-9_.-]{0,47}$`. Both fields are visible to recipients.

Run `node examples/projects/publish-stages.mjs NEW_DIRECTORY PROJECTS.json ID...`. List the initial team IDs as separate arguments. Choose at least one, use each only once and leave at least one team for the expansion.

```sh
node examples/projects/publish-stages.mjs ../issuer/release ../issuer/projects.json billing
```

Check the JSON output. Expect `projects: 2`, `initial: ["billing"]` and `deployed: false`. Keep `publisher`, `versions`, `sha256` and `initialSha256` for the next step. The output contains no credentials or private paths.

The single `forge` publisher signs two immutable roots, `forge/live-portfolio@0.9.0` for Billing and `forge/live-portfolio@1.0.0` for Billing and Stock. Each transfer contains its root and the same ten shared releases. Keep `../issuer/release/catalog/forge.key` private and protect the entire issuer directory. A fresh publication creates a new key and requires a new trust decision.

## 2. Publisher and operator · Exchange files and confirm the values

Share **only these five files** from `../issuer/release/Outbox` with the authorized recipient. Preserve their bytes, including line endings.

| File                 | Purpose                              |
| -------------------- | ------------------------------------ |
| `forge.pub`          | Public key for both releases         |
| `blueprint.json`     | Full transfer for version `1.0.0`    |
| `initial.json`       | Initial transfer for version `0.9.0` |
| `SHA256.txt`         | Checksum of `blueprint.json`         |
| `initial-SHA256.txt` | Checksum of `initial.json`           |

Place the files in `../private/Outbox` on the recipient's machine. No executable adapters, credentials, operator grants or worker data travel with the design.

**Confirm the following values through a trusted channel independent of the files.** For production, authenticate the publisher's fingerprint with the approved issuer and confirm the two transfer digests, both root digests and the agreed initial membership against the release record. Someone able to replace the files could also replace the accompanying checksums. Every fingerprint and digest uses 64 lowercase hexadecimal characters.

| Publisher output    | What it identifies                               | Where to use it                            |
| ------------------- | ------------------------------------------------ | ------------------------------------------ |
| `publisher`         | Ed25519 public key, SHA-256 of DER SPKI          | `--publisher` and audit target `publisher` |
| `sha256`            | Entire `blueprint.json` file                     | `--sha256`                                 |
| `initialSha256`     | Entire `initial.json` file                       | `--initial-sha256`                         |
| `versions["0.9.0"]` | Signed initial root manifest inside its transfer | Audit target `versions["0.9.0"]`           |
| `versions["1.0.0"]` | Signed full root manifest inside its transfer    | Audit target `versions["1.0.0"]`           |

The transfer and its embedded root have different hashes. Use the two **file** hashes on the command line. Keep the two **root** hashes for `staged-targets.json` and the independent review.

## 3. Operator · Bind local services and adopt both versions

Prepare `../private/connections.json` for **all** teams using the [operator configuration and credential rules](project-destinations.md#prepare-the-operator-files). Match every ID and project code exactly. Give each team a distinct repository and room, a CI context and creator, and three separate protected credential files for reading CI, creating issues and sending room messages. Use private test destinations first. The setup checks local files. Confirm the accounts and service permissions separately.

Your team order may differ from the publisher's. Keep your local order in the audit targets for both stages. Replace `PUBLISHER_SHA256`, `FULL_FILE_SHA256` and `INITIAL_FILE_SHA256` with the independently confirmed values. Repeat the agreed initial IDs. Reserve three consecutive free ports starting at the Hub port, which defaults to 4344.

```sh
node examples/projects/staged-portfolio.mjs ../private/live ../private/connections.json billing --from ../private/Outbox --publisher PUBLISHER_SHA256 --sha256 FULL_FILE_SHA256 --initial-sha256 INITIAL_FILE_SHA256 --port 4344
```

- Always give `--from`, `--publisher`, `--sha256` and `--initial-sha256` together for adoption. Omitting all four selects local issuance and creates a new publisher key.
- If the initial transfer is stored separately, append `--initial FILE` to the complete adoption command. This replaces only the path to `initial.json`. The public key and `blueprint.json` still come from `--from`, and both file digests remain mandatory.
- On a mismatch, stop and check the exact files, release record and team list with the issuer. Keep the original pins. Use a fresh output directory for another attempt.

The recipient verifies both transfers, signatures, shared packages and expected designs. Adapter code and grants come from the recipient's local setup. The recipient needs no issuer signing key. Expect JSON fields `projects`, `port`, `publisher`, `initial`, `versions` and `deployed`. For this example check two projects, port 4344, only Billing in `initial` and `deployed: false`.

## 4. Operator · Review the existing installation before either approval

Continue in [Portfolio Audit 1.3.0, step 1](../examples/portfolio-audit/STAGES.md#1-prepare-the-installation-and-independent-expectations) **at the comparison with `live/staged-targets.json`**. Skip the generator command in that guide. The installation already exists.

1. Compare `publisher`, `initial` and both `versions` with the independent record. Add the independently approved full `teams` array to create `approved-targets.json`. Keep its order and all destinations fixed.
2. Review `live/company.json` for the initial proposal. Run `plan-stage` before approving. Capture the stopped first revision and have the witness sign it offline before requesting the expansion.
3. Propose `live/next-company.json` for the full team list. Retain the first signed checkpoint for every second-stage audit command. Review the second proposal before approval. After a successful second deployment, follow the guide to update `company.json` for stopped capture and verify both checkpoints. Keep ticket and room-message approvals separate.

For a local rehearsal, run `node qualification/staged-audit.mjs --adopt` from the matching source checkout with dependencies installed. It exercises adoption and the two-stage audit against simulated HTTP endpoints. Confirm production access, service behavior and independent custody of keys separately.

## Reader identities

[Pin each service account](../examples/portfolio-audit/READERS.md) in a private file before accepting evidence. Use `verify-stage-as` for both stages. A reader token can change between checks while the approved account stays the same. Keep the approved reader list and witness policy separate.
