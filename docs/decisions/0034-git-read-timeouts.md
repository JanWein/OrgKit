# 0034 · Limit retries to a single timed-out Git read

Accepted for runtime 1.29.1.

## Evidence

On Windows the 1.29.0 reader stopped during a trial starting with 1,024 unseen commits. Its error message combined checkout, Git and SQLite failures. A new run with up to two caller retries per request reached every commit. Nine reads needed a second attempt. A later successful result does not identify which subsystem failed earlier.

## Alternatives

- Repeating the entire provider call in the controller would affect unrelated adapters, including ones with write access. A controller also cannot safely infer retryability from arbitrary provider text.
- Raising every command timeout would consume the launcher's existing 15-second deadline. A single slow command could leave no time to save or report the result.
- Caching the entire walk would reduce subprocess overhead. It would also require rechecking old observations against moving or rewritten history. Keep checking Git directly at each step.
- Reading Git objects and references in a new partial implementation would add assumptions about repository layout, object formats and history traversal. Continue using the local Git implementation.

## Decision

Keep the existing [source protocol](0033-source-checkpoints.md). The reader is a separate, one-file adapter. Only a local Git command reporting `ETIMEDOUT` is eligible for one extra attempt. All commands in a request share that allowance. Reuse the arguments, including the immutable tip on a history walk. No commit identifier is available before a successful initial metadata query.

Give each command up to 3,500 ms and a retry up to 4,500 ms. Clamp both to the remaining 12,000 ms of process uptime. The controller still enforces 15,000 ms. These are execution limits, not guarantees about completion time. [Node's synchronous child processes](https://nodejs.org/api/child_process.html#child_processexecfilesyncfile-args-options) can wait for the child to exit after sending the termination signal.

Keep a count of **new observations** that committed after a recovered timeout. The counter and checkpoint commit in the same SQLite transaction. A replay, a status request or an unsuccessful operation cannot add to it. Never add timings, diagnostics or counters to signed business values or replayed events.

Classify failures with fixed text. Keep stderr, paths, command arguments and raw database errors private. Distinguish a busy or locked store from damaged bytes using [SQLite primary result codes](https://www.sqlite.org/rescode.html). Preserve connection-bound redaction. Avoid retrying a database write, a nonzero Git exit or an ancestry rejection.

## Distribution

The demonstration publishes `forge/cursor-adapter@1.0.1`. The [component](../../examples/git-cursor/git.json), revision contract and [team blueprint](../../examples/git-cursor/engineering.json) keep their original definitions. Installation checks component and adapter versions, signatures and digests independently. The [operator guide](../git-cursor.md#upgrade-an-existing-reader) covers the trust boundary for active checkpoints.
