# OrgKit 1.0

A team can publish a signed capability, substitute a compatible implementation in an existing blueprint, approve a write to an external system and recover the deployment from a checkpoint. The [v1 compatibility commitment](../GOVERNANCE.md#changes-to-this-repository) covers the documented contracts. Operators own their infrastructure, trust decisions and data.

| Start here | What you will do |
| --- | --- |
| [First deployment](../README.md#run-studio) | Build and inspect a four-component workflow locally with fictitious records. |
| [New publisher](../CONTRIBUTING.md) | Create a capability, adapter, component and reusable blueprint under a new key. |
| [Multiple publishers](preview.md#compare-publishers) | Review public identities, stage a bundle and grant execution separately. |
| [Team operation](hub.md) | Separate project permissions, deployment proposals, execution, audit and agent access. |
| [Verification](acceptance.md) | Reproduce the open-source integration, workload and recovery tests. |

## Verify a download

Download the two named files from the [1.0.0 release](https://github.com/JanWein/OrgKit/releases/tag/v1.0.0). The named ZIP is the archive produced by the verification workflow. GitHub also offers automatically generated snapshots with different bytes. Use [GitHub CLI verification](https://cli.github.com/manual/gh_attestation_verify) before extracting the named archive.

```sh
gh attestation verify orgkit-1.0.0.zip --repo JanWein/OrgKit --source-ref refs/tags/v1.0.0 --signer-workflow JanWein/OrgKit/.github/workflows/verify.yml
gh attestation verify orgkit.cdx.json --repo JanWein/OrgKit --source-ref refs/tags/v1.0.0 --signer-workflow JanWein/OrgKit/.github/workflows/verify.yml
```

Compare the source commit with a separately trusted revision, or add `--source-digest <full-commit>` to both commands. The CycloneDX file lists production npm dependencies in the release build. Review optional Python packages, base images, hosted services and publisher code separately. An attestation establishes build origin. Audit the code and configuration before granting it access.

## Connect a task calendar

This example uses an existing task calendar on [Nextcloud](https://github.com/nextcloud/docker) or [Radicale](https://radicale.org/v3.html). The [calendar component](../examples/external/calendar.json) implements the same `north/queue` capability as the SQLite inbox. The [Python adapter](../examples/external/caldav.py) speaks [CalDAV](https://datatracker.ietf.org/doc/html/rfc4791) and writes an [iCalendar VTODO](https://datatracker.ietf.org/doc/html/rfc5545). Changing the receiver leaves the export component and event format intact.

1. Create a dedicated test calendar that accepts tasks. Copy its canonical HTTPS collection URL ending in `/`. The URL must omit credentials, query strings and fragments. The server must support authenticated collection discovery, conditional creation and readback. The adapter does not follow redirects.
2. Store one line containing `username:app-password` in a private UTF-8 file outside the checkout. Use a dedicated account with access only to that collection. Restrict access to the worker user. Use a fresh stack directory outside shared or synced folders.
3. Start in the source directory with Node.js and Python 3.12. Activate a Python virtual environment so the worker can find its `python` executable. Replace the URL and credential file below with your own paths. Use a free set of three consecutive ports starting at 4330 or pass a different first port as the last argument.

```sh
npm ci
npm run build
python -m pip install -r examples/external/requirements.txt
node examples/external/calendar-stack.mjs ../calendar-stack https://calendar.example.org/dav/sales/tasks/ /secure/calendar.secret
```

4. Inspect `sales.json`, `hub.json`, `policy.json` and `publisher/policy.json` under the new directory. The [bootstrap script](../examples/external/calendar-stack.mjs) creates local signing keys, pins the worker and destination and requires two identities for deployment. Scheduled reconciliation and dispatch are off. Start the loopback services with `node bin/orgkit.js team ../calendar-stack`. The terminal prints temporary access tokens. Keep them private.
5. Sign in at [127.0.0.1:4330](http://127.0.0.1:4330) as planner, open **sales** and submit a proposal. In a separate tab sign in as operator, inspect **Workspace operations → Proposals** and approve the deployment. Open **Deliveries** and verify the collection URL and the file name and row count. Approval followed by **Process due deliveries** writes a real task. Expect one task named `Follow up on contacts.csv (3 rows)` in a fresh fixture.
6. If the response is lost, check the collection before retrying. Rotate a revoked credential by replacing the private file without changing account or destination. Retry the failed delivery and process it. The adapter reuses the delivery ID as the object name, requests creation only if absent, then checks the UID and input digest. A conflict fails closed. Teardown leaves tasks and the calendar in place. Delete test tasks separately if desired.

Use the [separate services](hub.md) for real operators. The local launcher runs all services under one OS identity. A native provider can access resources allowed to that account. Restrict network egress independently and keep publisher private keys off the worker. A configured destination controls the reviewed route and is visible to reviewers. Keep private data out of its path.

## Upgrade from 0.3

1. Stop schedulers, Hub, standby, CLI writers and workers. Save the exact old application, policies, signed artifacts, adapters, runtime dependencies, credentials, public keys and audit chain head. Take a consistent [backup](preview.md#recover-a-deployment) of control, workloads and any external stores. Keep a separate protected copy of its digest.
2. Rehearse on isolated copies with external writes disabled. Install 1.0 in a fresh directory, run `npm ci` and `npm run build` and reuse the approved policy and stores. Preserve registry keys, deployment IDs, endpoint addresses and worker client mappings. Upgrade workers and Hub together. A fresh demo generates different signing keys. It cannot replace an existing publisher.
3. A plain 0.3 single-file grant keeps its execution pin. For a remote worker with a bundle inventory, run `node bin/orgkit.js pin <provider> --policy <worker-policy.json>` on the worker side and copy the returned `workerPin` to the matching Hub provider grant. Verify the actual inventory and container separately. For a configured external destination use the same `destination` in both grants and pin the worker again. Changing those [bindings](spec.md#execution-pins) requires a newly reviewed lock. Resolve or reject obsolete deliveries before changing routes.
4. Existing publisher files stay untouched. To enable [interrupted export recovery](providers.md#durable-apply), first review the updated CSV adapter, update the approved digests on both sides and opt into `durableApply` on each grant. Do not copy a new script over a pinned executable.
5. Check the original revision, package selections, audit chain, edited records, health, event cursor and pending deliveries. Inspect a fresh plan before approving writes. Check [Metrics](hub.md#project-health-and-workload) for failures and backlog. Resume automation only after reconciling downstream effects.

**Rollback** requires stopping the new writers and restoring the saved 0.3 checkpoint and matching configuration in a fresh directory. Validate it with the old application in isolation. Record any changes after the checkpoint and reconcile them with downstream systems before reopening traffic. The [upgrade exercise](../qualification/upgrade.mjs) covers both directions using the published 0.3.0 source.

## Operating limits

Use one writer per service store on local disk. A same-host standby can take over a released Hub lease. Host loss requires restoring a checkpoint to another host. Writes made after the last backup can be lost. Measure the recovery time and tolerated data loss for your installation. The public tests use synthetic records and isolated services. They provide no independent human security assessment, commercial tenant acceptance, 24-hour availability commitment or proof of isolation for mutually hostile tenants. Read [Security](../SECURITY.md) before onboarding a publisher.
