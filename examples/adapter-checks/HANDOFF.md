# Hand off a Git-reviewed team channel

[Deutsch](UEBERGABE.md) · [Prepare Adapter Checks 1.3.0](README.md#prepare-the-kit) · [Integration test](handoff.test.mjs)

A channel author publishes a component and its adapter. A team author combines the component with a ticket tracker. The recipient checks the signed team against an independent test report and stages the exact code. No OrgKit core changes are needed.

Use Node.js 24 and Git with `git --no-lazy-fetch version` support. Work from the extracted kit with its bundled OrgKit 1.36.0. Use fresh destinations in private directories outside the adapter repository. All policies must have `"providers": {}`. The commands below use local registries. Run each role in a separately trusted environment. Generate a key only once per role. Keep each `.key` private and off the test machine. Confirm public key fingerprints and release digests through a separate trusted channel.

## 1. Author and test operator

For this example, inspect the generated project and commit it once using your Git identity.

```sh
node demo.mjs sample
git -C sample/node-channel init
git -C sample/node-channel -c core.autocrlf=false add -- adapter component.json contracts.json
git -C sample/node-channel commit -m "Review team channel"
git -C sample/node-channel rev-parse HEAD
```

Replace `COMMIT` everywhere with the full lowercase Git ID. Each subsequent role can run `node demo.mjs sample` on a clean copy of the kit to create the catalog. Supply the original repository as a separate, locally administered clone and substitute its path for `sample/node-channel`. Repeating the commit on each machine can change its ID.

```sh
node checks.mjs plan sample/node-channel channel.json --policy sample/catalog/policy.json --commit COMMIT --out plan.json
```

Inspect [the suite](channel.json), the selected commit, contract signers, file inventory and the 32 planned steps. Use the resulting `plan.json` field `approval` as `TEST_APPROVAL`. The following command **runs native adapter code**. Use synthetic data and an isolated account without secrets.

```sh
node checks.mjs run sample/node-channel channel.json --policy sample/catalog/policy.json --commit COMMIT --approve TEST_APPROVAL --state test-state --out report.json
```

Only the test operator runs this command. For [container checks](README.md#preview-and-review), add the same `--container NAME@sha256:DIGEST` to every `checks.mjs` and `handoff.mjs` invocation, starting with a fresh plan. This selects the test profile. The operator must decide deployment isolation separately.

## 2. Reviewer

Rebuild the plan independently. Confirm `TEST_APPROVAL`, the actual run and the origin of `report.json` before signing. A matching report alone cannot prove execution. The reviewer's key must differ from the publisher keys.

```sh
node orgkit-runtime-1.36.0/bin/orgkit.js keygen reviewer
node checks.mjs endorse sample/node-channel channel.json --policy sample/catalog/policy.json --commit COMMIT --approve TEST_APPROVAL --report report.json --key reviewer.key --out proof.json
node orgkit-runtime-1.36.0/bin/orgkit.js fingerprint reviewer.pub
```

Distribute `proof.json` and `reviewer.pub`. Use the independently confirmed fingerprint as `REVIEWER`. The evidence expires after 30 days.

## 3. Channel publisher

For `source`, `team` and `receive`, first run the displayed preview. Check `written: false`, the destination, policy digests, commit, evidence and selected releases. To write, repeat that exact command with `--approve DIGEST` using the **top-level** `approval` of that preview. Each phase has its own approval. No `handoff.mjs` command starts adapters or grants rights.

Use an accurate public HTTPS repository URL without credentials, query or fragment and the applicable license identifier. The example URL is illustrative. Confirm repository ownership separately.

```sh
node handoff.mjs source sample/node-channel channel.json --policy sample/catalog/policy.json --commit COMMIT --evidence proof.json --public-key reviewer.pub --fingerprint REVIEWER --source https://example.org/team/project --license MIT --out release
```

After approval, inspect the normalized manifest, five committed adapter files and provenance in `release`. Publish only those reviewed files. Uncommitted edits are ignored.

```sh
node orgkit-runtime-1.36.0/bin/orgkit.js keygen acme
node orgkit-runtime-1.36.0/bin/orgkit.js fingerprint acme.pub
node orgkit-runtime-1.36.0/bin/orgkit.js publish release/component.json acme-registry --key acme.key
node orgkit-runtime-1.36.0/bin/orgkit.js bundle acme/driver 1.0.0 release/adapter acme-registry --key acme.key --provenance release/provenance.json
```

Provide `acme-registry` and `acme.pub` to the team author and recipient. Each places these beside `sample` and builds their own `operator.json`. Replace `ACME` with the confirmed fingerprint. Use the top-level `sha256` returned by `publish` for `COMPONENT_SHA` and by `bundle` for `DRIVER_SHA`. Preserve the original `forge` entries, including the starter template.

```sh
node -e "const fs=require('node:fs'), p=require('./sample/catalog/policy.json'); p.sources.acme={location:'../../acme-registry',publicKey:'../../acme.pub',fingerprint:'ACME',snapshot:{'acme/channel@1.0.0':'COMPONENT_SHA','acme/driver@1.0.0':'DRIVER_SHA'}}; fs.writeFileSync('sample/catalog/operator.json',JSON.stringify(p,null,2),{flag:'wx'})"
node orgkit-runtime-1.36.0/bin/orgkit.js catalog --policy sample/catalog/operator.json
```

## 4. Team publisher

Keep `group/team@1.0.0` out of `operator.json` so each party can reconstruct the design. Compare both publisher fingerprints and digests in `publication`, then inspect `design.manifest` and its pinned dependencies.

```sh
node handoff.mjs team sample/node-channel channel.json --policy sample/catalog/operator.json --commit COMMIT --evidence proof.json --public-key reviewer.pub --fingerprint REVIEWER --adapter acme/driver@1.0.0 --team group/team@1.0.0 --out team.json
```

After approving the preview, use `design.review` as `TEAM_REVIEW` when signing the prepared file. The team accepts a Git revision through `head` and exports `queue` and `channel`.

```sh
node orgkit-runtime-1.36.0/bin/orgkit.js keygen group
node orgkit-runtime-1.36.0/bin/orgkit.js fingerprint group.pub
node orgkit-runtime-1.36.0/bin/orgkit.js publish team.json group-registry --key group.key --review TEAM_REVIEW
```

Check that the published `sha256` equals `TEAM_REVIEW`. Build a separate transfer policy with the confirmed fingerprint `GROUP` and that reviewed digest.

```sh
node -e "const fs=require('node:fs'), p=require('./sample/catalog/operator.json'); p.sources.group={location:'../../group-registry',publicKey:'../../group.pub',fingerprint:'GROUP',snapshot:{'group/team@1.0.0':'TEAM_REVIEW'}}; fs.writeFileSync('sample/catalog/trust.json',JSON.stringify(p,null,2),{flag:'wx'})"
```

```sh
node orgkit-runtime-1.36.0/bin/orgkit.js pack-blueprint group/team@1.0.0 team.orgkit.json --part --policy sample/catalog/trust.json
```

Expect six definitions and zero adapters. Review the export, then repeat the pack command with `--review PACK_REVIEW` using its `review` field. Send `team.orgkit.json` and `group.pub`. Confirm the export's `sha256` independently as `TRANSFER_SHA`.

## 5. Recipient

Build both policies locally as above. Transfer verification uses the public keys and pins. The team registry need not be online. You still need the independent adapter catalog, Git commit, suite and reviewer evidence. Confirm the team signer, six definitions and channel inventory before approving.

```sh
node handoff.mjs receive sample/node-channel channel.json --policy sample/catalog/operator.json --commit COMMIT --evidence proof.json --public-key reviewer.pub --fingerprint REVIEWER --adapter acme/driver@1.0.0 --team group/team@1.0.0 --transfer team.orgkit.json --sha256 TRANSFER_SHA --trust sample/catalog/trust.json --part --stage stage
```

After approval, expect `stagedVerified: true`. The five files are in `stage/code`. Save `installation.review` for a separate installation decision. Keep the approved receipt's top-level `approval` independently as `RECEIVE_APPROVAL`. For a strict comparison, reuse the exact transfer, policies, proof and stage path.

```sh
node handoff.mjs audit sample/node-channel channel.json --policy sample/catalog/operator.json --commit COMMIT --evidence proof.json --public-key reviewer.pub --fingerprint REVIEWER --adapter acme/driver@1.0.0 --team group/team@1.0.0 --transfer team.orgkit.json --sha256 TRANSFER_SHA --trust sample/catalog/trust.json --part --stage stage --received RECEIVE_APPROVAL
```

Expect `stagedVerified: true` and `receivedMatched: true`. The read-only audit accepts `--received` only in this phase and takes no `--approve`. A changed handler, withdrawn release or expired proof requires investigation. Ignore partial outputs from failed commands and use fresh destinations.

**Optional operator decision.** Only after a successful audit and separate review of the installation, replace `INSTALL_REVIEW` with `installation.review` from the approved receipt. This command **writes a new provider policy**. Inspect the returned grant before any use. Account isolation, actions, service access and deployment remain separate decisions.

```sh
node orgkit-runtime-1.36.0/bin/orgkit.js install acme/channel@1.0.0 acme/driver@1.0.0 stage --policy sample/catalog/operator.json --review INSTALL_REVIEW
```

For a complete signed project, department or organisation containing this exact team, omit `--part` on `receive` and `audit`. Confirm the complete transfer digest and extend the transfer policy with the parent signers and pins. Keep executable adapters outside the transfer. The channel proof covers one implementation. Review all other components, bindings and workflows independently.

To compare an existing stage with a later parent transfer, omit `--received RECEIVE_APPROVAL` deliberately. This checks against the supplied transfer and current operator choices. Expect `receivedMatched: false` even if the files match. Both audit modes report the reconstructed `receiveApproval` for the current inputs. A reconstruction alone cannot establish what was originally approved.

## Current authority of a reviewer

A signature still verifies when a reviewer leaves. For an operator check at every handoff, set **both** `ORGKIT_REVIEWER_POLICY` (absolute local path) and `ORGKIT_REVIEWER_POLICY_SHA256` (independently approved SHA-256 of those exact file bytes). A protected launcher supplies these settings. Never take them from a sender, a report or the adapter. Both absent preserves the original fingerprint-only procedure.

Create a separate UTF-8 JSON file in a private, operator-managed directory. Replace the placeholders before approving the file.

```json
{
  "version": 1,
  "allowed": ["REVIEWER"],
  "revoked": [],
  "expires": "YYYY-MM-DDTHH:mm:ss.sssZ"
}
```

Each list accepts up to 256 distinct lowercase SHA-256 fingerprints of Ed25519 public keys. Lists must be disjoint. No other fields are accepted. Use UTC with milliseconds and a four-digit year. Use a regular file of at most 64 KiB without hard links or symlinks. An empty `allowed` list stops all handoffs. Check the operator's clock and separately review the proposed membership, expiry and file digest before changing the trusted launcher.

```sh
export ORGKIT_REVIEWER_POLICY=/private/approved/reviewers.json
export ORGKIT_REVIEWER_POLICY_SHA256=APPROVED_FILE_DIGEST
```

```powershell
$env:ORGKIT_REVIEWER_POLICY = 'C:\OrgKit\approved\reviewers.json'
$env:ORGKIT_REVIEWER_POLICY_SHA256 = 'APPROVED_FILE_DIGEST'
```

1. Run `source`, `team`, `receive` or `audit` as before. Require `reviewerPolicy.sha256` and `reviewerPolicy.expires` in the output when relying on this control. Check the original `--fingerprint` independently. A missing file, single setting, changed digest, expired list or unauthorized signer stops the operation. Discard incomplete outputs.
2. On withdrawal, move the fingerprint from `allowed` to `revoked` and independently approve the replacement digest. Recheck the retained `audit --received`. Previously signed evidence from the withdrawn key must now fail. A refreshed list with the same authorized reviewer can still confirm the historical receipt. Current policy status is reported separately from the original decision.
3. For a new reviewer, obtain a fresh report and a separate review. An audit without `--received` can evaluate the same files against the new evidence. It cannot confirm the old approval. Repeat receipt into a fresh stage if a new approved receipt is needed.

This gate covers `handoff.mjs`. It does not change mathematical signature verification, the runtime's publisher revocations, installation or any running service. A caller who controls the launcher can omit the settings. Restoring an old policy and its digest together can restore access until expiry. Protect both against rollback, keep private keys separate, and take independent operational action on a withdrawal. The [history trial](HISTORY.md) simulates this distinction with temporary keys.
