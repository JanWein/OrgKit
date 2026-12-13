# HTTP task receiver

The [task adapter](../examples/providers/tasks.mjs) turns an approved `north/queue#open` delivery into one request at a time. A receiver can confirm creation immediately or accept the task for later processing. The latter follows [HTTP 202](https://www.rfc-editor.org/rfc/rfc9110.html#name-202-accepted) and the [asynchronous request-reply pattern](https://learn.microsoft.com/en-us/azure/architecture/patterns/asynchronous-request-reply). This example defines its own narrow status response and URL convention.

## Configure the operator boundary

Start with the [governed follow-up workflow](preview.md) and a disposable receiver that implements this profile. Add the following fields to the native `north/tasks` adapter grant on the execution host. Preserve its existing package, action and code digest restrictions.

```json
{
  "destination": "https://tasks.example.org/tasks/",
  "secretFiles": { "TOKEN": "../receiver.secret" }
}
```

Use the canonical destination URL with a final slash, no embedded credentials, query or fragment. HTTP is allowed only on `127.0.0.1`. Provide a separate bearer credential file with access to this endpoint and its operations. With a remote worker, put the same `destination` in the Hub grant. Keep the token file on the worker. Review the adapter hash, execution pins, routes and revised plan before deployment. An older installation can still have a pinned copy of the previous adapter that treated 202 as complete. Upgrade the adapter and the Hub together and reconcile any earlier ambiguous deliveries with the receiver.

Without an endpoint or token the adapter retains the local SQLite inbox. The legacy `ENDPOINT` secret alias remains available for synchronous integrations. The operator's execution pin does not capture the value of this secret. Move the endpoint to `destination` before enabling delayed completion. Conflicting endpoint values fail. Token rotation at the same destination is supported.

## Receiver contract

1. The adapter sends one authenticated `POST /tasks/` with `Content-Type: application/json` and `Idempotency-Key` equal to the 64-character lowercase hexadecimal delivery ID. The body contains the approved input, for example `{"file":"contacts.csv","rows":3}`. The receiver must bind that ID to the request and its effect durably and atomically. Reject conflicting content. Repeated identical submissions must return the same completed result or the existing operation.
2. A final 2xx response other than 202 confirms synchronous success. For delayed work return `202 Accepted` with `Location: /tasks/operations/<delivery>`. The exact absolute HTTPS URL or the absolute path for this destination is accepted. The adapter constructs the status URL itself. A different origin, path, ID, query or redirect cannot redirect the credential.
3. On a subsequent dispatch after the requested delay, the adapter sends one authenticated GET to the approved status URL. Reply with `200 OK` and `Content-Type: application/json`, optionally adding `charset=utf-8`. The UTF-8 body must be at most 1,024 bytes and contain exactly two fields. Replace `<delivery>` with the original ID.

```json
{"id":"<delivery>","status":"running"}
```

Use `running` for ongoing work, `succeeded` for confirmed completion and `failed` for terminal failure. A 202 or a running status can include `Retry-After` as an integer from 1 to 3,600 seconds without leading zeros. Missing values default to five seconds. The adapter reports `{"ok":true,"pending":{"retryAfterSeconds":5}}` for a five-second wait. Hub schedules the next check. Enable `deliverySeconds` or process due deliveries manually. A waiting request holds no provider process open. The final successful action returns the original delivery ID.

## Failures and recovery

- After a valid 202 or `running` response the worker saves the checking phase and earliest polling time (`notBefore`, Unix milliseconds) together before replying to Hub. If Hub loses that reply and retries early, the adapter returns the remaining seconds rounded up, leaves the deadline unchanged and makes no network request. Keep the worker clock synchronized. An older receipt without a recorded deadline relies on the Hub schedule until its next status response.
- The adapter saves a digest of the destination and request body in `tasks.sqlite` before POST. After recording acceptance it only polls. A transient failure, including a lost GET response or an expired credential, preserves this phase. Each network request has a six-second timeout. After correcting access, retry the same delivery under the normal approval rules.
- If the receiver accepted a POST but its acknowledgement was lost before local recording, the next invocation can POST again with the original key. The legacy synchronous path also permits replay of that key. The receiver's idempotency record must outlive retries and restores. This protocol cannot guarantee a single effect at a receiver that forgets earlier submissions.
- A failed status, malformed status document, redirect, unapproved location or invalid delay records a terminal failure. Further calls with that ID fail locally. Investigate the receiver's actual state and arrange any necessary correction before approving new work. The adapter does not copy server error text into the operator response.
- Back up the worker directory with the Hub checkpoint. The adapter keeps task records and operation receipts on disconnect. Stopping local dispatch cannot cancel an accepted remote task. Health checks verify local initialization and configuration only.

Run `node --test tests/task-receiver.test.js tests/deferred-delivery.test.js` with a trusted checkout. The tests use a fresh adapter process for each call and a loopback receiver. They cover delayed confirmation, token rotation, lost responses, divergent targets and inputs, invalid status documents and compatibility with synchronous delivery. The worker tests simulate elapsed time by moving deadlines in disposable storage. The Hub test waits through a real polling interval across service restarts.
