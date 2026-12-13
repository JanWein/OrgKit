# Change a publisher key without granting new execution rights

A trusted publisher can prepare new signatures over existing packages. A consumer chooses the new key separately and reviews the effect on its own policy. The commands in this guide are available on the development branch after 1.3.0. Use matching readers for the Hub, workers, CLI, Studio, standby and recovery tools before enabling the new policy fields. The registry files and v1 signatures retain their existing formats.

## Choose a procedure

| Situation | Consumer action |
| --- | --- |
| Planned change with a live registry and a trusted outgoing key | Allow a short transition for the exact packages in the approved snapshot. Finish before its deadline. |
| Planned change with a complete new copy | Make a direct switch after testing all new signatures. Offline mirrors require this option. |
| Suspected compromise | Stop affected work. Remove affected grants, revoke known bad releases and preserve evidence. Establish a clean replacement key and separately verified package set with the publisher. Avoid overlapping trust or re-signing suspect material. |

For a planned change, ask the publisher for a [signed detailed listing](market.md), the public key through a trusted channel, the registry address and any migration notes. Check the owner and channel independently. For a live source keep its URL unchanged, including the path. OrgKit contacts the approved service using the reader credential in the existing policy. A listing cannot redirect the credential. For local mirrors the presented directory is checked in place.

## Preview a transition

Start with a previously reviewed snapshot policy, for example one created by `trust --snapshot`. Use the root of a trusted checkout. Keep private policy files outside any served directory. In these commands `site` is the operator directory. Choose a future UTC deadline within the old and new trust periods. Replace the example timestamp and digest placeholders.

```sh
node bin/orgkit.js fingerprint site/next.pub
node bin/orgkit.js rotate-publisher site/listing.json NEW_FINGERPRINT site/transition.json --policy site/active.json --until 2027-01-15T12:00:00Z
```

Inspect the proposed location, expiry, two fingerprints, exact releases and signers, additions, retired entries and adapter grants. Each grant with recorded origin in this namespace is marked `current`, `temporary` or `reinstall`. Review manual grants without a recorded origin separately. Resolve any discrepancy with the publisher. Once satisfied, repeat with the preview's `review` digest.

```sh
node bin/orgkit.js rotate-publisher site/listing.json NEW_FINGERPRINT site/transition.json --policy site/active.json --until 2027-01-15T12:00:00Z --review REVIEW_DIGEST
node bin/orgkit.js catalog --policy site/transition.json
```

Confirmation rereads the input, verifies the registry and writes a public key and a new policy next to the original. It refuses to overwrite a policy. Existing installations and processes stay unchanged. A review digest binds the choices to the preview. It confers no authority by itself. Protect policy directories and require your normal change approval.

The optional transition is restricted to the exact reference and SHA-256 pairs already in the old snapshot. A newly issued package must have a signature from the current key. An [update](market.md) checks signatures on additions without extending the old key's rights. The approval allows at most one outgoing key. Policies with unrestricted legacy `previousKeys` need a complete cutover. The publisher's HTTP registry separately configures its new write key and can keep historical verification keys during a planned migration. Restart that service after changing its configuration.

## Finish or make a direct switch

The [publisher procedure](resign.md) describes how to prepare a separate complete set of signed files. Validate the new copy first. Every retained package must keep its exact digest. The new listing can omit an entry only if it was in the outgoing transition set or was explicitly revoked. Never use a rollback to a revoked release as a recovery method.

For a live service, switch its served files to the reviewed new set and repeat the check using the current key. Omit `--until` to end the transition.

```sh
node bin/orgkit.js rotate-publisher site/final-listing.json NEW_FINGERPRINT site/next.json --policy site/transition.json
node bin/orgkit.js rotate-publisher site/final-listing.json NEW_FINGERPRINT site/next.json --policy site/transition.json --review FINAL_REVIEW
```

For an immediate change, use `site/active.json` as the input and omit `--until` on both passes. For an existing offline mirror, provide the new mirror's `listing.json` and add `--mirror` on both passes. Store the new mirror separately. The complete switch accepts only signatures by the replacement key. Rotation reads up to 512 reviewed records and 32 MiB of manifest bytes from one source, with one MiB per file.

### Check the deployment before activating

1. Reinstall affected adapters from reviewed source using [install with replacement](market.md). Confirm the staged bytes, signer and release, then restore only the connections and actions you need in the resulting new policy. An old origin without a signer must be replaced. A retired adapter cannot run even for status or teardown. Keep the application checkpoint.
2. Check any blueprint that pins the previous signer in [portable selections](sharing.md). Obtain a reviewed new blueprint release if necessary. Those pins do not change automatically.
3. Rehearse a locked plan with the intended policy, blueprint and inputs in a **fresh** state directory. The following example assumes the same lock still applies and `ready.json` contains the reviewed provider bindings.

```sh
node bin/orgkit.js lock site/root.json site/checked.lock.json --policy site/ready.json --locked site/original.lock.json --state site/rehearsal
node bin/orgkit.js plan site/root.json --policy site/ready.json --locked site/checked.lock.json --state site/rehearsal
```

4. Verify the second command again with the registry offline. Old cached proofs can refer to the outgoing signer even if the package bytes have the same digest. Keep the old proofs separate. A failed cached signature stops the read. If a deliberately changed deployment requires a new lock, generate it separately and review every difference.
5. Preserve operator records, approvals, application state and rollback material. Activate each operator's new policy and matching proofs through its own protected deployment process. Check Hub, worker, standby and restore copies. Verify status, reconciliation and pending deliveries before resuming traffic.

After the deadline, a full read of mixed signatures can fail until the cutover finishes. A lock selecting only current signatures remains usable. A process holding an older catalog or a call already in flight can continue. Replace or refresh those readers. Deadlines depend on the operator clock.

## Evidence and limits

Run `node --test tests/rotation.test.js tests/resign.test.js tests/revocation.test.js tests/live-policy.test.js`. The [live policy test](../tests/live-policy.test.js) covers separate Hub and worker changes with a functioning third project. The [withdrawal guide](revocation.md) covers additive, offline denials. [Optional TUF delivery](../examples/revocations/README.md) provides a separate channel for proposals.

This procedure uses a manually confirmed replacement fingerprint. It does not authenticate a key merely because it appears in a listing. It has no global epoch, threshold signing or automatic fleet rollout. Read the [design decision](decisions/0004-publisher-rotation.md) before relying on it across organizations.
