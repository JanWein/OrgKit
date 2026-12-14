# From a community standard to reuse by a second organization

This trial records the current commit of a project in an organization-owned SQLite journal. Reconciliation records a new distinct revision once. Operators can read the latest observation and the number of unique revisions. The source Git repository stays under the operator's control. The journal captures observed revisions, so it can miss intermediate pushes. It cannot certify who approved a change, preserve every commit or establish build provenance.

## Run the five-repository trial

Use Node.js 22.13 or newer, npm, Git, Python 3.12 with SQLite, and OpenSSL 3. Set `OPENSSL_BIN` to the absolute path of OpenSSL if necessary. The launcher also checks the standard Git for Windows installation. From a development checkout run the following in a disposable, trusted environment.

```sh
npm ci
npm run exchange -- exchange.json
```

Choose a new report filename on each run or omit it to keep the report in the trial directory. The [driver](../qualification/exchange.mjs) imports only Node built-ins. It calls public CLI commands, Git, Python and OpenSSL. Its five temporary Git repositories are distinct from the OrgKit checkout. The driver starts standalone loopback registry and index processes, runs deployments in separate working directories and stops the services on exit. Each run uses different keys, ports, revisions and lock digests.

The trial prints the temporary evidence directory on success. Keep that directory private. It contains disposable signing keys, grants, application data, paths and Git histories. The optional JSON report contains public fingerprints, source commits, steps and digests. Share only the report after review. The [workflow](../.github/workflows/verify.yml) uploads `exchange.json` and the standalone Python kit.

### Optional Python check

