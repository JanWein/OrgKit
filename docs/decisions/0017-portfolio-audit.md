# 0017 · Compare a deployment with service records after teardown

Accepted for the optional Portfolio Audit 1.0.0 tool and OrgKit 1.15.0.

## Evidence

A matching blueprint leaves the operator's executable code, credentials and actual service records undetermined. The Hub stores delivery IDs and decisions. The worker stores ticket numbers and Matrix event IDs. The generated adapters expose only their twenty most recent records. Disconnecting a resource removes the active mapping. A recipient cannot reliably recover it by searching for similar message text later.

## Decision

Use an independent Node.js reader of the existing reference installation. The workflow records a proposed revision before approval, captures local evidence while the approved revision is still present, then compares it to retained service objects using the reader's own accounts. Keep the two expected SHA-256 values outside the installation. Keep the bearer tokens, pending proposal handle, service responses and local file paths out of the receipt.

The tool opens existing databases with [Node's read-only SQLite option](https://nodejs.org/api/sqlite.html#new-databasesyncpath-options) and keeps read transactions on both local service lease files. This relies on the [rollback journal locking model](https://www.sqlite.org/lockingv3.html). Use a stopped, trusted local installation. No claim is made for live backups, multiple hosts, WAL or concurrent file replacement. Keeping this reader outside the runtime lets it reject unrecognized schemas without changing older deployments.

Compare a [Gitea issue](https://github.com/go-gitea/gitea/blob/main/modules/structs/issue.go) by repository ID, full name, number, author and exact delivery marker. Compare a [Matrix room event](https://spec.matrix.org/latest/client-server-api/#get_matrixclientv3roomsroomideventeventid) by room, event ID, sender and content. Check the transaction ID if returned. The client never follows a redirect or takes a credential destination from the receipt alone. Retention, edits and access rights affect readback.

## Alternatives and limits

A live Hub query would require access to deployment history, actions and worker data. A new endpoint could also couple all adapters to this example's receipt format. An [in-toto statement](https://github.com/in-toto/attestation/blob/main/spec/v1/statement.md) can bind a claim to immutable subjects. That would be useful with an independently trusted witness. A maintainer-issued signature on local observations would not establish who approved a delivery or which code actually ran. The release attestation covers the verifier ZIP only.

A successful check means the supplied records agree within this profile. A party controlling the local stores can rewrite them. A matching observer response cannot identify an individual, guarantee the entire edit history or establish independent ecosystem participation. For rejected work or multiple deployment revisions, retain the original audit history and use a procedure appropriate to that deployment. Never approve work just to produce a matching receipt.
