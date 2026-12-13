# Transfer a reviewed engineering blueprint between hosts

Run both phases from trusted checkouts of the same revision with Node.js 24, Git and `npm ci`. The [producer](produce.mjs) and [consumer](consume.mjs) run on disposable data and create their own temporary stores. Both use native providers from the trusted checkout under the account running the script. Neither phase contacts a real project or chat server. For the live service qualification, see [Git and Matrix](../projects.py).

## Producer

Choose a fresh output filename in an existing directory.

```sh
node qualification/handoff/produce.mjs handoff.json
```

The exercise deploys a three-component engineering project, checks its first review request and rejects it. It then signs `workshop/engineering@1.0.0` with the exact signer and release digest of all seven nested dependencies. Version 1.1.0 adds a configurable Git project code with the existing default. Both versions use the same local operator binding for repository access.

The producer calls `pack-blueprint` for each exact release, verifies that preview creates no file and repeats the command with the returned `--review`. Each archive contains one signed root and the same seven pinned releases. The producer checks the archive digest and scans the decoded manifests for operator settings. Neither archive includes executable adapters.

Transfer **only** `handoff.json`. Send the printed `anchor` separately through a trusted channel. This SHA-256 digest binds both unmodified CLI archives and their digests, three signed listings with the publisher keys and a producer boot marker. A digest copied from an untrusted artifact provides no independent identity check. Registry locations in listings use reserved example addresses. The listings expire after 24 hours.

## Consumer

Put the separately received hexadecimal digest in `ORGKIT_HANDOFF_ANCHOR`.

```sh
node qualification/handoff/consume.mjs handoff.json "$ORGKIT_HANDOFF_ANCHOR"
```

Use `$env:ORGKIT_HANDOFF_ANCHOR` in PowerShell. The consumer verifies the exact transfer before using its contents and exercises these checks.

1. Reject a mismatched publisher key and a wrong archive digest. Change a manifest and a signature in separate copies, recompute each archive digest and check that `unpack-blueprint` still rejects both copies.
2. Preview the 1.0.0 import with `--sha256`, then confirm with `--review`. Verify that the output policy uses local registries, the expected public keys, exact release snapshots and trust expiry dates. Verify that it grants no execution privileges. Reject a locally signed replacement with identical bytes and a different signer.
3. Load the engineering package in the consumer's larger enterprise, with its own office components and Git repository. The recipient provisions its own worker, credentials, adapter files and policy. Only the recipient's locally approved component digests can run.
4. Approve an issue and a local team notice in separate steps. Check that the read-only agent cannot approve either. The test script simulates the authorized operator.
5. Review the expanded snapshot and verify that the original policy still rejects the 1.1.0 archive. Import 1.1.0 into a separate directory under the expanded policy. Check that this import contains just 1.1.0 and its dependencies. Add the release to the live registry and check that the existing deployment stays on 1.0.0 until the operator approves the upgrade.
6. Read back the original ticket and notice. Make another commit in the temporary checkout and exercise the new project setting. Check both tickets and notices, all 13 health reports and teardown. Compare the entire original import by digest and verify that the original trust policy remains unchanged.

## CI boundaries

On GitHub Actions the producer writes `anchor` to `GITHUB_OUTPUT`. Pass it via a job output to the receiving job. Upload just the producer's JSON file to the artifact service and download to a private staging directory outside the trusted checkout. Both jobs need Linux. The consumer requires a different kernel boot ID hash, and a successful report includes `"differentBoot":true`. For a same-machine local reproduction the boot check is skipped and reported as false.

The same workflow controls both hosts and simulates all participants. A separate boot verifies a machine boundary in this exercise. Independent adoption, third-party key custody and production isolation remain unverified. The outer envelope and boot marker are specific to this exercise. The two archives use the public CLI transfer protocol. For independently operated services, see [exchange participation](../../docs/exchange.md#participate-independently) and [sharing](../../docs/sharing.md).
