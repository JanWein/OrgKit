# 0014 · Bind service destinations to resource connections

Accepted for runtime 1.13.0.

## Problem

A portfolio can repeat one signed project. [Resource connections](0013-resource-connections.md) let each copy use different files and credentials but a worker still had one destination per provider. Sending two projects to different repositories or rooms required distinct provider grants and changes to the design, or an extra routing service. Putting a URL in an input would let the publisher or the planner choose where the operator's token goes.

## Decision

An operator can put a public `destination` on a resource connection. The [connection protocol](../spec.md#resource-connections) retains the provider execution pin and the opaque reference digest. A separate digest binds the reviewed URL to that reference for a particular resource. Each side computes it from its own policy. A grant with a provider-wide URL cannot override that URL on individual entries. Existing policies without the extension keep their previous pins. Upgrade both parties before enabling the extension.

The [Gitea API](https://docs.gitea.com/development/api-usage/) and [Matrix transaction identifiers](https://spec.matrix.org/latest/client-server-api/#transaction-identifiers) illustrate why the endpoint matters. A repository determines where an issue is created. Reusing the same Matrix transaction ID at another endpoint does not establish that the earlier message was delivered there. Studio shows the destination before a deployment and when reviewing a delivery. A delivery still needs its original binding. Restore that binding and review a failed attempt before retrying. Resolve ambiguous upstream effects first.

## Consequences

* The signed project remains portable. The [recipient](../project-destinations.md) supplies its own services, CI rules and file references. Workflow authors cannot interpolate a URL from a commit, ticket or user input.
* A destination is visible to reviewers. Keep private information out of URLs. String equality cannot detect resolution changes, an account replacement, a repository rename behind a proxy or different contents in a token file.
* The URL constrains OrgKit's dispatch. Native code still has the operating system account's privileges. Use reviewed adapters and enforce network and filesystem isolation outside OrgKit. The reference Matrix adapter supports unencrypted rooms only.
* A successful check is evidence for an observed revision. The portfolio's [issue writer](../../examples/projects/checked-issues.mjs) verifies the default branch head and CI result again before its first write. Gitea can still change between those reads and creation. A later change alone does not remove a pending decision. Reject stale requests explicitly.

The [wire vectors](../../examples/interop/README.md#check-worker-connection-pins), [worker checks](../../tests/connection-destination-worker.test.js) and [two-project exercise](../../qualification/project-destinations.mjs) cover the extension under common administration.
