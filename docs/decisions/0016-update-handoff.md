# 0016 · Carry reviewed package selections into an operator plan

Accepted for runtime 1.15.0.

## Evidence

A designer updated a welcome component while another branch used `relay/segment@^1.0.0`. The catalog chose 1.1.0, but the Hub preferred 1.0.0 from its previous deployment. Both were valid for the range. Comparing the list of added releases can also miss a difference when an exact reference and a range select the same release. The [Hub regression](../../tests/pinned-plan.test.js) covers a conflicting preference and a different signing key for the same bytes.

## Options

[Terraform](https://developer.hashicorp.com/terraform/language/files/dependency-lock) records provider version selections and checksums. [npm ci](https://docs.npmjs.com/cli/v11/commands/npm-ci/) rejects mismatches against the package lock. [Kubernetes](https://kubernetes.io/docs/concepts/containers/images/) supports immutable image references by digest. These approaches separate acceptable versions from specific content. In OrgKit the operator's deployment lock also covers local configuration and execution providers. A designer may have neither. A list of content hashes alone loses the association between each request, selected version and approved signer.

## Decision

Use the existing `orgkit/dependencies-v1` document for the optional [pinned update](../updates.md#pin-resolution). Reuse it even on a private root with no export. Keep the v1 publication requirement for an exported port. Check every previous pin before calculating new dependencies. Preserve requests from unchanged subtrees. One request shared across siblings must have one consistent selection. Honor the pins on signed children and reject conflicts.

Bind the complete candidate and its request mapping into the update review. Give the recipient a second SHA-256 digest for matching the saved blueprint with the deployment plan and approval proposal. The operator checks both the source of the digest and the actual plan. Operator inputs, provider grants, live destinations and the choice to replan remain local. The Hub still validates the locked selection and reviewed proposal on apply.

## Consequences

The default editor workflow and v1 documents keep their existing meaning. Only choose pinned mode for a reproducible update. Missing trusted releases can prevent a recipient from proceeding. Matching a draft cannot establish who reviewed it or whether its adapters are appropriate. The [offline Python comparison](../../examples/interop/handoff.py) checks documents supplied by an operator. Its scope excludes signatures, deployment authorization and evidence of live service behavior.
