# From a community standard to reuse by a second organization

This trial records the current commit of a project in an organization-owned SQLite journal. Reconciliation records a new distinct revision once. Operators can read the latest observation and the number of unique revisions. The source Git repository stays under the operator's control. The journal captures observed revisions, so it can miss intermediate pushes. It cannot certify who approved a change, preserve every commit or establish build provenance.

## Run the five-role trial

Use Node.js 22.13 or newer, npm, Git, Python 3.12 with SQLite, and OpenSSL 3. Set `OPENSSL_BIN` to the absolute path of OpenSSL if necessary. The launcher also checks the standard Git for Windows installation. From a development checkout run the following in a disposable, trusted environment.

```sh
npm ci
npm run exchange -- exchange.json
```

Choose a new report filename on each run or omit it to keep the report in the trial directory. The [driver](../qualification/exchange.mjs) imports only Node built-ins. It calls public CLI commands, Git, Python and OpenSSL. Its five temporary Git repositories are distinct from the OrgKit checkout. The driver starts standalone loopback registry and index processes, runs deployments in separate working directories and stops the services on exit. Each run uses different keys, ports, revisions and lock digests.

The trial prints the temporary evidence directory on success. Keep that directory private. It contains disposable signing keys, grants, application data, paths and Git histories. The optional JSON report contains public fingerprints, source commits, steps and lock digests. Share only the report after review. The [workflow](../.github/workflows/verify.yml) publishes just that file as its exchange artifact.

## What each role contributes

| Role | Repository template | Boundary exercised |
| --- | --- | --- |
| A · Standards group | [vocab](../examples/exchange/vocab/revision.json) | The [Python publisher](../examples/exchange/vocab/publish.py) signs exact UTF-8 capability bytes and a detailed listing with OpenSSL. It imports no OrgKit module and uses no OrgKit publishing command. |
| B · Git implementation | [gitops](../examples/exchange/gitops/source.mjs) | The Node provider reads the commit at HEAD. An operator provisions the repository path separately from the blueprint. |
| C · Interoperable tools | [chronicle](../examples/exchange/chronicle/journal.py) | A Python implementation uses the Git history command. A separate adapter consumes either implementation and maintains SQLite state. Reading packages from this registry requires a dedicated credential. |
| First organization | [workshop](../examples/exchange/workshop/tracking.json) | A project connects the repository to the journal. Only its declarative graph is published. |
| Second organization | [partner](../examples/exchange/partner/operations.json) | A portfolio reuses the project inside a larger graph and checks it against the alternative reader on a different repository. |

Each actor owns a different work directory, Git identity, Ed25519 key and registry process. Each active listing publisher has a separate index server. The two consumer organizations have independent policies, execution directories, SQLite databases and locks. The launcher creates the identities and performs all reviews using fixture expectations. All actors run under the same OS identity. No external publisher, user organization or security reviewer participated. The controlled exercise establishes protocol behavior. Genuine adoption requires independent participants and evidence.

## What a successful report proves

The report also records `testedSuites`. Both readers run the [same behavior cases](behavior.md) with an independently obtained Git commit and two project settings. The journal's separate vector verifies its read result and repeat behavior. A later reviewer may sign a result on an isolated verifier machine.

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

You can distribute directly without opening an issue or asking a maintainer. If you choose to report results publicly, use the [interoperability report](../.github/ISSUE_TEMPLATE/interoperability.yml) or [standards discussion](../.github/ISSUE_TEMPLATE/standard.yml). Provide public release references, behavior tested, failures and limitations. Identify the parties that actually held the keys and controlled the deployments. A second run by the same author remains a controlled reproduction.

## Implementation limits

These adapters are trusted native examples for local Git and small SQLite journals. A provider with OS access may see other resources of the same account. Do not run unfamiliar code under the identity holding private keys. Use dedicated accounts, separate machines or isolated workers, restricted credentials, tested checkpoints and independent approvals. The fixture shares the private registry's read credential between enrolled operators. Use individual workload identities at a production gateway. This trial has no cross-host isolation, external certification or assurance about scalability. See [security boundaries](../SECURITY.md).
