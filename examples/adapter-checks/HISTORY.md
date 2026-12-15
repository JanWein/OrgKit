# Change the team channel and keep delivery receipts

[Deutsch](VERLAUF.md) · [Adapter Checks 1.3.0](README.md) · [Review and handoff](HANDOFF.md)

A Git commit opens a ticket. The team gets a notice with a delivery receipt. When the organisation changes its channel provider from Node.js to Python, the first notice must keep its original receipt. A second commit should create exactly one new ticket and one new notice.

## Try the change

Use the [verified kit](README.md#prepare-the-kit) with bundled OrgKit 1.36.0, Node.js 24, Python 3.12 with SQLite as `python`, and Git supporting `git --no-lazy-fetch version`. Work in a fresh, short extraction path. Use an isolated test account without secrets, external service credentials or a configured reviewer policy. The trial supplies its own temporary keys and policy.

Use a separate environment without `ORGKIT_REVOCATIONS`, `ORGKIT_REVIEWER_POLICY` or `ORGKIT_REVIEWER_POLICY_SHA256`. Leave operational policies in place. Approval requires all 4,918 files of the unmodified bundled runtime. When running from source, point `ORGKIT_RUNTIME` at a clean extraction of release 1.36.0. Protect the kit, executable search paths and toolchain against changes by other users.

```sh
node history-demo.mjs
```

Check `executed: false`, `providerGrantsAdded: 0`, the file hashes, permissions and automatic test actions. After review, replace `PREVIEW_SHA256` with that preview's `approval`. This authorizes **native code execution** and automated decisions for this local trial.

```sh
node history-demo.mjs --approve PREVIEW_SHA256
```

The trial runs two 32-step suites, publishes two editions to temporary local registries, checks the staged adapters and starts a loopback Hub. Git, tickets and channel data stay local. Each edition contains 7 signed definitions at team level, 9 at project level, 10 at division level and 11 at organisation level.

Look for two commits, two tickets, two notices, four delivery approvals and `remaining: 0`. The Hub blocks the change while a notice awaits approval. After migration, `preservedReference: true` confirms the first receipt survived. After teardown, the trial withdraws the first reviewer. `withdrawnBlocked: true` and `activeReceiptMatched: true` confirm that only the second handoff still passes the audit. This check leaves running deployments untouched. One operator controls all roles and synthetic data.

## Keep the example blueprints

Choose a fresh output directory and review the **export preview** separately.

```sh
node history-demo.mjs --export editions
node history-demo.mjs --export editions --approve EXPORT_APPROVAL
```

Use that preview's `approval` for `EXPORT_APPROVAL`. The approved command runs the full trial and keeps eight signed definition packs, eight public keys, `trust.json` and `SHA256SUMS.txt`. Discard incomplete outputs if the command fails. Filenames combine `team`, `project`, `division` or `company` with `1.0.0` or `1.1.0` and `.orgkit.json`. The packs carry no executable adapters or live data. Use `--part` for a team with the runtime's `unpack-blueprint`.

For this local comparison, substitute the two company file hashes from `SHA256SUMS.txt` for `OLD_SHA` and `NEW_SHA`.

```sh
node compare.mjs editions/company-1.0.0.orgkit.json OLD_SHA editions/trust.json editions/company-1.1.0.orgkit.json NEW_SHA editions/trust.json
```

The [comparison](compare.mjs) uses temporary catalogs and `review-update`. It expects two complete roots with the same name and a newer second version. It cannot compare team parts. In this example `update.resources` shows a change in release and provider for `source/division/project/desk/team` only. Bindings, workflows and exports stay the same. The comparison grants no execution rights and moves no data. For a real handoff, use independently approved policies and separately confirmed hashes. A bundle cannot establish its own trust.

For the organisation, match `update.review` against the trial's `updateReview`. The additional `comparison` digest also binds the transfers and selected trust inputs. It can differ between recipients.

## Prepare a channel

Use fresh paths. Run the first command once on each host to generate the sample catalog. Run the remaining commands on the publisher machine to sign the [contract](history.json) and [starter interface](history-reference.json).

```sh
node demo.mjs sample
node orgkit-runtime-1.36.0/bin/orgkit.js keygen records
node orgkit-runtime-1.36.0/bin/orgkit.js fingerprint records.pub
node orgkit-runtime-1.36.0/bin/orgkit.js publish history.json records-registry --key records.key
node orgkit-runtime-1.36.0/bin/orgkit.js publish history-reference.json records-registry --key records.key
```

Keep `records.key` on the publisher machine. Place `records-registry` and `records.pub` beside `sample` on each test and consumer machine. Replace `RECORDS_KEY` with the confirmed **public fingerprint**, `HISTORY_SHA` and `REFERENCE_SHA` with the respective published `sha256` values. Build a local policy alongside the original, preserving the `forge` pins and empty `providers`.

```sh
node -e "const fs=require('node:fs'), p=require('./sample/catalog/policy.json'); p.sources.records={location:'../../records-registry',publicKey:'../../records.pub',fingerprint:'RECORDS_KEY',snapshot:{'records/channel-history@1.0.0':'HISTORY_SHA','records/channel-reference@1.0.0':'REFERENCE_SHA'}}; fs.writeFileSync('sample/catalog/standard.json',JSON.stringify(p,null,2),{flag:'wx'})"
node history-suite.mjs sample/catalog/standard.json RECORDS_KEY history-suite.json
```

Create a new Node.js project. Set the component version to `1.1.0` and replace only the generated handler with [the reviewed example](history-channel.mjs). Inspect all files before committing with your Git identity.

```sh
node orgkit-runtime-1.36.0/bin/orgkit.js starter adapter acme/channel portable --from records/channel-reference@1.0.0 --language node --policy sample/catalog/standard.json
node -e "const fs=require('node:fs'), path='portable/component.json', p=JSON.parse(fs.readFileSync(path)); p.version='1.1.0'; fs.writeFileSync(path,JSON.stringify(p,null,2)+'\n'); fs.copyFileSync('history-channel.mjs','portable/adapter/handlers.mjs')"
```

```sh
git -C portable init
git -C portable -c core.autocrlf=false add -- adapter component.json contracts.json
git -C portable commit -m "Review portable channel"
git -C portable rev-parse HEAD
```

For Python, use a fresh directory, `partner/channel`, `--language python`, [history-channel.py](history-channel.py) and `adapter/handlers.py`. Keep the version and suite unchanged.

Use the full Git ID as `COMMIT` to produce `plan.json`. Review the selected contracts, inventory and expected steps.

```sh
node checks.mjs plan portable history-suite.json --policy sample/catalog/standard.json --commit COMMIT --out plan.json
```

Only after approval, replace `TEST_APPROVAL` with the plan's `approval`. This runs the committed handler natively.

```sh
node checks.mjs run portable history-suite.json --policy sample/catalog/standard.json --commit COMMIT --approve TEST_APPROVAL --state test-state --out report.json
```

Continue with [review, signing and handoff](HANDOFF.md) using this repository, suite and standard policy. Start `operator.json` from `standard.json` and use version `1.1.0` for the channel and driver in the publishing, policy and installation commands. The team requires `project` and now carries seven definitions. Set `nodes.desk.inputs.project` to match `nodes.repo.inputs.project`. The suite covers behaviour on one implementation. Run `node --test history-channel.test.mjs` to exercise transfers between the two supplied handlers beyond the 20-message view.

## Transfer contract

The live `channel` output reports ticket and message counts. The live `history` output reports `retained`. Transfer on **history** using `records/channel-history@1.0.0`. Preserve the exact field order below for the readback digest.

| Field | Rule |
| --- | --- |
| `project` | Required string matching `^[A-Za-z0-9][A-Za-z0-9_.-]{0,47}$`. One project per store. |
| `notices` | Array of 0–512 records in insertion order, oldest first. |
| 1. `delivery` | Unique string of 64 lowercase hexadecimal digits. |
| 2. `commit` | String of 40 or 64 lowercase hexadecimal digits. |
| 3. `number` | Integer from 1 to 9007199254740991 inclusive. |
| 4. `reference` | Unique opaque string of 1–128 visible ASCII characters, excluding spaces. Retain the original value. |

Reconstruct each message exactly as `PROJECT · Review ticket #NUMBER opened for commit COMMIT.` Retrying an identical delivery returns its original reference. A changed input under that ID fails. At capacity, the store rejects new deliveries and keeps existing receipts. Keep the operation journal local. Neither handler imports a legacy 1.0.0 store.

## Operator checks

Resolve outstanding deliveries on changing routes, stop writes and back up both stores. The target must be empty or contain an exact prefix of the incoming history for the same project. Stop on divergence or truncation.

Check both handoff receipts under current trust. Grant `durableApply` for each corresponding package, `migrate` for the history contract, and the same reviewed `migrationRoutes` entry on both sides. The [Hub example](history-hub.mjs) uses `migration-route` for `division/project/desk/team` and pins both component digests and the contract digest. Review read, post and deployment permissions separately.

Shared blueprints exclude one-time transfers. The [local draft](history-cutover.mjs) derives temporary private copies of the nested layers, sets `transfer: "history"` on the concrete channel and updates the parent pins. Review the migration plan, compare the returned history and resume with the signed destination without the marker. Retain the source until the destination and delivery receipts have been checked.
