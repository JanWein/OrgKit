# Give each resource its own connection

The [Portfolio add-on](../examples/portfolio/README.md) sets up persistent Git checkouts and local reports using these grants. For remote operations, back up worker component binding records with the resource state. See [revocation and recovery](revocation.md).

Starting in OrgKit 1.12.0, an operator can use one reviewed adapter for several resources and supply a different checkout, report or service credential to each. In a project portfolio, Web and Mobile can both run `forge/git` with the same `REPOSITORY` alias while reading separate repositories.

Starting in 1.13.0, each connection can also select a different service URL. The [Gitea and Matrix portfolio](project-destinations.md) uses the same signed components across teams. Each operator chooses the repositories, rooms and credentials for their installation.

## Try three local projects

From a trusted [portable runtime](../START.md) or prepared checkout with Node.js 24, Git, a writable temporary directory and loopback access, run the [portfolio exercise](../qualification/portable/design.mjs).

```sh
node qualification/portable/design.mjs . --separate
```

The recipient starts with Web and Mobile, then adds Support in a reviewed update from eight to twelve resources. The first Mobile ticket request is rejected. Web gets a ticket. In the automatic run, its pending notice [blocks a teardown](deliveries.md#review-a-workflow-change), survives the upgrade and completes under its original ID. Look for `destroyBlocked: true` in `deployment.deliveryProtection`. Support gets its own ticket and notice. Taking the Mobile checkout connection offline affects only its Git reader. A new Mobile commit needs a matching report and separate approvals for the ticket and notice.

Expect three temporary repositories, four commits, six delivery approvals, one rejection, three tickets and three team notices. The three copies use the same project label, `werkstatt`. The expanded resource IDs distinguish them. The [`--operate` trial](design.md#try-a-second-recipient) uses one shared checkout. Both exercises simulate roles under one OS account, run trusted native code and keep tickets and messages locally.

### Inspect the upgrade in Studio

With a built Studio, run `node qualification/portable/design.mjs . --separate --studio`. This hands control to you just after Support is added, before its ticket decision. The automated outage and fourth commit run only in the noninteractive exercise.

1. Open the printed address, sign in as **Operator** using the private login file and select `company`. The file also lists the three commit IDs.
2. Under **Workspace operations → Actions**, invoke `source/support · head.current` and `source/support · result.current` with `{}`. Verify that the commit matches Support and the check succeeded. Compare the Web and Mobile heads.
3. In **Deliveries**, inspect `source/support/review`, approve the ticket and choose **Refresh activity → Process due deliveries**. Under **Revisions**, choose **Reconcile now**. Review and approve `source/support/notify`, then process due deliveries again.
4. Invoke `source/support · queue.recent` and `source/support · channel.recent` with `{}`. Expect one ticket and one notice. Mobile should still have neither. Press Ctrl+C in the terminal to discard the temporary project.

## Find the resource IDs

1. Run [`design`](design.md) against the approved catalog. In Studio, choose **Prepare design → Review design** in a new workspace without providers. In a configured workspace, use **Prepare release → Design only → Review design**.
2. Cards and **Inside this blueprint** in the inspector show local IDs such as `web`. Omit the decorative `#`. In **Design review → Resources and providers**, check each component's full `id`, `package` and `provider`. Expand **Ports and bindings** to follow a check's `head` input to its Git reader. In the CLI or HTTP response use `resources`.
3. Configure the [operator policy](../spec/policy.schema.json) on the host that runs the adapter. Use the exact component ID, including any wrapper such as `source/`. A public export like `source/web.head` can lead to `source/web/repo`. Use the latter ID for the connection.

The key is relative to the blueprint root. Do not prepend the Hub project name. Use 1–24 slash-separated segments, each beginning with a lowercase letter and containing up to 48 lowercase letters, digits or hyphens. Wildcards are invalid. An entry applies only to the named package under that provider. A missing entry or mismatched package denies access. Studio's port wiring and blueprint inputs cannot select a credential.

## Configure a native provider

Start with [reviewed grants](preview.md#review-a-bundle) for the approved component and adapter releases. The example uses three sibling directories, `initial`, `web` and `mobile`. In `initial/policy.json`, merge the following field into `providers["forge/git"]` before the first deployment. Preserve the runner, executable and inventory digests, package restrictions and reviewed actions. Remove any grant-level `secrets` and `secretFiles` fields, including empty objects.

```json
{
  "connections": {
    "source/web/repo": {
      "package": "forge/git",
      "paths": { "REPOSITORY": "../web/repo" }
    },
    "source/mobile/repo": {
      "package": "forge/git",
      "paths": { "REPOSITORY": "../mobile/repo" }
    }
  }
}
```

The launcher resolves each relative path from the policy directory. Each [Git reader](../examples/projects/provider.mjs) receives its own absolute checkout path as `ORGKIT_SECRET_REPOSITORY`. No intermediate file is needed.

For `providers["lab/local-check"]`, use the check IDs and the alias expected by the [report reader](../examples/project-lab/adapter.mjs).

```json
{
  "connections": {
    "source/web/check": {
      "package": "lab/local-check",
      "paths": { "REPORT": "../web/report.json" }
    },
    "source/mobile/check": {
      "package": "lab/local-check",
      "paths": { "REPORT": "../mobile/report.json" }
    }
  }
}
```

The adapter receives the absolute report path as `ORGKIT_SECRET_REPORT`, reads the JSON and checks it against the observed commit. When adding Support, add `source/support/repo` and `source/support/check` to their corresponding grants before reviewing the new deployment. Keep the existing entries unchanged.

### Choose the value for each alias

| Mapping inside a connection                       | What reaches the adapter                                                                                      |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| `"paths": {"REPORT":"../web/report.json"}`        | `ORGKIT_SECRET_REPORT` contains the absolute path. Use this for a fixed, reviewed file or directory location. |
| `"secretFiles": {"TOKEN":"../secrets/web.token"}` | `ORGKIT_SECRET_TOKEN` contains the file's contents. Use this for a mounted credential that can rotate.        |
| `"secrets": {"TOKEN":"WEB_API_TOKEN"}`            | `ORGKIT_SECRET_TOKEN` contains the value of the execution host's `WEB_API_TOKEN` variable.                    |

- A grant can contain 1–1,024 connections. Use an unversioned package name already listed in `packages`. The normal release restrictions still apply.
- Each local entry needs at least one alias or a [service URL](#choose-a-service-url). You may combine all three maps using distinct aliases. Use uppercase letters, digits and underscores, beginning with a letter, up to 63 characters. The launcher prefixes aliases with `ORGKIT_SECRET_`.
- Both `paths` and `secretFiles` resolve relative to the execution host's policy directory. For `secretFiles` the launcher reads UTF-8 before each call, strips trailing whitespace and rejects empty values, NUL characters and values longer than 8,192 UTF-16 code units. Variables referenced by `secrets` must be nonempty.
- Connections support native Node.js and Python. Container and Wasm grants cannot use this feature. A Hub running native providers directly requires `trustedLocal: true`. For remote execution put these local mappings on the worker.

### Choose a service URL

For a new deployment, add `destination` to each connection that needs a service. Here two [Gitea readers](../examples/projects/provider.mjs) share a `forge/gitea` grant on the execution host. The token files are relative to that host's policy directory.

```json
{
  "connections": {
    "projects/billing/repo": {
      "package": "forge/gitea",
      "destination": "https://git.example.org/api/v1/repos/acme/billing/",
      "secretFiles": { "TOKEN": "secrets/billing-reader.secret" }
    },
    "projects/mobile/repo": {
      "package": "forge/gitea",
      "destination": "https://git.example.org/api/v1/repos/acme/mobile/",
      "secretFiles": { "TOKEN": "secrets/mobile-reader.secret" }
    }
  }
}
```

The adapter receives the selected URL as `ORGKIT_DESTINATION` and the token as `ORGKIT_SECRET_TOKEN`. Use a trailing slash for these repository base URLs. A public service that requires no credentials can use just `package` and `destination` on a native entry. Check what the adapter actually requires.

- Use either one grant-level URL for all resources or individual URLs. Combining the two is invalid even when the URLs match. With individual URLs, an entry that omits `destination` receives no URL.
- Supply a canonical HTTPS URL of at most 512 characters. Use a lowercase host, omit the default port and include the slash after a bare host. HTTP is allowed only on `127.0.0.1`, `[::1]` or `localhost`. Some adapters impose stricter rules. Omit credentials, query strings, fragments, literal whitespace and control characters.
- Treat URLs as visible to operators. Pin exports, change reviews, workflow endpoints and delivery details can show them. Keep tokens out of paths as well as query strings. In the [portfolio setup](project-destinations.md), share the signed design separately from both hosts' policies.

## Connect a remote worker

Use matching builds on both hosts. Connections require 1.12.0 or later. Entry-specific URLs require 1.13.0 or later. Install the reviewed adapter under the [worker client's own policy](workload-identity.md#worker-setup) and configure its local entries as above. From the worker's installation, use the actual policy location.

```sh
node bin/orgkit.js connection-pins --policy worker-policy.json
```

The command reports `workerPin` and `connections` under `providers[provider]` for native grants with connections. Each reported connection contains `package`, `pin` and, when configured on that entry, `destination`. The command skips remote grants. It computes digests from the policy without running adapters or checking that the secret values, files or target accounts work.

Transfer the reviewed output through a trusted channel. Copy the provider's `workerPin` and relevant connection entries into the Hub's remote grant under `providers`. Replace the placeholders below with the approved adapter entry SHA-256 and the three corresponding lowercase hexadecimal digests. Keep existing release restrictions, provenance and action grants. This example uses a service token supplied through `ORGKIT_WORKER`.

```json
{
  "forge/git": {
    "runner": "remote",
    "endpoint": "https://worker.example.org/v1/execute",
    "tokenEnv": "ORGKIT_WORKER",
    "sha256": "ADAPTER_ENTRY_SHA256",
    "packages": ["forge/git"],
    "workerPin": "WORKER_PIN",
    "connections": {
      "source/web/repo": { "package": "forge/git", "pin": "WEB_PIN" },
      "source/mobile/repo": { "package": "forge/git", "pin": "MOBILE_PIN" }
    }
  }
}
```

For a service such as Gitea, copy each exported entry in full. Keep the public `destination` alongside the exported `pin`. If you use one shared URL instead, configure the same grant-level `destination` on both hosts. The shared URL stays outside the exported entries. The remote grant's `endpoint` is always the worker's execution address.

Repeat for the check provider if it runs remotely. Keep local alias maps and paths on the worker. The Hub needs a [worker credential](workload-identity.md#hub-setup) for the client that owns this policy. The runtime binds the worker execution pin to the selected connection on each request. The worker checks the URL and both digests against its own policy and records the resource binding before apply. A mismatch blocks execution.

## Review and rotate

Plan with the intended operator policy. Compare the remote policy entry with the worker's `connection-pins` output. Check each affected step's `connection` against `lock.connections[id]` and verify the URL on each proposed change. Confirm the repository revision or service identity at the destination before allowing writes. A successful design review checks the package graph only.

The exported `pin` covers the provider name, component package, expanded resource ID and all three alias maps. The [pin calculation](spec.md#resource-connections) hashes the ordered JSON array `["orgkit/connection-v1", provider, package, id, secrets, secretFiles, paths]` with SHA-256. Each map becomes an array of alias and reference pairs sorted by alias. An absent map becomes `[]`. File and directory references use resolved absolute paths. Environment references use variable names. Reordering aliases has no effect.

**With an entry-specific URL, the exported pin differs from the lock digest.** The Hub and worker independently hash `["orgkit/connection-destination-v1", pin, destination]` to obtain the final `connection`. Changing only that URL changes the lock digest while leaving the exported `pin` unchanged. Without an entry-specific URL, the lock uses `pin` directly. A shared grant-level URL remains part of the provider execution pin.

Secret contents stay outside the digest. The lock and resource journal store the digest. The connection is also part of workflow route checks, including upstream dependencies.

| Change                                                | Operator action                                                                                                                                                             |
| ----------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Renew a credential for the same account               | Replace the protected file atomically at the same path or update the same environment variable and restart the service that inherits it. Verify the destination and health. |
| Add a resource                                        | Add a new exact entry on the execution host. For a remote worker, copy the full exported entry into the Hub policy. Review a new plan and lock.                            |
| Add, remove or change an entry URL                    | Keep the old binding available. Use a fresh resource identity or a reviewed migration, even when the credentials stay the same.                                             |
| Change an alias, source variable, resolved path or ID | Expect a different digest even if the file contents are identical. Restore the original references for existing resources or migrate deliberately.                          |
| Lose access to a secret                               | Check the selected file and permissions or the service environment. Restore access before retrying. An adapter call can fail even after planning succeeds.                  |

**Keep the meaning of each reference stable.** A different account token under the same alias or a checkout replaced at the same path can change the target without changing the pin. A path digest does not authenticate the filesystem object or its contents. Protect the directory and verify ownership separately. Stop writers and inspect [queued deliveries](deliveries.md) before changing any target. A rejection cannot undo an external write.

## Upgrade and recover existing resources

Policies without `connections` retain their existing behavior. Before upgrading, complete [interrupted operations](recovery.md), stop writers and take a [consistent backup](operations.md#consistent-backups). Preserve policies, lock files, worker identities, approved artifacts and credential references separately. Restore relative file references under the same resolved paths.

Adding a connection to an existing unbound resource, removing its mapping or substituting a new pin is refused. A `moves` rename cannot carry a bound connection to a different ID. Rebuilding the lock alone cannot authorize reuse of existing data. Status may mark the resource unhealthy, and invocation, migration, pruning or teardown can fail while the original connection is unavailable.

For a planned change, keep the old grant usable and provision a fresh identity or deployment with separate storage. Use a [reviewed transfer](providers.md#resource-transfer) only when both implementations support it and the source and target can each be authorized. Otherwise arrange an application-specific migration. Verify data and pending deliveries before retiring the original resource. Preserve the old binding until teardown completes.

## Isolation limits

The map selects the aliases and optional URL supplied to each invocation. Provider code, allowed actions and the worker endpoint remain shared grant settings. A URL pin checks the configured string. It cannot verify the account behind a token, guarantee the service identity or restrict the adapter's network access. Native code still runs with the host account's access to files, processes and networks. Protect the policy, reference files and adapter output. Use separate accounts or workers for mutually untrusted workloads. Two projects using the same policy and expanded ID can select the same connection.
