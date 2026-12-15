# Portfolio Audit 1.3.0 · Add teams in two stages

[Deutsch](STUFEN.md) · [Standalone release and checksums](https://github.com/JanWein/OrgKit/releases/tag/portfolio-audit-v1.3.0) · [Single deployment](README.md) · [Withdraw a witness key](KEYS.md) · [Confirm reader accounts](READERS.md)

Start with Billing, keep its decisions and add Stock. An offline witness signs a checkpoint of the stopped installation **before anyone requests the expansion**. The second review and checkpoint refer back to that signed file. A reader can later check completed tickets and messages even after the installation has gone away, provided the services still retain the records.

This procedure covers exactly two successive revisions of one generated `portfolio` installation, with **2–12 teams in total**. Choose at least one initial team and leave at least one for revision 2. Keep the same destinations, rules, accounts, shared packages and team order throughout. Use private test destinations first. Deployment and dispatch can create real issues and room messages.

## 1. Prepare the installation and independent expectations

Use Node.js 24 and the [OrgKit source tagged for Portfolio Audit 1.3.0](https://github.com/JanWein/OrgKit/tree/portfolio-audit-v1.3.0). You can also use the OrgKit 1.24.0 runtime for the installation. Use the separate 1.3.0 auditor for the optional witness policy. Compare the standalone ZIP's SHA-256 with the release checksum before extracting. The auditor needs no npm packages. The witness needs OpenSSL 3.

Keep separate private working directories outside the source tree, version control and synced folders. In this example `orgkit-source`, `orgkit-portfolio-audit-1.3.0` and `private` are siblings. Use fresh filenames and UTF-8 JSON with unique keys. Stop on any error or mismatch and keep generated files unchanged, including line endings.

- The **installer** prepares `private/connections.json` for **all** teams using the [operator configuration](https://github.com/JanWein/OrgKit/blob/portfolio-audit-v1.3.0/docs/project-destinations.md#prepare-the-operator-files). Provide separate protected files for CI reads, issue creation and Matrix delivery per team. Protect `live/catalog/forge.key`.
- The **planner** submits each proposal. A separate **operator** reviews and approves it, decides each delivery and stops the installation for capture. Use separate Hub sessions. The local launcher runs under one OS account, so also restrict host and file access.
- The **witness** controls a separate offline signing key. The **reader** uses independently confirmed URLs and read accounts. Keep operator credentials, original proposals and the installation local. Treat reviews and checkpoints as confidential.

From the source root, build Studio and create `private/live` once. The general syntax is `node examples/projects/staged-portfolio.mjs NEW_DIRECTORY CONFIG ID... [--port NUMBER]`. Use distinct initial IDs. Reserve three consecutive ports starting at the chosen Hub port.

```sh
umask 077
npm ci --ignore-scripts
npm run build
node examples/projects/staged-portfolio.mjs ../private/live ../private/connections.json billing --port 4344
```

Setup stages ten shared packages and two signed releases of `forge/live-portfolio`. Version `0.9.0` serves the subset in `company.json`. Version `1.0.0` serves all teams in `next-company.json`. Both use the same operator endpoints. Setup contacts no destination and reports `deployed: false`.

Before either proposal, confirm the publisher's Ed25519 fingerprint, both signed manifest hashes and the initial IDs through a trusted channel independent of the installation. Compare them with `live/staged-targets.json`. Only then copy its three fields into `private/approved-targets.json`. Add the independently approved full `teams` list in configuration order. Check numeric repository IDs, issue writers, CI contexts and creators, room IDs and sender accounts with the service owners. Keep the exact URL spelling and trailing slashes. Replace all example values.

```json
{
  "initial": ["billing"],
  "publisher": "PUBLISHER_SHA256",
  "versions": { "0.9.0": "SUBSET_MANIFEST_SHA256", "1.0.0": "FULL_MANIFEST_SHA256" },
  "teams": [
    {
      "id": "billing",
      "project": "Billing",
      "gitea": {
        "url": "https://git.example.org/api/v1/repos/acme/billing/",
        "repositoryId": 73,
        "author": "billing-issues"
      },
      "matrix": {
        "url": "https://chat.example.org/_matrix/client/v3/rooms/%21billing%3Aexample.org/",
        "sender": "@billing-bot:example.org"
      },
      "commitStatus": { "context": "orgkit/verify", "creator": "ci-bot" }
    },
    {
      "id": "stock",
      "project": "Stock",
      "gitea": {
        "url": "https://git.example.org/api/v1/repos/acme/stock/",
        "repositoryId": 84,
        "author": "stock-issues"
      },
      "matrix": {
        "url": "https://chat.example.org/_matrix/client/v3/rooms/%21stock%3Aexample.org/",
        "sender": "@stock-bot:example.org"
      },
      "commitStatus": { "context": "orgkit/verify", "creator": "ci-bot" }
    }
  ]
}
```

Keep the same approved file for both proposals. Check `policy.json`, `worker/policy.json`, `hub.json` and the reader and writer rules under `worker/check` and `worker/issues` against the [generated configuration](https://github.com/JanWein/OrgKit/blob/portfolio-audit-v1.3.0/docs/project-destinations.md#review-the-installation-and-deploy). Preserve the installation at its original path.

## 2. Prepare the witness and reader

For each revision, keep three independent values in the protected change record. Replace the placeholders in commands with **64 lowercase hexadecimal characters** each. Obtain them independently of the files under examination.

| Placeholder              | Source                                                              |
| ------------------------ | ------------------------------------------------------------------- |
| `R1_SHA256`, `R2_SHA256` | `sha256` printed by `plan-stage` before approval                    |
| `C1_SHA256`, `C2_SHA256` | `sha256` printed by `capture-stage` after shutdown                  |
| `K1_SHA256`, `K2_SHA256` | SHA-256 of the witness public key's DER SubjectPublicKeyInfo (SPKI) |

**Witness, offline.** Use a trusted Ed25519 key distinct from the publisher's. The two stages may use different witness keys. To create a fresh key for each stage, run the following in a protected offline directory with `n=1` and later `n=2`. Choose a passphrase when prompted. OpenSSL can overwrite files. Use unused names.

```sh
umask 077
n=1
openssl genpkey -algorithm ED25519 -aes-256-cbc -out "witness-$n.key"
openssl pkey -in "witness-$n.key" -pubout -out "checkpoint-$n.pub"
openssl pkey -pubin -in "checkpoint-$n.pub" -pubout -outform DER -out "checkpoint-$n.der"
openssl dgst -sha256 -r "checkpoint-$n.der"
```

Register the printed fingerprint through the separate trusted channel. Keep the canonical [SPKI public key in PEM format](https://docs.openssl.org/3.5/man1/openssl-pkey/) as `checkpoint-1.pub` or `checkpoint-2.pub`. Hashing the PEM text gives the wrong fingerprint. The private key stays offline.

**Reader.** Prepare the [versioned file](READERS.md) with separate reader accounts for **every team from the start**, including Stock. Confirm service URLs and account details independently. Keep `readers.json` and the separate token files private. Record the approved SHA-256 of the exact `readers.json` separately as `ACCESS_SHA256`. The following command checks accounts for all teams without reading tickets or messages.

```sh
node ../orgkit-portfolio-audit-1.3.0/audit.mjs check-readers approved-targets.json readers.json ACCESS_SHA256
```

Existing installations can still use `verify-stage` with an [unversioned access file](README.md#3-check-the-live-records-with-separate-accounts) and no `ACCESS_SHA256`. This skips reader identity checks. The following example uses `verify-stage-as` and the versioned file.

## 3. Approve and capture the first revision

Start the stack in a dedicated terminal from the source root.

```sh
node bin/orgkit.js team ../private/live
```

1. Open the printed Hub address in separate sessions and select **portfolio**. The planner checks the initial `company.json` then chooses **Propose → Submit proposal**.
2. The operator opens **Operations → Proposals → Configuration and release pins** for the selected proposal. Save the whole object as `private/proposal-1.json`. Keep the review ID private. Check the planner, base revision 0, release pins, four `create` operations per initial team and the two approval rules per team.
3. In a separate terminal in `private`, run the following command **before** choosing **Approve deployment**. Save the printed `R1_SHA256` separately and confirm `revision: 1` and the initial team count. Proposals expire after five minutes. If one expires or changes, repeat the review with fresh files.

```sh
node ../orgkit-portfolio-audit-1.3.0/audit.mjs plan-stage proposal-1.json approved-targets.json review-1.json
```

Approve only that proposal. Follow the [separate ticket and message decisions](https://github.com/JanWein/OrgKit/blob/portfolio-audit-v1.3.0/docs/project-destinations.md#approve-the-two-writes-separately). Under **Deliveries**, check the repository, commit and CI result before approving a ticket. **Process due deliveries** may dispatch work for other teams too. Confirm the issue in Gitea, then choose **Revisions → Reconcile now** so the notice request exists, even if it should wait. Check the room and message before approving it separately. Leave legitimate rejections intact.

Stop Hub, worker and registry with **Ctrl+C**. Keep resources intact. Capture checks the stopped stores, approved revision, audit chain, signed catalog, adapters, rules, events and worker receipts. Run this command from `private`.

```sh
node ../orgkit-portfolio-audit-1.3.0/audit.mjs capture-stage live review-1.json R1_SHA256 checkpoint-1.json
```

Record `C1_SHA256` and compare the totals with operator records. Keep the installation stopped until the witness has signed. **From this checkpoint through the second deployment, leave delivery decisions unchanged.** Pause dispatch, retries and reconciliation throughout this interval.

## 4. Sign and verify each checkpoint

Use this signing step first with `n=1` and repeat it for `n=2` after the second capture. The witness receives the review and checkpoint privately, checks both printed hashes against the independent record, inspects the embedded review, decisions and chain, and confirms the previous checkpoint for revision 2. Stop before signing if anything differs.

```sh
openssl dgst -sha256 -r "review-$n.json" "checkpoint-$n.json"
```

[Sign the entire checkpoint file](https://docs.openssl.org/3.5/man1/openssl-pkeyutl/#ed25519-and-ed448-algorithms), including its final newline. The detached signature is 64 raw bytes. Do not reformat the JSON, prehash it or convert the signature to text.

```sh
openssl pkeyutl -sign -rawin -inkey "witness-$n.key" -in "checkpoint-$n.json" -out "checkpoint-$n.sig"
openssl pkeyutl -verify -rawin -pubin -inkey "checkpoint-$n.pub" -in "checkpoint-$n.json" -sigfile "checkpoint-$n.sig"
```

Give the authorized operator and reader the exact checkpoint, public key and signature. Keep the first set for all subsequent commands. The reader works in a separate private directory beside their copy of the auditor. Planning and capture work offline. Record verification contacts services for completed deliveries.

```sh
node ../orgkit-portfolio-audit-1.3.0/audit.mjs verify-stage-as checkpoint-1.json C1_SHA256 checkpoint-1.pub K1_SHA256 checkpoint-1.sig readers.json ACCESS_SHA256 R1_SHA256
```

## 5. Add the remaining teams and verify the link

Restart the same stack. As planner open **Code**, replace the entire draft with `live/next-company.json`, select **Update canvas**, then **Propose → Submit proposal**. Leave `live/company.json` untouched for now. The Hub uses the active revision. The equivalent planner API call is `POST /v1/projects/portfolio/plan` with the parsed next blueprint as `root` and `propose` set to `true`.

As operator, save `proposal-2.json` as before. Expect base revision 1, `check` for retained resources and `create` for new ones. Confirm the original endpoints and bindings. Each of the next three audit commands requires the five arguments for the signed first checkpoint in the order shown. Run the review in `private`.

```sh
node ../orgkit-portfolio-audit-1.3.0/audit.mjs plan-stage proposal-2.json approved-targets.json review-2.json checkpoint-1.json C1_SHA256 checkpoint-1.pub K1_SHA256 checkpoint-1.sig
```

Confirm revision 2 and the full team count. Record `R2_SHA256` **before approval**. Approve the reviewed proposal. Confirm revision 2 and preserved decisions before processing any new work. Recheck each waiting delivery separately. Stop all three services again.

Only after successful deployment, compare `next-company.json` with the reviewed second root. Preserve the initial root, then copy the approved bytes into `company.json` for the stopped installation check. From `private` run each command separately and stop on error.

```sh
cp live/company.json company-initial.json
cp live/next-company.json live/company.json
cmp live/company.json live/next-company.json
node ../orgkit-portfolio-audit-1.3.0/audit.mjs capture-stage live review-2.json R2_SHA256 checkpoint-2.json checkpoint-1.json C1_SHA256 checkpoint-1.pub K1_SHA256 checkpoint-1.sig
```

Record `C2_SHA256`. Repeat the offline signature step with `n=2`. The reader checks the second checkpoint first in the argument list, with the original first checkpoint last.

```sh
node ../orgkit-portfolio-audit-1.3.0/audit.mjs verify-stage-as checkpoint-2.json C2_SHA256 checkpoint-2.pub K2_SHA256 checkpoint-2.sig readers.json ACCESS_SHA256 R2_SHA256 checkpoint-1.json C1_SHA256 checkpoint-1.pub K1_SHA256 checkpoint-1.sig
```

## Interpret the results

Run `node qualification/staged-audit.mjs` from the prepared source tree to reproduce the [local trial](https://github.com/JanWein/OrgKit/blob/portfolio-audit-v1.3.0/qualification/staged-audit.mjs). It uses a real Hub, registry and worker with simulated Gitea and Matrix endpoints and local test identities. Billing rejects the first ticket request. A later successful commit gets a ticket and a waiting notice. After expansion the original notice completes and Stock gets a ticket and notice following CI success.

| revision | teams | pairs | waiting | rejected |
| -------- | ----- | ----- | ------- | -------- |
| 1        | 1     | 0     | 1       | 1        |
| 2        | 2     | 2     | 0       | 1        |

- `teams` counts active teams, `pairs` counts completed ticket and notice pairs. `waiting` and `rejected` count individual jobs. Totals are cumulative. A pristine waiting request or a rejection before approval and dispatch is admissible. A failed, in-flight, approved but undispatched or ambiguous write requires investigation. Never replay a delivery to improve the report.
- Verification checks the Gitea repository and issue for each completed ticket, including tickets whose notice waits or was rejected. Only completed notices cause a Matrix event lookup. A waiting or rejected ticket causes no request. With no completed tickets there are no remote requests. All reader settings still need to validate. `verify-stage-as` adds `readers` with account counts for Gitea and Matrix. With the decisions above, expect one Gitea reader and no Matrix readers at revision 1, then two readers per service at revision 2.
- Limits apply across all teams. Allow 1,000 records including waiting and rejected ticket requests, 2,000 jobs, 20,000 events, 100,000 audit rows, 1 MiB per JSON file and the original SQLite `delete` journal mode. GETs have a five-second timeout and 1 MiB response limit. Redirects, missing records, redactions or visible Matrix replacements prevent confirmation.
- Capture requires an uninterrupted history with no failed deployment, paused recovery, teardown or third revision. The second capture rechecks the first audit chain prefix, original routes, resources, requests and receipts. Only requests that were waiting can progress.
- A witness signature binds the recorded bytes to a trusted key. It cannot prove who controlled the key, whether storage was truthful before signing, continuous execution, independent CI results, absence of duplicate writes or that a message was read. Preserve mismatches and escalate them to the operator.
