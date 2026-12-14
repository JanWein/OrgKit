# 0033 · Hold a source observation across a deployment

Accepted for runtime 1.29.0.

## Evidence

In a local recovery drill, two Git commits arrived after the worker imported the ticket history. The original checkout reader sampled a new head during the retry. Both tracker implementations require the referenced commit in the imported history. The retry failed. Returning a disposable checkout to the last observed revision allowed recovery. The operator then had to replay both commits manually. A second failure case emerged in the runtime. An upstream observation could be delivered for approval before its consumer successfully applied the input.

## Options

- Sampling only the current head remains useful for dashboards. It cannot represent every intermediate observation.
- A [post-receive hook](https://git-scm.com/docs/githooks#post-receive) can capture updates at a receiving repository. It requires server access and a durable handoff and does not cover a reader using only an existing local checkout.
- Moving an operator's checkout would affect other processes and the operator's own work. Reading immutable commit objects along the [first-parent chain](https://git-scm.com/docs/git-rev-list#Documentation/git-rev-list.txt---first-parent) avoids checkout mutations. A bounded walk can detect a lost position.
- A dedicated event broker can coordinate progress through a durable log. [Kafka's description of consumer position and output](https://kafka.apache.org/41/design/design/) illustrates the coupling between a cursor and consumed data. A broker alone cannot commit the state of an arbitrary native component. A small project already has a journal, an event database and replayable operations.

## Decision

Use an [optional source checkpoint profile](../spec.md#source-checkpoints) on durable read-only components. The provider owns its position. The controller remembers which response the graph consumed. Bind each successor to its predecessor and keep the original ID available through a failed consumer. Delay publication of the reader's events until the graph finishes. Renewing a deployment must not silently advance that reader. Require an explicit action grant for any read available to an operator.

Apply the same rules to a signed [Git component](../../examples/git-cursor/git.json) through the existing revision contract. It captures the current tip once per observation and advances at most one first-parent step. The tracker sees the exact revision its ticket action will receive. Batch emission with just one final dependency would break that invariant. A rejected review can release the reader, while a failed job remains visible for resolution.

## Consequences

The opt-in adds two journal phases, queue reads and local Git work. Slow approvals can accumulate backlog. The reference implementation stops at a missing prior commit or a gap larger than 1,024 commits. Start a newly reviewed resource when changing the source identity. Existing latest-head readers, ordinary durable providers and unsigned planning interfaces need no new dependency.

Check [controller interruption and mixed restores](../../tests/checkpoint-retry.test.js), [approval changes during retry](../../tests/checkpoint-backpressure.test.js), [worker checks](../../tests/worker-checkpoint.test.js) and the [operating exercise](../git-cursor.md). These tests use one administrator. Further evidence is needed for simultaneous upstream ticket edits, independently operated storage, long outages, reorganization of repository history and external recipients with different retention periods.
