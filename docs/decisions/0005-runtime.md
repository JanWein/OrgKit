# 0005 · A portable runtime for independent contributors

**Status** · Accepted for 1.4.0

## Context

A team starting from the signed source archive first had to install the build chain, download packages and compile the browser application. A contract author or an operator with a disconnected environment may only need a working CLI, the SDK and Studio. A single executable would have to support dynamic adapter files, host-specific binaries and multiple operating systems. A container image would require an additional runtime on the contributor's machine.

## Decision

Publish a ZIP alongside the source, Python interoperability kit and CycloneDX inventory. The user supplies Node and any external tools needed by their applications. The wrapper scripts preserve the user's working directory. Native adapters retain the normal trust requirements. The CLI and SDK use their existing paths and module resolution. The distribution introduces no new contracts.

[Build](../../scripts/portable.py) from a trusted Git commit with Git, Python 3.12, Node.js 24 and npm. Run `python -B scripts/portable.py releases/build`. Only changes committed to HEAD enter the archive. Keep the output directory private until verified. The builder extracts the tracked tree into temporary storage. It performs two [clean npm installations](https://docs.npmjs.com/cli/v11/commands/npm-ci/) using the pinned lockfile with dependency lifecycle scripts disabled. The first builds Studio and its notices. The second omits development packages and executable links. The builder packages the tracked source, the generated assets and that second install. It refuses to overwrite an existing ZIP.

Studio's client libraries are needed at build time. Their bundled code and notices ship under `dist`. Starting with 1.4.0, the published npm inventory covers the release job's installed build and test dependencies as well as server dependencies. Platform-specific build tools may vary across machines. The inventory excludes external services, separately installed adapters, the Node interpreter and optional Python environments.

## Evidence and limits

The [release workflow](../../.github/workflows/verify.yml) compares two ZIP builds on one Linux runner. It extracts the first into a path containing a space, makes it read-only and runs a [separate consumer](../../qualification/portable/README.md) and the [IT project](../../examples/it-kit/README.md). A Windows runner downloads that same archive and runs both exercises without a checkout. The tag job includes the runtime ZIP in the [artifact attestation](https://docs.github.com/en/actions/how-tos/secure-your-work/use-artifact-attestations/use-artifact-attestations) after verification.

Compare the named downloads to the expected source revision. Same-run repeatability leaves independent builds, other toolchain versions and other platforms to be checked separately. Neither the ZIP nor the CLI launcher provides process isolation, trusted third-party publisher identities or remote updates. Install a new runtime alongside the previous one and rehearse transitions under local policy.
