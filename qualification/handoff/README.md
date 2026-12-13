# Transfer a reviewed engineering blueprint between hosts

Run both phases from trusted checkouts of the same revision with Node.js 24, Git and `npm ci`. The [producer](produce.mjs) and [consumer](consume.mjs) run on disposable data and create their own temporary stores. Both use native providers from the trusted checkout under the account running the script. Neither phase contacts a real project or chat server. For the live service qualification, see [Git and Matrix](../projects.py).

## Producer

Choose a fresh output filename in an existing directory.

```sh
node qualification/handoff/produce.mjs handoff.json
```

The exercise deploys a three-component engineering project, checks its first review request and rejects it. It then signs `workshop/engineering@1.0.0` with the exact signer and release digest of all seven nested dependencies. Version 1.1.0 adds a configurable Git project code with the existing default. Both versions use the same local operator binding for repository access.

Transfer **only** `handoff.json`. Send the printed `anchor` separately through a trusted channel. This SHA-256 digest binds the whole transfer, including the public keys. A digest copied from an untrusted artifact provides no independent identity check. The single test file carries three signed listings, nine signed release records with their manifests and a producer boot marker. Registry locations in listings use reserved example addresses. The consumer reconstructs the snapshots locally. The listings expire after 24 hours.

## Consumer

Put the separately received hexadecimal digest in `ORGKIT_HANDOFF_ANCHOR`.

```sh
node qualification/handoff/consume.mjs handoff.json "$ORGKIT_HANDOFF_ANCHOR"
```

Use `$env:ORGKIT_HANDOFF_ANCHOR` in PowerShell. The consumer verifies the exact transfer before using its contents and exercises these checks.

1. Reject a mismatched publisher key, wrong release signature and changed manifest. Verify the signed releases and check that trusting them alone grants no execution privileges. Reject a locally signed replacement with identical bytes and a different signer.
2. Load the engineering package in the consumer's larger enterprise, with its own office components and Git repository. The recipient provisions its own worker, credentials, adapter files and policy. Only the recipient's locally approved component digests can run.
3. Approve an issue and a local team notice in separate steps. Check that the read-only agent cannot approve either. The test script simulates the authorized operator.
4. Review the expanded snapshot and check the existing deployment stays on 1.0.0. Propose and approve 1.1.0. Read back the original ticket and notice. Make another commit in the temporary checkout and exercise the new project setting. Check both tickets and notices, all 13 health reports and teardown.

## CI boundaries

On GitHub Actions the producer writes `anchor` to `GITHUB_OUTPUT`. Pass it via a job output to the receiving job. Upload just the producer's JSON file to the artifact service and download to a private staging directory outside the trusted checkout. Both jobs need Linux. The consumer requires a different kernel boot ID hash, and a successful report includes `"differentBoot":true`. For a same-machine local reproduction the boot check is skipped and reported as false.

The same workflow controls both hosts and simulates all participants. A separate boot verifies a machine boundary in this exercise. Independent adoption, third-party key custody and production isolation remain unverified. These scripts implement a controlled fixture around the existing registry, catalog and approval APIs. For independently operated services, see [exchange participation](../../docs/exchange.md#participate-independently) and [sharing](../../docs/sharing.md).
