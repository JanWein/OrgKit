# Verify an unpacked OrgKit runtime

Use Node.js 22.13 or later and a trusted, unpacked runtime with `package.json`, `bin/orgkit.js`, the provider SDK, production dependencies and built Studio assets. Run the following command on Windows or Linux, passing the directory that contains `package.json`.

```sh
node qualification/portable/verify.mjs "PATH_TO_RUNTIME"
```

The verifier is a single file with only Node built-in imports. You can copy `verify.mjs` to an empty directory and run `node verify.mjs "../OrgKit"` from there. No checkout, build tools, package installation, credentials or external services are needed. Allow temporary files and loopback HTTP. A temporary directory junction on Windows or symbolic link on Linux makes the installed package available to the consumer's adapter as `orgkit/provider`.

With Git and Python 3.12 installed, run `node qualification/portable/adapter.mjs "PATH_TO_RUNTIME"` for the [ticket adapter exercise](../../docs/adapter-starter.md#run-the-complete-example). It checks a separate publisher repository, the generated SDK, the reviewed inventory, installation and four decisions for two Git commits. It never uses the operator's repositories or credentials.

Keep `history.mjs` and `recovery.mjs` together for the two [ticket migration](../../docs/ticket-history.md) exercises. With the same tools, run `node qualification/portable/history.mjs "PATH_TO_RUNTIME"` for a round trip or `node qualification/portable/recovery.mjs "PATH_TO_RUNTIME"` for [worker interruption and restore](../../docs/recovery.md). Add `--studio` to either for a manual two-role exercise. The automated exercises run through the public CLI and loopback HTTP with synthetic repositories and keys.

## What the run checks

1. A temporary publisher uses `create` to generate a capability, component, blueprint and signing identity. It signs an adapter using the provider SDK, exports a reviewed offline mirror, publishes a changed component locally and exports a second mirror. The publisher directory is then removed.
2. A separate consumer rejects a wrong fingerprint and verifies the initial mirror. It generates a blueprint around the published suite using `starter blueprint` and compares the draft with the expected design. Trust alone grants no permission to execute code. The consumer compares staged adapter bytes with the expected source and checks that approval fails after a deliberate edit.
3. The consumer restores the exact reviewed bytes, approves the adapter, locks version 1.0.0, reviews the plan, deploys and verifies output and health. After a reviewed snapshot update, the old lock still works. The new release needs explicit approval before a new lock and deployment can change the output to the 1.1.0 value.
4. The installed CLI starts Studio on loopback. The verifier checks the HTML, linked JavaScript and CSS against the installed assets and reads the consumer blueprint from the workspace API. It then stops Studio, destroys the deployment and checks for an empty status.

Success prints a single JSON record with `passed: true`, Node version, platform, component, versions, `registryRequests: 0` and `studio: true`. A loopback listener counts requests to the registry address advertised in the listings. A failed check exits nonzero and names the failing stage. Signing material stays in the temporary publisher directory, and cleanup runs on success and failure.

Both projects run under the same OS account with synthetic data. This exercises the installed CLI and HTTP delivery. Independent identity verification, process isolation and browser interaction require separate checks.