With OrgKit 1.17.0, a second verifier can check both signed Git reader statements offline. From the checkout root, activate a fresh Python 3.12 virtual environment and install the [Python reader](../examples/interop/README.md#verify-a-reviewers-endorsement) dependency.

```sh
python -m pip install --only-binary=:all: -r examples/interop/requirements.txt
```

Set `ORGKIT_EVIDENCE_PYTHON` to the absolute path of that environment's interpreter for the run. In a POSIX shell use

```sh
ORGKIT_EVIDENCE_PYTHON="$(command -v python)" npm run exchange -- checked.json
```

In PowerShell use

```powershell
$env:ORGKIT_EVIDENCE_PYTHON = (Get-Command python -CommandType Application | Select-Object -First 1).Source
npm run exchange -- checked.json
Remove-Item Env:ORGKIT_EVIDENCE_PYTHON
```

Expect `behaviorEvidence.pythonVerified` to be true in `checked.json`. Leaving the variable unset skips only this extra check. Both Git readers still run, including the Python implementation.

## What each role contributes

| Role | Repository template | Boundary exercised |
| --- | --- | --- |
| A · Standards group | [vocab](../examples/exchange/vocab/revision.json) | The [Python publisher](../examples/exchange/vocab/publish.py) signs exact UTF-8 capability bytes and a detailed listing with OpenSSL. It imports no OrgKit module and uses no OrgKit publishing command. |
| B · Git implementation | [gitops](../examples/exchange/gitops/source.mjs) | The Node provider reads the commit at HEAD. An operator provisions the repository path separately from the blueprint. |
| C · Interoperable tools | [chronicle](../examples/exchange/chronicle/journal.py) | A Python implementation uses the Git history command. A separate adapter consumes either implementation and maintains SQLite state. Reading packages from this registry requires a dedicated credential. |
| First organization | [workshop](../examples/exchange/workshop/tracking.json) | A project connects the repository to the journal. Only its declarative graph is published. |
| Second organization | [partner](../examples/exchange/partner/operations.json) | A portfolio reuses the project inside a larger graph and checks it against the alternative reader on a different repository. |

Each of these five actors owns a different work directory, Git identity, Ed25519 key and registry process. Each active listing publisher has a separate index server. The two consumer organizations have independent policies, execution directories, SQLite databases and locks.

## Follow a signed review

The second organization runs both Git readers against the same commit and two project settings. Each [release statement](behavior.md#releases-v1) covers a component, its adapter and the shared contract. Follow the statements in the trial directory.

1. The `reviewer` directory uses the first organization's approved catalog without provider grants. A separate reviewer key signs each statement after `review-statement` checks the catalog and returns the digest to endorse. The driver removes the temporary reviewer private key after these checks.
2. The `recipient` directory uses the second organization's catalog without provider grants. It rejects an incorrect reviewer fingerprint, then verifies each proof with `evidence --catalog-only`. This checks the selected releases, publisher identities, suite and fixtures. It requires registry access and skips installation checks.
3. The second organization also verifies both proofs against its installed adapters and execution pins. After the Node reader upgrade, the old proof fails the installation check. The unchanged Python reader's proof still passes. Verification never invokes a provider.

Check `behaviorEvidence.reviewer` and the two entries in `behaviorEvidence.readers` in the report. Expect `catalogVerified`, `installationVerified`, `wrongReviewerBlocked` and `oldAdapterBlocked` to be true. The optional Python verifier compares each signature with the supplied statement and digest. It does not resolve a catalog or repeat the workload.

The launcher creates all keys and performs all reviews under one OS identity. The reviewer and recipient directories simulate separate responsibilities. This controlled exercise cannot demonstrate independent adoption or establish who observed the run.

### Replay one proof offline

After the trial stops its registries, run the following from the checkout root with the Python dependency installed. Replace `TRIAL` with the printed directory. In its `report.json`, use the `review` for `gitops/source@1.0.0` under `behaviorEvidence.readers` as `REVIEW_SHA256` and `behaviorEvidence.reviewer` as `REVIEWER_SHA256`.

```sh
python -B examples/interop/evidence.py "TRIAL/recipient/gitops-source-proof.json" "TRIAL/reviewer/gitops-source-statement.json" REVIEW_SHA256 "TRIAL/recipient/reviewer.pub" REVIEWER_SHA256
```

Expect three subjects, three publisher entries, one adapter and two cases. The report supplies both expected values for this exercise. In a real exchange, obtain them independently of the sender.

## What a successful report proves

The report also records the shared reader suite and the journal suite in `testedSuites`. The journal's separate vector verifies its read result and repeat behavior.

1. A introduces `vocab/revision` and `vocab/history` and signs the registry and listing formats independently.
2. B searches for the standard, verifies it through a separately supplied public key fingerprint and publishes a provider and component.
3. C discovers the same contracts and publishes a second implementation and the consuming journal. Anonymous reads fail.
4. The first organization searches three independent indexes. Its first plan fails without executable permissions. The driver checks the signer, release digest and staged code against fixture sources before issuing local grants.
5. The first deployment observes the exact commit ID of its own Git repository and one journal entry.
6. The first organization publishes the successful composition in its own namespace.
7. The second organization discovers and deploys a larger composition. Its separate reader, journal output and governed read action agree.
8. B and C commit and publish minor updates independently. The updates add an absolute-path check and a SQLite index. The earlier consumer policy still selects the original releases.
9. The second organization reviews the new snapshots. Component upgrades fail until the matching adapters are approved. After a second Git commit, both observers agree and the journal retains the two entries. The first installation still runs with its original lock.
10. Recursion, wrong capability bindings, an unknown package, a publish attempt using another registry's credential, an immutable rewrite and an invalid export are all refused.
11. The source temporarily becomes unavailable. After recovery the retry preserves the observed count. The first organization publishes a replacement blueprint. The second operator explicitly reviews removal of the earlier reader. With all registries stopped, an unlocked plan fails while both locked deployments can use their recorded manifests. A changed root cannot borrow an old lock.

## Participate independently

Start in a repository you control. Read [the open formats](spec.md), the [provider protocol](providers.md) and [independent index guide](market.md). Choose one of these small contributions.

- **Domain expert** · Publish an alternative revision contract with precise semantics for merges or tag identities. Provide a mapping with examples that must fail.
- **Developer** · Implement the reader using another library or runtime. Compare the output on a new repository, a second commit, a detached HEAD and an unavailable checkout. Keep private repository details out of outputs.
- **Tool author** · Use the Python publisher as a small signing example. Build a client in another language that can verify releases without running provider code. Reuse the public fixtures and test duplicate names and changed digests.
- **Operator** · Run an independent read-only index. Consume someone else's signed blueprint with separately verified keys, isolate its providers and test a compatible change and rollback in an installation you control.
- **Reviewer** · Use your own trusted catalog and a signing key distinct from every release publisher. Check the observed run, test data and execution environment before signing. Give consumers a way to confirm your public key fingerprint independently of the proof.

You can distribute directly without opening an issue or asking a maintainer. If you choose to report results publicly, use the [interoperability report](../.github/ISSUE_TEMPLATE/interoperability.yml) or [standards discussion](../.github/ISSUE_TEMPLATE/standard.yml). Provide public release references, behavior tested, failures and limitations. Identify the parties that actually held the keys and controlled the deployments. A second run by the same author remains a controlled reproduction.

## Implementation limits

These adapters are trusted native examples for local Git and small SQLite journals. A provider with OS access may see other resources of the same account. Do not run unfamiliar code under the identity holding private keys. Use dedicated accounts, separate machines or isolated workers, restricted credentials, tested checkpoints and independent approvals. The fixture shares the private registry's read credential between enrolled operators. Use individual workload identities at a production gateway. This trial has no cross-host isolation, external certification or assurance about scalability. See [security boundaries](../SECURITY.md).
