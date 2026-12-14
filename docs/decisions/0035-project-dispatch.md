# 0035 · Check the approved Gitea revision at dispatch

Accepted for runtime 1.30.0.

## Evidence

In a local run against the previous single-project setup, the reviewer approved a passing commit. The controller changed its status to failure. Without another reconciliation the issue writer created an issue. An approval may sit in a queue for longer than the observation it was based on.

The [Gitea commits endpoint](https://raw.githubusercontent.com/go-gitea/gitea/main/routers/api/v1/repo/commits.go) samples the default branch when no revision is requested. The [combined status endpoint](https://raw.githubusercontent.com/go-gitea/gitea/main/routers/api/v1/repo/status.go) lets the writer inspect the approved commit. These are separate requests. There is still a race between the reads and the issue POST.

## Decision

New projects with `commitStatus` use the [same issue delivery logic](../../examples/projects/checked-issues.mjs) as the connected portfolio. The worker verifies the current default branch head and requires a complete, unambiguous successful status for the exact approved SHA, repository, context and issuer before recording a first attempt. Only the issue writer has the issue account. The repository and CI readers use the separate read credential. No controller credential is sent to Gitea.

The [single-project policy](../../examples/projects/status/project-rule.mjs) binds the worker to `tracker` or `desk/tracker` and to one destination, context and creator. Its project code is chosen when planning the deployment. The writer validates the code and requires a corresponding local observation of the exact project and commit pair before processing a delivery. Portfolio code and team routing remain unchanged.

Portfolio Audit 1.2 checks a particular executable byte for byte. To preserve that evidence the [installer](../../examples/projects/status/bundle.mjs) reads the reviewed entry point at setup, checks its fixed SHA-256, and substitutes a single-project settings import for the portfolio rule functions. No user-supplied values become program text. The delivery functions are copied verbatim. A change to the portfolio entry point requires a new review. The [installation test](../../tests/project-layout.test.js) compares the whole delivery implementation. The worker inventory covers the resulting entry, SDK, policy, reader and JSON rule. The Hub checks the matching worker pin. This is native code running with the worker's privileges.

## Recovery

- A failed preflight records no attempted write. An operator can retry the same delivery after verifying the commit and status. Reconciliation alone does not retry the job.
- An attempt recorded before a possible POST permits only a lookup of the original issue marker. If the POST did not arrive, the adapter can remain unable to recover automatically. A repeated POST could create a duplicate.
- An existing receipt is returned from local storage. Neither a changed HEAD nor a subsequent failed status can turn readback into another write.
- No change is made to installed policies, historical observations or open jobs. A fresh stack can propose an already processed commit. Review existing work before changing stacks.

## Alternatives and limits

Another reconciliation before dispatch still leaves a gap after that poll. A generic Hub preflight would require repository credentials and vendor semantics in the controller. Replacing the independently audited portfolio artifact would affect installations that already have a dispatch check. Keeping the decision in the worker preserves the existing provider protocol, separate approvals and offline inspection.

[Local tests](../../tests/project-checked.test.js) cover both layouts and a moved branch. [Receipt tests](../../tests/checked-issues.test.js) cover lost responses. A [container exercise](../../qualification/projects.py) changes a status after approval and reads back the resulting issue and Matrix event. These checks cover one service configuration under common administration. There is no transactional cross-service guarantee or independent adoption claim.
