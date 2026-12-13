# Bind a provider connection to the expanded resource

**Status** · Accepted for 1.12.0

## Problem

The [original portfolio exercise](0012-design.md#evidence-and-limits) checked that each project's test consumed its own Git reader. All readers shared a provider grant and read the same repository. Operators need to select a different checkout or test report for each instance while reusing the signed packages.

## Alternatives

- [Terraform provider configurations](https://developer.hashicorp.com/terraform/language/meta-arguments/providers) let a caller map provider configurations into a child module. Putting similar selectors in an OrgKit blueprint would let a publisher influence which local account an instance requests. Keep the mapping in operator policy.
- [Docker Compose secrets](https://docs.docker.com/compose/how-tos/use-secrets/) give selected services access to files mounted in containers. OrgKit can reuse the idea of explicit assignment for native adapters. Container mounts would require a new isolation and execution policy. The existing restricted runners remain ineligible.

## Decision

Select one [connection](../spec.md#resource-connections) by provider, component package and full leaf ID. Resolve exported aliases to the leaf first. Deny missing or mismatched entries. The provider grant still determines the code, destination and permitted actions. A connection supplies only the named credential sources and direct paths for this instance.

Pin those references separately from the executable. Include the selected pin when computing each workflow endpoint's identity, including its transitive inputs. A changed upstream repository reference can invalidate a pending approval. Adding an unrelated reader leaves that route's identity intact.

The worker checks its own policy and persisted binding before execution. Combining the local execution pin with the connection digest on the wire makes a 1.11 worker reject the call even if it ignores the extra field. Upgrade both ends before enabling connections. Grants without the map retain the earlier pin, lock and worker message formats.

## Consequences

The [native launcher](../../core/execute.js) passes the selected values in `ORGKIT_SECRET_<alias>` environment variables. Values behind `secrets` and `secretFiles` can rotate without changing the pin. Storing a repository path inside such a file lets a content change redirect access. Use `paths` to bind the resolved checkout or report path directly. Its contents, symlink targets and filesystem permissions can still change. Protect these locations and review pending deliveries before rotation. Moving a policy or restoring it on another host can change resolved paths and block even teardown.

The pin grants no authority by itself. Reusing the same policy and leaf IDs across Hub projects can select the same connections. A trusted native process retains the OS account's access and can disclose data in outputs or reach other readable files. Separate accounts or workers across trust boundaries. Review which leaf IDs a draft instantiates before approving it.

The [policy](../../tests/connection-policy.test.js), [local Git](../../tests/connection-runtime.test.js), [worker](../../tests/connection-worker.test.js) and [delivery](../../tests/connection-delivery.test.js) tests cover selection, rotation and rejection. The [portfolio exercise](../../qualification/portable/design.mjs) with `--separate` uses direct paths to three local repositories and their test reports. One script controls all roles.
