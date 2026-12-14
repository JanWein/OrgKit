# 0015 · Compare signed releases before changing a local blueprint

Accepted for runtime 1.14.0.

## Problem

A project could import and inspect a signed portfolio and later import a second release. The recipient had to edit references and compare expanded graphs manually. In one test both versions had the same components, ports and workflow counts. Only the new version sent a team notice without approval.

## Options

[Semantic Versioning](https://semver.org/) describes release expectations against a declared public API. The number alone cannot show where an exported port resolves or whether a particular consumer loses an approval. [Renovate](https://docs.renovatebot.com/key-concepts/automerge/) supports dependency changes and configurable merge policies. Such a tool can suggest versions but does not have the recipient's resolved OrgKit graph and trust policy. A deployment comparison can include installed state, secrets and provider permissions. [Terraform's plan documentation](https://developer.hashicorp.com/terraform/cli/commands/plan) also describes the sensitivity of saved plans. A designer should be able to review a blueprint without deployment credentials or a saved plan.

## Decision

Reuse design expansion twice with the recipient's approved catalogs. Require an explicit selection of exact upgrades. Preserve the publisher's pins in nested releases. Compare resolved endpoints as well as logical names. Include every selected signed dependency in the review, even when the version did not change. Flag changes to forwarded values and filters without copying the literals into the report.

Studio rechecks before staging an undoable edit. A local CLI can compare two policies and write a fresh draft after checking the review digest. Neither operation changes the enclosing version. A read-only agent gets a narrow view. Keep the existing v1 manifest, deployment approval, release signing and migration processes separate.

## Consequences

The [client contract](../updates.md#client-contract) requires both versions in one project catalog for interactive use. A revoked or unavailable dependency may prevent comparison. A digest ties the preview to the inputs and verified graph at review time. It provides no durable authorization. Deployments can still differ due to their locks, configuration, policy, actual providers and external data. An operator must review those separately.
