# Portfolio Audit 1.3.0

[Deutsch](ANLEITUNG.md) · [Download the standalone ZIP](https://github.com/JanWein/OrgKit/releases/download/portfolio-audit-v1.3.0/orgkit-portfolio-audit-1.3.0.zip) · [Release and checksums](https://github.com/JanWein/OrgKit/releases/tag/portfolio-audit-v1.3.0) · [Withdraw a witness key](KEYS.md) · [Confirm reader accounts](READERS.md)

**Rolling out to more teams?** Use [signed checkpoints between two deployments](STAGES.md). That procedure can track waiting and explicitly rejected requests. The single-deployment check below still requires completed pairs.

Did the reviewed installation deliver the expected ticket and team message for the same commit? Save the proposal before approval, check the stopped installation and let another operator look up the issue and event directly. The last check also works after decommissioning OrgKit if the services still retain the records.

Use Node.js 24 and the [connected Gitea and Matrix portfolio in OrgKit 1.15.0](https://github.com/JanWein/OrgKit/blob/v1.15.0/docs/project-destinations.md). This guide covers the original generated configuration, one deployment and 1–12 teams. Each team needs at least one completed ticket and notice pair. A portfolio with pending or rejected deliveries falls outside this check. **Keep the operator's decision even if it prevents a successful check.**

Before extracting the ZIP, compare its SHA-256 with the release checksum. In PowerShell use `Get-FileHash orgkit-portfolio-audit-1.3.0.zip`. On Linux use `sha256sum orgkit-portfolio-audit-1.3.0.zip`. No npm install is needed.

Run the commands from a new private directory beside `orgkit-portfolio-audit-1.3.0` and the installation `live`. Keep it outside version control and synced folders. Use UTF-8 JSON with unique keys and a new filename for each output. Keep the tool's files byte-for-byte, including field order and line endings. Treat the files as confidential.

## 1. Record the expected destinations before approval

Prepare `targets.json` before the planner submits a proposal. Replace the sample values with facts you checked independently with the service operators. Include every team exactly once. Use the same URLs as the installation, including the final slash and encoded Matrix room ID.

```json
{
  "teams": [
    {
      "id": "billing",
      "project": "Billing",
      "gitea": {
        "url": "https://git.example.org/api/v1/repos/acme/billing/",
        "repositoryId": 73,
        "author": "issue-bot"
      },
      "matrix": {
        "url": "https://chat.example.org/_matrix/client/v3/rooms/%21b7X9%3Aexample.org/",
        "sender": "@notice-bot:example.org"
      },
      "commitStatus": { "context": "orgkit/verify", "creator": "ci-bot" }
    }
  ]
}
```

In Gitea check the repository's numeric `id` and `full_name` using `GET /api/v1/repos/acme/billing`. A repository recreated under the same name can have a different ID. The issue writer's login belongs in `author`. The CI account's login belongs in `creator`. In Matrix use the full user ID of the sending account.

1. As Planner choose **Propose → Submit proposal**. Proposals expire after five minutes.
2. As Operator open **Operations → Proposals**, select that proposal and expand **Configuration and release pins**. Copy the full JSON object into `proposal.json` locally. Keep the review identifier private. Alternatively, use the [local API](#optional-local-api-export).
3. Check the planner, release selections, provider and connection pins, both approval rules and all four destinations per team against the installation and the reviewed design. Run the following command **before** choosing **Approve deployment**.

```sh
node ../orgkit-portfolio-audit-1.3.0/audit.mjs prepare proposal.json targets.json review.json
```

Check the team count and save the printed `sha256` separately from `review.json`, for example in the operator's change record. Approve only the proposal you checked. If it expires or changes, review its replacement and repeat with fresh files.

## 2. Capture the local records before teardown

Follow the [two separate approval steps](https://github.com/JanWein/OrgKit/blob/v1.15.0/docs/project-destinations.md#approve-the-two-writes-separately) for each valid commit. Check the ticket, reconcile, then check the notice. Once all deliveries are complete, stop the Hub, worker and registry. With the local team launcher use **Ctrl+C**. Leave the installation at its original path with its resources intact.

Replace `REVIEW_SHA256` with the 64 lowercase hexadecimal characters recorded in step 1.

```sh
node ../orgkit-portfolio-audit-1.3.0/audit.mjs capture ../live review.json REVIEW_SHA256 receipt.json
```

Capture checks the local deployment revision, signed catalog, policies, installed adapter files and CI rules. It matches the audit history, workflow events, approvals, retries and recorded CI successes with the worker's saved issue and message receipts. It needs no running Hub or service tokens. Check `teams` and `pairs` against your records. Keep the printed receipt `sha256` separate from the review digest.

Inspect `receipt.json` before sharing it with an authorized reviewer. It embeds the review and includes the expected destinations and accounts, project codes, commit IDs, ticket numbers, delivery IDs, Matrix event IDs and a digest of the audit chain. Send the receipt digest through a separate trusted channel. Arrange access to the original review digest in the change record from step 1. Keep the installation, raw proposal and token files local.

## 3. Check the live records with separate accounts

### Confirm account identities

Prepare private [reader settings](READERS.md) with the [offline form](accounts.html) or a local editor. Give the reader a separately confirmed copy of the pre-deployment targets. Have them approve the exact `readers.json` bytes and use that digest as `ACCESS_SHA256`. Keep tokens in private files. Supply `RECEIPT_SHA256` from step 2 and `REVIEW_SHA256` from step 1 via the independent change record.

```sh
node ../orgkit-portfolio-audit-1.3.0/audit.mjs check-readers targets.json readers.json ACCESS_SHA256
```

```sh
node ../orgkit-portfolio-audit-1.3.0/audit.mjs verify-as receipt.json RECEIPT_SHA256 readers.json ACCESS_SHA256 REVIEW_SHA256
```

Compare `teams` and `pairs` with the capture and `readers` with the expected accounts per service. The account check alone confirms no delivery. The record check adds identity checks before and after the lookups described below. An account match cannot establish read-only permissions.

### Compatibility with unversioned access files

For an existing [1.2.0 workflow](https://github.com/JanWein/OrgKit/releases/tag/portfolio-audit-v1.2.0), `verify` retains its syntax and output. It skips reader identity checks and rejects the new versioned file. Use the following procedure only when that level of checking is acceptable.

The reviewer uses their own copy of this tool and independently confirms the exact service URLs. Create a private `access.json` locally. Supply a separate regular file for each account, relative to this JSON file. Each contains one raw ASCII token on a single line, at most 8 KiB. Keep credentials out of commands and JSON.

```json
{
  "teams": [
    {
      "id": "billing",
      "gitea": {
        "url": "https://git.example.org/api/v1/repos/acme/billing/",
        "credentialFile": "secrets/billing-git.secret"
      },
      "matrix": {
        "url": "https://chat.example.org/_matrix/client/v3/rooms/%21b7X9%3Aexample.org/",
        "credentialFile": "secrets/billing-chat.secret"
      }
    }
  ]
}
```

Use a [Gitea token](https://docs.gitea.com/development/api-usage/) with repository and issue read access and a Matrix account able to [read the original room event](https://spec.matrix.org/latest/client-server-api/#get_matrixclientv3roomsroomideventeventid). Confirm the room's history is visible to that account.

Obtain **both original digests** independently of the received file. Never copy either expected value from the receipt.

- Replace `RECEIPT_SHA256` with the digest recorded at capture in step 2.
- Replace `REVIEW_SHA256` with the digest recorded **before deployment** in step 1.

```sh
node ../orgkit-portfolio-audit-1.3.0/audit.mjs verify receipt.json RECEIPT_SHA256 access.json REVIEW_SHA256
```

The tool checks the receipt and its embedded review against both expected digests **before any network request**. On success, compare `teams` and `pairs` with the expected totals. The local installation stays with the operator.

For each pair the tool makes three GET requests. It checks the repository ID and name, then the issue's author, number, title, commit and delivery marker. It looks up the saved Matrix event ID and checks the room, sender, type and exact content. If the server supplies a transaction ID it must match the notification delivery.

Each GET has a five-second timeout and a 1 MiB response limit. Redirects, unavailable records, redacted events and edits reported as `m.replace` stop verification. The checker accepts Matrix event IDs beginning with `$` followed by 1–399 characters from `A–Z a–z 0–9 . _ ~ + : -`.

## Interpreting a result

- **Limits.** Allow up to 1 MiB per JSON file, 1,000 pairs across all teams, 20,000 events and 100,000 audit rows. Capture expects the original SQLite journal mode (`delete`). Preserve the original records if you exceed these limits.
- **A mismatch** means the chain could not be confirmed. Preserve the files. Check the digest used at that step, project mapping, local changes, reader permissions and record retention. Never replay a delivery just to obtain a passing result.
- **A match** concerns the supplied records and the responses at check time. The tool does not search for duplicates elsewhere, reconstruct all edits, rerun CI or prove someone read the message.
- **Trust boundary.** Use a trusted local installation. A party able to rewrite the stores and the expected digests could fabricate evidence. A SHA-256 comparison cannot establish that different people approved the deployment, prove continuous execution of the recorded code or establish independent adoption.

## Optional local API export

Instead of copying JSON from Studio, save this as `export.py` and run `python export.py` in a private terminal with Python 3.12. Confirm the local Hub port first. Change `4344` if needed. The Python script has a hidden prompt for the Hub Operator token. Keep all tokens off the command line. This export needs no Gitea or Matrix credentials. The endpoint must return a list containing exactly one proposal.

```python
import getpass, http.client, json, warnings

warnings.simplefilter("error", getpass.GetPassWarning)
hub = http.client.HTTPConnection("127.0.0.1", 4344, timeout=5)
try:
    token = getpass.getpass("Operator token: ")
    hub.request("GET", "/v1/projects/portfolio/proposals",
                headers={"Authorization": "Bearer " + token})
    response = hub.getresponse()
    data = response.read(1048577)
    if response.status != 200 or len(data) > 1048576:
        raise ValueError()
    proposals = json.loads(data)
    if not isinstance(proposals, list) or len(proposals) != 1:
        raise ValueError()
    with open("proposal.json", "xb") as file:
        file.write(data)
except Exception:
    raise SystemExit("Check Hub, token, single pending proposal and output path.") from None
finally:
    hub.close()
```
