# 0026 · Witness delivery decisions across a staged deployment

Accepted for the standalone Portfolio Audit 1.1.0 tool.

## Problem

The original portfolio check starts with one approved revision and ends with completed issue and notice pairs. In a running business the next project may be ready while a notice still waits for approval. One operator may have rejected a different issue. Neither job has a receipt. Treating both as successful or both as failures would give the next operator the wrong instructions.

An experiment with two local Hub revisions showed a waiting job with no decision row and a rejected job with a null approval in its decision row. A rejection after dispatch can still have an external effect. The latest route table also cannot by itself prove what a particular job originally addressed.

## Decision

Extend the standalone examiner with an explicit two-stage mode. Keep the original three commands strict. Prepare two signed portfolio releases against the same ten dependencies. Provision the complete set of approved destinations and rules before the first deployment. Activate only the agreed subset. The second release adds the remaining projects. Both steps run through ordinary Hub proposals and separate approvals. The auditor has no deploy, dispatch or retry permission.

Capture the first stopped installation before anyone proposes the next revision. Require independent retention of its digest, an offline witness signature and a pinned verification key. Include the digest of **all** connection bindings. Checking only the deployed subset let the reserved credential reference for a later team change unnoticed. Compare the entire connection map at proposal two and again at capture. This detects a different reference. A changed token behind the same reference remains outside the proof.

Require the old audit chain to be an exact prefix. Recompute the first commitment over the retained database rows, including the original jobs, route epochs, worker identities and receipts. Only pristine waiting jobs may change state. Validate each new decision against the full log. After teardown, verify signatures and both sets of public decisions before contacting any service. Consult only the local reader's chosen endpoints and credentials. Confirm an existing issue even if its notice is still waiting or was rejected.

## Alternatives and limits

- [RFC 9162, section 2.1.4](https://www.rfc-editor.org/rfc/rfc9162.html#section-2.1.4) describes consistency proofs for append-only Merkle trees. This tool already has the complete bounded Hub log when taking a checkpoint. It can compare the original head at the exact row count without introducing a log service. The new operator still needs a trusted copy of that head.
- Use detached Ed25519 signatures over the saved bytes. The [OpenSSL pkeyutl](https://docs.openssl.org/3.5/man1/openssl-pkeyutl/) workflow interoperates with [Node's public key verification](https://nodejs.org/docs/latest-v24.x/api/crypto.html#cryptoverifyalgorithm-data-key-signature-callback). No private witness key needs to enter the Hub, the examiner or a publisher catalog.
- A live backup of one store cannot ensure a common boundary across independent databases. Keep the original [SQLite rollback-journal locking](https://www.sqlite.org/lockingv3.html) checks on the two service locks. Capture requires a trusted local directory, stopped services and no other writers.
- Explicitly refuse a third revision, reconfiguration of an existing destination, changes to shared contracts or worker code, unresolved dispatches, incomplete recovery and a broken chain. These cases need a separately reviewed migration. The witness signs evidence under operator custody. Signature validity alone cannot establish that the stores were truthful before capture, prove team independence or demonstrate human receipt.

See the [file rules](../spec.md#staged-portfolio-checkpoints), [operator guide](../../examples/portfolio-audit/STAGES.md) and [verification procedure](../acceptance.md#portfolio-audit-110).
