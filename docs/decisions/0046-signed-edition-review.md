# 46. Compare two signed blueprints before adopting either

## Context

An IT project can retain its ticket and notification interfaces while a nested
team replaces a provider and changes its signing key. Conversely an organization
can expose another name for an existing port without touching any workflow.
A diff of the outer JSON alone explains neither case.

Studio previously opened unsigned drafts or locally available releases. Its
normal draft path also restores saved work and can start planning. A recipient
may have only two transfer files, approved public keys and no installed catalog.
A desk may still need a Git revision port from a future parent.

## Decision

Give the existing Studio server a separate local review mode. Use the same
verified transfer reader, symbolic design traversal and change comparison in
the CLI. Verify each archive under its own operator policy before comparing
the results. Follow signed pins in that archive alone. Combining catalogs can
silently change the concrete contract chosen for a range on a parent port.
Keep the selected identity explicit at every detached boundary.

The [File API](https://www.w3.org/TR/FileAPI/#blob-section) supports sending
the original bytes as a Blob. Re-encoding JSON could mask a noncanonical
transfer. A multipart parser or base64 JSON envelope would add work and expand
the ordinary request budget. A single binary request instead carries one or
two bounded archives. [RFC 9530](https://httpwg.org/specs/rfc9530.html#section-2)
defines a digest over HTTP content. Here each expected value comes from the
operator for one specific file, even when two files share a message. The two
file pins are explicit application parameters. No new signature format is
needed. The [TUF specification](https://theupdateframework.github.io/specification/latest/)
addresses repository freshness and rollback. This comparison can intentionally
include an older trusted release and makes no assertion about the latest version.

Compare resources and workflow routes by path. Prefer explicit evidence of
additions and removals to inferring data moves. Show changed defaults and
mappings by field name only. The report fingerprint is scoped to the review
profile. An explicit draft request repeats the verification and comparison.
The resulting locally named parent pins its child and forwards the child's
public ports. A detached part stays detached. The separately approved unpack,
binding, migration, installation and execution paths retain their existing rules.

## Consequences

The operator starts a separate Studio session and supplies trust outside the
browser. This avoids shared draft storage, service credentials and planning.
The hosted Hub has no new upload route. A future hosted variant needs explicit
project permissions, operator trust configuration and per-tenant resource
limits. The local process serializes large uploads and does not provide
multi-user isolation.

Reports contain operational identifiers. A downloaded draft may include
publisher-supplied defaults. Treat both as private. No automatic migration,
compatibility certification or independent publisher endorsement follows
from a successful review. See the [walkthrough](../edition-review.md) and
[verification steps](../acceptance.md#runtime-1370).
