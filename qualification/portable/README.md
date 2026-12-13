# Verify an unpacked OrgKit runtime

Use Node.js 22.13 or later and a trusted, unpacked runtime with `package.json`, `bin/orgkit.js`, the provider SDK, production dependencies and built Studio assets. Run the following command on Windows or Linux, passing the directory that contains `package.json`.

```sh
node qualification/portable/verify.mjs "PATH_TO_RUNTIME"
```

The verifier is a single file with only Node built-in imports. You can copy `verify.mjs` to an empty directory and run `node verify.mjs "../OrgKit"` from there. No checkout, build tools, package installation, credentials or external services are needed. Allow temporary files and loopback HTTP. A temporary directory junction on Windows or symbolic link on Linux makes the installed package available to the consumer's adapter as `orgkit/provider`.

With Git and Python 3.12 installed, run `node qualification/portable/adapter.mjs "PATH_TO_RUNTIME"` for the [ticket adapter exercise](../../docs/adapter-starter.md#run-the-complete-example). It checks a separate publisher repository, the generated SDK, the reviewed inventory, installation and four decisions for two Git commits. It never uses the operator's repositories or credentials.

Keep `history.mjs` and `recovery.mjs` together for the two [ticket migration](../../docs/ticket-history.md) exercises. With the same tools, run `node qualification/portable/history.mjs "PATH_TO_RUNTIME"` for a round trip or `node qualification/portable/recovery.mjs "PATH_TO_RUNTIME"` for [worker interruption and restore](../../docs/recovery.md). Add `--studio` to either for a manual two-role exercise. The automated exercises run through the public CLI and loopback HTTP with synthetic repositories and keys.

## Compare two signed portfolio versions

Run one of these commands from a trusted unpacked runtime with Node.js 24. The [German walkthrough](../../examples/project-transfer/ENTWURF.md) covers the Studio screens. The [design guide](../../docs/design.md) explains the CLI and signing process.

```sh
node qualification/portable/design.mjs .
node qualification/portable/design.mjs . --studio
node qualification/portable/design.mjs . --operate
```

The default run imports the signed `lab/review` sample and signs two local `studio/portfolio` releases. The receiving team rejects an unknown publisher and a mismatched digest. It keeps version 1.0.0 available while explicitly adopting 1.1.0. Expect `resources: [8, 12]`, `approvalRules: 6` and `providers: 0`. Design review pins dependencies without installing adapters or granting execution rights.

With `--studio`, open the printed loopback address. Paste the line below **Designer** in the private `demo-access.txt` file into **Access token** and choose **Continue**. Open **initial** for Web and Mobile, then **update** in a second tab for the version with Support. Choose **Prepare design → Review design** in each workspace. Compare **Ports and bindings** and **Workflows**. Press Ctrl+C to discard the projects and login file.

With `--operate`, install Git first and keep `operate.mjs` and `examples/project-transfer/operator.mjs` in the runtime layout. This separate automated run checks adapter bytes and installs four local grants. It approves Web, rejects Mobile and adds Support after a Hub restart. The `deployment` result records two tickets, two notices, three failed Git readers during the simulated outage and twelve healthy resources after recovery. The run removes all twelve resources. The top-level `providers: 0` refers to the original design policies.

All three groups read one commit from a shared local Git repository and maintain separate ticket queues and team logs. The script simulates publishers, recipients and approval decisions under one OS account. It provides no independent third-party validation.

## Check separate Git connections

OrgKit 1.12.0 adds two runs with one temporary Git repository and one local verification report per group. Install Node.js 24 and Git, then run either command from a trusted unpacked runtime. Web, Mobile and Support use the same signed project blueprint. The receiver binds each instance to its own `paths.REPOSITORY` and `paths.REPORT` using the full resource IDs.

```sh
node qualification/portable/design.mjs . --separate
node qualification/portable/design.mjs . --separate --studio
```

The automated run briefly renames `.git/HEAD` in the disposable Mobile repository and checks that only `source/mobile/repo` fails. A new Mobile commit stays unverified until its own report arrives. The first rejection remains in the history. Expect three repositories, four commits, six approvals, one rejection, three tickets and three notices. The `deployment` summary includes `staleReportBlocked: true`, `failedGitReaders: 1`, `healthyAfterRecovery: 12` and `removed: 12`.

The interactive run pauses after adding Support. Open the printed local URL, use the **Operator** token in the private `demo-access.txt` file and choose **company → Operations → Deliveries**. Web has finished and the Mobile request remains rejected. Compare `source/support · head.current` and `source/support · result.current` in **Actions** against the Support commit in the file. Approve `source/support/review`, process due deliveries and run **Revisions → Reconcile now**. Review `source/support/notify` separately. The [German walkthrough](../../examples/project-transfer/VERBINDUNGEN.md) shows how to verify the ticket, notice and instance IDs. Press Ctrl+C to discard the temporary workspace. The outage and follow-up commit checks run only in automated mode.

## What verify.mjs checks

1. A temporary publisher uses `create` to generate a capability, component, blueprint and signing identity. It signs an adapter using the provider SDK, exports a reviewed offline mirror, publishes a changed component locally and exports a second mirror. The publisher directory is then removed.
2. A separate consumer rejects a wrong fingerprint and verifies the initial mirror. It generates a blueprint around the published suite using `starter blueprint` and compares the draft with the expected design. Trust alone grants no permission to execute code. The consumer compares staged adapter bytes with the expected source and checks that approval fails after a deliberate edit.
3. The consumer restores the exact reviewed bytes, approves the adapter, locks version 1.0.0, reviews the plan, deploys and verifies output and health. After a reviewed snapshot update, the old lock still works. The new release needs explicit approval before a new lock and deployment can change the output to the 1.1.0 value.
4. The installed CLI starts Studio on loopback. The verifier checks the HTML, linked JavaScript and CSS against the installed assets and reads the consumer blueprint from the workspace API. It then stops Studio, destroys the deployment and checks for an empty status.

Success prints a single JSON record with `passed: true`, Node version, platform, component, versions, `registryRequests: 0` and `studio: true`. A loopback listener counts requests to the registry address advertised in the listings. A failed check exits nonzero and names the failing stage. Signing material stays in the temporary publisher directory, and cleanup runs on success and failure.

Both projects run under the same OS account with synthetic data. This exercises the installed CLI and HTTP delivery. Independent identity verification, process isolation and browser interaction require separate checks.
