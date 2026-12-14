# 0027 · Verify both project releases before granting service access

Accepted for OrgKit 1.24.0.

## Context

The connected project example creates a smaller portfolio and then expands it.
Previously its operator had to create the catalog locally to prepare the pair.
An author should be able to publish both designs without seeing repository URLs,
room IDs or credential files. An operator should be able to prepare the rollout
without holding the author's signing key.

## Decision

Keep the existing signed blueprint format. The author supplies the public key
and two archives. The operator confirms the fingerprint and both archive
digests through a trusted channel, and specifies the expected initial subset
and complete local team mapping. Both releases must agree with that plan.
Verify them before creating service grants. Separate archives allow a recipient
to reuse the original first release, even if it arrived earlier.

An authentic signature alone does not establish which two versions belong
together or which project may use which destination. The
[TUF specification](https://theupdateframework.github.io/specification/latest/)
distinguishes mixing versions from rollback and freeze attacks. Three explicit
pins are practical for this fixed, offline pair. They do not prove freshness.
For unattended updates, a repository would also need version and expiry
checks, authenticated metadata and a procedure for replacing keys.

## Consequences

This example supports one signer and a fixed set of service contracts. More
general designs can use OrgKit's multi-publisher catalog. Both hosts in the
[qualification procedure](../acceptance.md#runtime-1240) have a common
administrator. The test can demonstrate separation of files and service
accounts. Independent adoption still requires external participants.
