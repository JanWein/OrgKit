# Design a reusable blueprint using the verified catalog

**Status** · Accepted for 1.11.0

## Problem

A team wants to combine two copies of a signed Git, ticket and chat blueprint. Each check must bind to the Git reader in its own branch of the graph. The team has the publisher keys and manifests. The organization that runs the project will choose the adapters, credentials and permitted routes.

## Alternatives

- [Terraform validate](https://developer.hashicorp.com/terraform/cli/commands/validate) checks internal consistency independently of remote state, after installing the referenced plugins and modules. Requiring installed providers for every OrgKit author would couple blueprint publication to an operator's environment.
- [Helm template](https://helm.sh/docs/helm/helm_template/) renders locally and can simulate values normally retrieved from a cluster. Inventing values for required OrgKit inputs could hide a configuration error. Keep parameters visible and check their actual values when planning.
- [Docker Compose config](https://docs.docker.com/reference/cli/docker/compose/config/) merges files and expands shorthand into an inspectable model. Showing concrete bindings helps reviewers trace data across blueprints. Publishing only the expanded view would lose ownership of nested releases and their dependency constraints.

## Decision

Expose [design](../design.md) explicitly. Reuse the [static checks for blueprint transfer](0007-blueprint-transfer.md) and [portable package selections](0003-portable-selections.md). Show the expanded resources and workflows alongside a reusable manifest. Keep provider authorization in the ordinary planning path. A denied plan or failed `prepare` must never silently become a successful design review.

Only the authoring path combines restrictions on a shared root input across branches. This catches incompatible ranges, choices and defaults while preserving existing transfer rules. The `workspace.authoring` hint lets Studio avoid requesting an execution plan in a fresh workspace without providers. It grants no permissions.

## Consequences

Authors can review wiring before any provider is installed. Catalog access may still contact configured registries. A fresh catalog can select newer releases than a running deployment. Use `prepare` with the deployment's inputs and lock when those selections matter. The manifest stays on v1. Consumers need support for the 1.2 dependency profile to enforce the pins.

The [design result](../spec.md#catalog-only-design) cannot authorize deployment or prove that a provider implements a contract. Recipients must check their own policy, supplied values and adapter behavior.

## Evidence and limits

The [portable exercise](../../qualification/portable/design.mjs) checks signed publication and adoption as a portfolio grows from two to three projects. The design phase uses separate local policies with no provider grants. The optional [operations exercise](../../qualification/portable/operate.mjs) installs reviewed adapters and tests deployment, delivery decisions and recovery. All three Git readers share one local repository, one tested commit and one test report. The script controls both Hub identities. This demonstrates separate bindings and permission checks. Independent operators and distinct upstream repositories remain untested.
