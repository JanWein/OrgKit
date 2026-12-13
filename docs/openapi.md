# Build an adapter from OpenAPI

A contributor can map one read operation to a new capability or implement a shared contract. The generator produces editable JSON and a small Node provider that runs without the OrgKit SDK. It creates no signing key or provider grant. Start from the repository root after `npm ci`.

## Map a new operation

Save this [mapping](../spec/mapping.schema.json) as `mapping.json` in a scratch directory one level above the checkout.

```json
{
  "apiVersion": "orgkit/openapi-v1",
  "name": "readers/gitea",
  "title": "Gitea version",
  "operationId": "getVersion",
  "fields": { "version": "/version" }
}
```

```sh
node bin/orgkit.js openapi examples/openapi/gitea.json ../mapping.json ../reader
node bin/orgkit.js check ../reader/capability.json
node bin/orgkit.js check ../reader/component.json
node bin/orgkit.js check ../reader/blueprint.json
```

The empty `select` pointer defaults to the whole response. For a list under `data`, set `"select": "/data"`. Each field is a [JSON Pointer](https://www.rfc-editor.org/rfc/rfc6901) relative to a record, so `/net~1total` selects a property named `net/total`. Limit array length with `limit`, which defaults to 100 and cannot exceed 1000. Excess rows fail the request. The importer will only create a new directory. Its output includes a starter blueprint, a `data` port, the reviewed mapping and a `build` folder with the provider and operation description. Put them under version control in your own repository. Review all query defaults and constraints before sharing. They become public manifest data.

Keep the generated `.gitattributes` and `.gitignore` in your repository. Git checks out text with LF endings and preserves the exact bytes under `build/` even with `core.autocrlf=true`. The `create` starter also preserves its signed `registries/` files and pinned `adapter.mjs`. For an existing reader, add `build/** -text` to its own `.gitattributes` before staging the original, reviewed build. Verify the bundle digest in a fresh checkout. If the bytes already changed, recover the reviewed files before publishing.

## Implement a shared standard

The [inventory standard](../examples/openapi/version.json) treats versions as opaque text. The two example documents are hand-written [OpenAPI 3.1](https://spec.openapis.org/oas/v3.1.1.html) subsets based on the [Gitea version endpoint](https://github.com/go-gitea/gitea/blob/main/routers/api/v1/misc/version.go) and [Nextcloud status endpoint](https://github.com/nextcloud/server/blob/master/status.php). Each maps a different property to `version`. They illustrate a small interface, with no promise of importing an entire vendor specification.

Create two disposable publishers outside the source tree. Store real signing keys in protected storage.

```sh
node bin/orgkit.js keygen ../inventory
node bin/orgkit.js keygen ../readers
node bin/orgkit.js publish examples/openapi/version.json ../inventory-store --key ../inventory.key
```

Create `../local-policy.json` with `{"sources":{"inventory":{"location":"inventory-store","publicKey":"inventory.pub"}},"providers":{}}`. The [mapping](../examples/openapi/gitea-mapping.json) adds an exact `contract` reference. OrgKit looks it up in your configured catalog, which can include network registries.

```sh
node bin/orgkit.js openapi examples/openapi/gitea.json examples/openapi/gitea-mapping.json ../reader-a --policy ../local-policy.json
node bin/orgkit.js openapi examples/openapi/nextcloud.json examples/openapi/nextcloud-mapping.json ../reader-b --policy ../local-policy.json
node bin/orgkit.js publish ../reader-a/component.json ../reader-store --key ../readers.key
node bin/orgkit.js publish ../reader-a/blueprint.json ../reader-store --key ../readers.key
```

Save `../provenance.json` with `entry` set to `entry.mjs`, the public HTTPS repository URL in `source`, its commit in `revision`, the builder name in `builder` and the applicable `license`. Retain the MIT notice for the template. Add `"readers":{"location":"reader-store","publicKey":"readers.pub"}` inside `sources` in your local policy.

```sh
node bin/orgkit.js bundle readers/gitea-code 1.0.0 ../reader-a/build ../reader-store --key ../readers.key --provenance ../provenance.json
node bin/orgkit.js install readers/gitea@1.0.0 readers/gitea-code@1.0.0 ../review --policy ../local-policy.json
```

Inspect both staged files and compare the reported digests and signers. Repeat the last command with `--review <digest>` using the printed review value. In the emitted policy, set `providers["readers/gitea"].destination` to the exact approved endpoint including `/api/v1/version`. HTTPS is required outside loopback. Keep that policy in the same folder and save it as `../operator.json`. Use an isolated test server. Save its independently observed response, for example `{"reported":"1.24.0"}`, in `../versions.json`.

```sh
node bin/orgkit.js exercise ../reader-a/blueprint.json data --policy ../operator.json --state ../trial --input ../versions.json
```

Structural matching checks cardinality, required fields and scalar types. Remaining constraints are checked on actual outputs. The [behavior suite](behavior.md) checks the selected value against your fixture. Run `node --test tests/openapi.test.js` for the offline exercise. The [qualification script](../qualification/openapi.mjs) repeats generation, signing, review and exercise on disposable Gitea and Nextcloud servers in CI. The automated approval there applies only to the controlled fixture.

## Boundaries

- The generator reads JSON up to 1 MiB. It selects a unique GET operation on a fixed path, a 200 JSON object or array and required scalar fields. Use direct schemas or simple local `#/components/schemas/…` references. It does not retrieve server URLs, examples or remote references. It implements a projection and does not validate the entire API specification.
- Inputs are simple form query parameters with lowercase names. Optional parameters require defaults. Do not pass credentials or sensitive data through inputs. A declared HTTP bearer scheme requires a separate `secretFiles.TOKEN` grant pointing to an operator-owned file. Public operations omit authorization. No path templates, callbacks, request bodies, pagination, mutations, events or granular OAuth scopes are generated.
- Apply and health checks read the endpoint. Confirm the GET operation is safe to repeat and authorize only the required data. Query inputs are retained for health checks. Destroy removes the local probe configuration. The provider refuses redirects, non-JSON responses and oversized bodies and projects only mapped fields. Health checks verify reachability and basic shape. Full port validation happens on apply.
- This is [trusted native execution](providers.md). A modified provider can ignore the mapping and use host privileges. Enforce egress and filesystem limits at the worker boundary. Signing binds the reviewed files to their publisher. Recheck the upstream API, mapping and new digests on upgrades.
