# 45. Verify the account reading a delivery record

## Context

A witness signs a checkpoint about deployment history. A Gitea ticket identifies its author and a Matrix message identifies its sender. None of those statements identifies the operator reading the data later. A writer's credential may have enough access to perform the same read as a designated observer. Two different token files can also represent a single account.

## Decision

[Portfolio Audit 1.3](../../examples/portfolio-audit/READERS.md) has explicit account-aware commands. The expected readers come from a separately approved [private document](../spec.md#portfolio-reader-identities) that pins the destinations, identities and filenames together. The operator confirms its byte digest independently. Editing a local credential file between invocations can renew a token for the same identity without changing historical evidence. The offline [account editor](../../examples/portfolio-audit/accounts.html) is optional. It needs no credentials and calculates the digest over the downloaded bytes. Its display alone cannot authorize an account.

Use [Gitea's authenticated user endpoint](https://github.com/go-gitea/gitea/blob/main/routers/api/v1/user/user.go) with a token permitted to read user information. Compare numeric ID and login. Compare the ticket's author ID against the approved reader IDs on that origin. Check the [Matrix account endpoint](https://spec.matrix.org/v1.15/client-server-api/#get_matrixclientv3accountwhoami) with a bearer token. Require the exact Matrix user ID and reject guest access. Never put tokens or user selectors into query strings. The account routes retain the service prefix from the exact approved resource URL. The two services can use different origins.

Validate the entire receipt or signed checkpoint, applicable witness list, local mapping and credential files before contacting either service. Probe only accounts needed for completed deliveries. Recheck all selected identities after reading records with the same credential snapshot. Intermediate changes detected in the files or witness list invalidate the check. Report counts only. The dedicated setup command checks every listed account without reading delivery records. It cannot prove a particular ticket or room is accessible.

## Alternatives and limits

Pinning token digests would force review on every token rotation without establishing the underlying identity. Reusing the issuer's configuration would let the subject of the audit choose the reader. A new gateway would add a service to run and trust. Using existing [Gitea access scopes](https://docs.gitea.com/development/api-usage/) and Matrix account lookups keeps the audit independent of the Hub.

The operator must protect local files, command selection and expected digests. Compatibility commands still accept the original unversioned configuration without verifying accounts. Account checks trust the configured services and transport. They cannot establish effective permissions, device identity, administrator independence or continuous control between observations. A changed identity after reading can invalidate a result but cannot undo the read. An account re-created on a restored server with the same identifiers may be indistinguishable. A service move or account change needs a separate trust review.

The [qualification](../acceptance.md#portfolio-audit-130) uses real local services with disposable accounts under a single administration. It covers the original portfolio and signed expansion. Nested organisational handovers and independent deployments need their own evidence.
