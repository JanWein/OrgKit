# 0038 · Review nested releases and their visible outputs

## Context

A team can share a signed part and bind it in a recipient project. Its enclosing publishers still pin that particular release. Replacing just the desk in a registry cannot update the project, department, organisation or private selection. The initial local signing key is discarded after setup.

## Decision

Use additive ports for the example's two updates. [Semantic Versioning](https://semver.org/spec/v2.0.0.html) signals the intent of the minor versions. Determine the actual change by verifying signed manifests, the full lock and the executable plan. The distinction between resolution and reconstruction is also useful in [Helm's locked dependency build](https://helm.sh/docs/helm/helm_dependency_build/). A chart rebuild alone would not check the pending delivery identities held by this Hub.

The recipient opts into all three verified chains before launching a fresh installation. Sign three local selectors with one temporary key. Keep the same eight component and contract releases and their provider grants. Preserve the original default and public sample files. No schema change or long-lived private key is needed. A private operator may still choose to manage a separate persistent signing service outside this example.

A change between exact references can leave the list of upgrades to unchanged requests empty. Compare the concrete release sets. Check the recipient's added ports separately, include them in the target digest, and require the effective lock to match the pins. Operators verify the real resource plan and protected delivery routes. Re-read the proposal before submitting an approval. The Hub keeps its own revision, policy and queue checks.

## Consequences

The [exercise](../organisation-updates.md) can retain an open ticket or notice across a real signed update. New aliases affect resource revisions and can cause adapter checks, even with no change in upstream destinations. Existing evidence and compatibility with other suppliers do not follow from these version numbers. Independently issued releases arriving after setup need a distinct local trust and publication process. An existing installation cannot reconstruct its discarded key. Never silently replace its authority.
