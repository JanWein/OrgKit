# OrgKit Portfolio 1.0.0

[Deutsch](ANLEITUNG.md) · [Offline editor](index.html) · [Download](https://github.com/JanWein/OrgKit/releases/tag/portfolio-v1.0.0)

Follow a Git commit through a local check, a ticket and a team notice. Each project has its own checkout, report, ticket queue and channel log. The ticket and notice each need approval. Both stay in local SQLite storage. No external issue tracker or chat account is involved.

## Start the demo

Optionally verify the downloaded ZIP's build provenance before extracting it. Run this in the download directory with the [GitHub CLI](https://cli.github.com/manual/gh_attestation_verify) and network access.

```sh
gh attestation verify orgkit-portfolio-1.0.0.zip --repo JanWein/OrgKit --source-ref refs/tags/portfolio-v1.0.0 --signer-workflow JanWein/OrgKit/.github/workflows/portfolio.yml
```

Extract `orgkit-portfolio-1.0.0.zip` into a private directory. It includes the verified, unmodified OrgKit 1.12.0 runtime. Open [index.html](index.html) in a browser to edit the portfolio offline in English or German. To run Studio, use Node.js 24 and Git with local loopback access. Run all commands from the directory containing `portfolio.mjs`.

If working from source, you can set `ORGKIT_RUNTIME` to the absolute directory containing `bin/orgkit.js` in the extracted [1.12.0 runtime](https://github.com/JanWein/OrgKit/releases/tag/v1.12.0). Keep generated data and private files outside version control. Run `node portfolio.mjs --help` for the English command list.

```sh
node portfolio.mjs demo Demo
node portfolio.mjs start Demo
```

The demo creates and deploys three local test projects, Web, Mobile and Support. Expect **12 components and three pending ticket requests**. To use your own project names, save the editor download as `Portfolio.json` and use `node portfolio.mjs demo Demo Portfolio.json` for the first command. Setup takes only IDs and project names from the draft. It keeps the two approval rules per project. Always use a new directory for setup.

## Follow one commit in Studio

1. Open the address printed after `OrgKit Studio` and the file named after `Private login file`. Copy the line below **Operator** into **Access token**. Choose **Continue → betrieb**. Keep the file private. It contains both roles for this local exercise.
2. From the project menu open **Operations → Actions**. For `produkte/web`, run `head.current` and `result.current` with `{}`. Compare the project and commit and check for `success`.
3. Under **Deliveries**, inspect `produkte/web/review`. Choose **approve → Back to deliveries → Process due deliveries**. This processes all due approvals, including those outside the current view. Check **Actions → queue.recent** for one ticket and `channel.recent` for an empty log.
4. Choose **Revisions → Reconcile now**. Under **Deliveries**, inspect `produkte/web/notify`, including the ticket number and commit. Approve and process it separately. Check `channel.recent` for the notice. Use **reject** for unwanted requests.
5. Press **Ctrl+C** in the terminal. Run `node portfolio.mjs start Demo` again. The ticket, notice and remaining decisions persist. Use the new login file.

## Connect your own checkouts

Use 1–12 trusted local Git working directories. Native adapters run with your OS account's privileges. They read HEAD and existing reports. Your own trusted process runs the tests. Keep reports protected from writes by the projects under test.

Save `Portfolio.json` from the editor. Create private `Connections.json` in the editor or generate a template with blank paths.

```sh
node portfolio.mjs template Portfolio.json Connections.json
```

Give each team a distinct checkout and report using absolute paths. Use unique IDs and project codes of up to 48 characters. Start an ID with a lowercase ASCII letter and use lowercase letters, digits or hyphens. Avoid the reserved IDs `constructor` and `prototype`. A project code may also use uppercase letters, dots and underscores and may start with a digit.

```json
{
  "teams": [
    {
      "id": "web",
      "project": "Web-2",
      "repository": "C:/Git/Web",
      "report": "C:/Reports/web.json"
    }
  ]
}
```

The report must exist at setup. Supply exactly these five fields in UTF-8, at most 4096 bytes. Replace the sample commit with the full tested revision from `git rev-parse HEAD`. Use `pending`, `failure` or `success`. The `creator` field alone cannot authenticate the writer.

```json
{
  "project": "Web-2",
  "commit": "0123456789abcdef0123456789abcdef01234567",
  "creator": "local-ci",
  "context": "project/verify",
  "state": "pending"
}
```

Choose a fresh `Live` directory outside all connected checkouts. Preview the private paths and destination. After checking them, replace `INIT_DIGEST` with the printed `review` value. The digest covers the configuration, checkout identities and destination. Commits and reports can change independently.

```sh
node portfolio.mjs init Live Connections.json
node portfolio.mjs init Live Connections.json --review INIT_DIGEST
node portfolio.mjs start Live
```

**Setup stops before deployment.** Open Studio in two tabs. As **Planner**, choose **betrieb → Propose → Submit proposal**. As **Operator**, open **betrieb → Operations → Proposals**. Compare the plan with `Live/Connections.json` and `Live/installation/betrieb-policy.json` before choosing **Approve deployment**.

After each new commit or report, run **Revisions → Reconcile now**. The first matching success per project and commit requests a ticket. Later changes leave queued requests in place. Reject stale requests before processing.

At preview, confirmation and startup, the kit checks the device and inode of each checkout directory and its `.git` entry. For a worktree pointer file it also checks the file digest. These checks do not authenticate mutable contents or monitor changes while Studio runs. Reports can be replaced at the same path.

Stop Studio before backing up the whole data directory. Preserve the installation path and original checkouts. Replacing a folder or restoring to another device can block restart even at the same path. Review a new installation if the original checkout is unavailable.

## Share the installed blueprint

Stop Studio and choose a new directory outside the installation and checkouts. The preview should show 12 releases and zero adapters. Check the project identifiers and key fingerprints before replacing `SHARE_DIGEST` with this preview's `review`.

```sh
node portfolio.mjs share Live Outbox
node portfolio.mjs share Live Outbox --review SHARE_DIGEST
```

The [blueprint transfer](https://github.com/JanWein/OrgKit/blob/v1.12.0/docs/transfer.md) contains `werkstatt/betrieb@1.0.0` and its signed dependencies. Only `blueprint.json`, `keys.json`, `trust.json`, `SHA256.txt`, `forge.pub` and `werkstatt.pub` go into `Outbox`. Adapters, grants, private paths and runtime state stay behind.

`demo` and `init` generate a fresh `werkstatt` signing key per installation. Send the export's `sha256` and `fingerprints.werkstatt` to the recipient through a trusted channel independent of `Outbox`.

## Adopt a portfolio on the receiving computer

1. Use your own trusted copy of the kit. Place the received folder beside `portfolio.mjs` as `Outbox`. Obtain **both** expected values independently from the sender. Replace `HASH` with the full SHA-256 of `blueprint.json` and `FINGERPRINT` with the `werkstatt` public key fingerprint. The files inside `Outbox` alone cannot establish trust.
2. Create a new private [Connections.json](#connect-your-own-checkouts) on this computer. Match every exported `id` and `project` exactly, including case. Use the absolute paths of your own existing checkouts and reports. Choose a new `Received` directory outside the checkouts and the transfer folder.
3. Run the first command with both values as 64 lowercase hexadecimal characters each. The preview checks the archive digest, publisher keys, signed packages and project mappings. Expect `providerGrantsReceived: 0`. Stop on any mismatch. Check the local paths and destination before using the returned `review` value for `DIGEST` in the second command.

```sh
node portfolio.mjs adopt Received Connections.json --from Outbox --sha256 HASH --publisher FINGERPRINT
node portfolio.mjs adopt Received Connections.json --from Outbox --sha256 HASH --publisher FINGERPRINT --review DIGEST
node portfolio.mjs start Received
```

Adoption preserves the original package signatures. The receiver signs copies of two reviewed adapters from its own kit as `local/projects@1.0.0` and `local/check@1.0.0`. A local blueprint named `recipient/company` uses `werkstatt/betrieb@1.0.0` at node `source`.

Deployment still requires two roles. Use the new private login file. As **Planner**, choose **betrieb → Propose → Submit proposal**. As **Operator**, verify the local [connections](https://github.com/JanWein/OrgKit/blob/v1.12.0/docs/connections.md) and the proposal under **Operations → Proposals** before choosing **Approve deployment**. Follow the [ticket and notice steps](#follow-one-commit-in-studio) using `source/produkte/web` for Web, including `source/produkte/web/review` and `source/produkte/web/notify`.

To pass the original signed portfolio on unchanged, run `node portfolio.mjs share Received NextOutbox`. Check the digest against `HASH`, then repeat with `--review` and the new preview's `review` value. The local wrapper, adapters and credentials stay on the receiving computer.

### Keep withdrawals local

If you use an [operator revocation list](https://github.com/JanWein/OrgKit/blob/v1.12.0/docs/revocation.md), set `ORGKIT_REVOCATIONS` to its absolute path for each command. A withdrawal of a required package blocks both import and export, including after a preview. Unrelated withdrawals stay local. The recipient maintains a separate list. There is no automatic delivery of withdrawals between installations.

## Try the published example

The optional `orgkit-portfolio-example-1.0.0.zip` contains a signed design for `billing` (`Billing_v2.4-x`) and `stock` (`2_Stock.eu`). Use the same provenance command with this filename. Extract the example and locate `Outbox`. Use the digest and fingerprint in the [release notes](https://github.com/JanWein/OrgKit/releases/tag/portfolio-v1.0.0) to run the following command with the absolute folder path. This trial creates disposable Git repositories, exercises the receiving operator and re-exports the signed portfolio. It leaves the original files unchanged.

```sh
node configured.mjs receive "ABSOLUTE_PATH_TO_OUTBOX" HASH FINGERPRINT
```

The example and its published values share one administrator. For real deployments, confirm both values through a separate trusted channel.

## Reproduce the checks

```sh
node --test check/test.mjs
node restart.mjs
node configured.mjs
```

- The adapter tests reject malformed and duplicate fields and check replay.
- The restart test preserves a Web ticket, a Mobile rejection and a pending Support request. A fresh recipient checks 12 components and six approval rules without execution grants.
- The configured test removes its temporary sender before adoption. It rejects a wrong digest, publisher, project code or review and a changed archive. The fresh recipient uses its own checkouts and verifies that the next export has the original digest and key fingerprints.

These are local exercises under one OS account. Independent operation and external delivery remain untested.
