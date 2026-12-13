# Renewable worker credentials

Use a matching Hub and worker build from version 1.3.0 or later. The existing per-client environment secret still works. For deployments with an OAuth authorization server, a separate local agent can deliver short-lived worker access tokens through a protected file. OrgKit does not obtain or refresh tokens itself.

## Worker setup

Use a distinct audience for the worker. Assign an individual service subject and OAuth client identifier to each operator or trust boundary. Configure [worker.json](../spec/worker.schema.json) before creating the deployment.

```json
{
  "apiVersion": "orgkit/worker-v1",
  "storage": "workloads",
  "port": 4321,
  "jwt": {
    "issuer": "https://issuer.example.org/",
    "audience": "urn:example:workers:west",
    "algorithm": "ES256",
    "jwks": "issuer-public.json",
    "revoked": "revoked.json"
  },
  "clients": {
    "sales": {
      "subject": "sales-hub",
      "clientId": "sales-client",
      "policy": "sales-policy.json"
    },
    "partner": {
      "subject": "partner-hub",
      "clientId": "partner-client",
      "policy": "partner-policy.json"
    }
  }
}
```

Place public verification keys in a trusted local JWK Set or configure an HTTPS JWKS URL owned by your issuer. Each client maps to one reviewed worker policy. Do not mix service and human credentials. The example uses loopback. Use [TLS and restricted network access](hub.md) between hosts.

The client credential authenticates the Hub to the worker. Use [per-resource connections](connections.md#connect-a-remote-worker) in the client's policy when the adapter needs separate service credentials for individual components.

The worker uses a restricted [JWT access token profile](https://www.rfc-editor.org/rfc/rfc9068.html#section-4). Use a signed `at+jwt`, the configured algorithm and issuer, a single matching audience string, `sub` and `client_id` matching one configured pair, a unique nonempty string `jti` and a space-separated `scope` containing `orgkit:execute`. Include numeric `iat` and `exp` with a positive lifetime of at most 900 seconds. Keep clocks synchronized. Authorization at the worker still checks the local package policy and requested operation.

If `revoked` is configured, create a JSON array, initially `[]`. To invalidate a token before expiry, atomically replace this file with an updated array of revoked token IDs. Keep all unexpired revocations. Each JWT request reads the file again. Missing, unreadable or malformed lists reject JWT requests. Already running calls can finish. Local key sets are loaded at startup, and remote key sets can be cached. Do not rely on immediate remote key removal for revocation. Keep write access to this configuration separate from the Hub and providers.

## Hub setup

For a new remote grant under `providers` in the Hub policy, replace `tokenEnv` with this pair of fields. Keep the approved endpoint, digest, packages, worker pin and any narrower grants.

```json
{
  "workerClient": "sales",
  "tokenFile": "/run/orgkit/sales.token"
}
```

The path is relative to the Hub policy unless absolute. Supply one compact JWT per file, up to 8192 bytes. Keep files outside source control, state, backups and the adapter inventory. Restrict access to the Hub service and credential writer. For renewal, replace the file atomically with a new token for the same identity before expiry. The client reads it on each call and sends it only in the worker authorization header. Never put tokens in a blueprint or pass them to provider processes.

The request carries the expected `workerClient` outside the provider payload. The worker compares it with its authenticated mapping before authorizing an operation. The execution pin and the local address of persisted remote resources bind the client name as well as the endpoint. Switching clients or changing a legacy deployment to this mode requires an explicit migration. Preserve the old policy, credential mapping, original lock and checkpoint until you have validated the replacement. Do not change the meaning of an existing worker client ID.

## Evidence and limits

Run `node --test tests/workload.test.js tests/execution.test.js tests/hub.test.js`. The [workload test](../tests/workload.test.js) signs short-lived tokens using a disposable key. Two clients use different action policies and application data. The test verifies readback, policy denial, revocation, renewal with an unchanged lock, and isolation during teardown. This is a controlled test with a local public key set.

These are bearer tokens. A stolen token can be replayed until it expires or the worker rejects it. A token ID is used for revocation, so the same valid token can cover several requests. [Certificate-bound tokens](https://www.rfc-editor.org/rfc/rfc8705.html#section-3) and end-user delegation are outside this profile. The operator of each worker remains trusted with the data it handles. Logical client separation does not isolate native processes sharing one OS account. Use separate service identities and hosts for mutually untrusted providers. No external identity provider or independent security assessor has certified this configuration.
