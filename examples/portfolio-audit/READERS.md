# Portfolio Audit 1.3.0 · Confirm the reader accounts

[Deutsch](LESEKONTEN.md) · [Single deployment](README.md) · [Two stages](STAGES.md) · [Witness keys](KEYS.md) · [Offline form](accounts.html)

A replacement token can belong to the wrong account even if it can still read a ticket. With `verify-as` and `verify-stage-as`, you choose the expected readers before the audit. The original receipts and signed checkpoints remain unchanged.

Use Node.js 24 and a verified [standalone release](https://github.com/JanWein/OrgKit/releases/tag/portfolio-audit-v1.3.0). Run the commands in a private local directory next to `orgkit-portfolio-audit-1.3.0`, outside version control and synced folders. Only contact systems you are authorized to check. The URLs and identities below are examples.

## 1. Prepare independent expectations

Obtain the approved `targets.json` from the [pre-deployment review](README.md#1-record-the-expected-destinations-before-approval). Confirm the exact repository and room URLs, writer identities and CI details with the service operators. Never derive the expected values or reader accounts from a received receipt or checkpoint.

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

Open the trusted local [accounts.html](accounts.html) offline, load your approved targets and enter the reader identities confirmed by each service administrator. The form takes no tokens and makes no service requests. Save the generated `readers.json` privately or create it manually in UTF-8 without a BOM. For the single team above the file could look like this.

```json
{
  "apiVersion": "orgkit/portfolio-readers-v1",
  "teams": [
    {
      "id": "billing",
      "gitea": {
        "url": "https://git.example.org/api/v1/repos/acme/billing/",
        "credentialFile": "billing-audit.secret",
        "login": "billingobserver",
        "userId": 42
      },
      "matrix": {
        "url": "https://chat.example.org/_matrix/client/v3/rooms/%21b7X9%3Aexample.org/",
        "credentialFile": "billing-observer.secret",
        "userId": "@billingobserver:example.org"
      }
    }
  ]
}
```

- Include every team once, including future teams in a staged deployment. Match the URLs exactly, including service prefixes, percent encoding and trailing slashes.
- Gitea needs the exact login and positive numeric **user** ID. Obtain these from the account record. The `repositoryId` in the targets identifies the repository. Use a separate reader for each team on the same origin, different from every issue writer and CI account. A login has up to 100 characters, starts with a letter or digit and contains only ASCII letters, digits, dots, underscores or hyphens.
- The Gitea reader needs access to `GET /api/v1/user` as well as repository and issue reads. The qualification uses the [Gitea token scopes](https://docs.gitea.com/development/api-usage/) `read:user`, `read:repository` and `read:issue` on a separate account with repository read access.
- Matrix needs a non-guest account's exact user ID, with a lowercase local part and a server name that may include a port. Keep readers distinct from all senders and other readers. Arrange repository, issue and room history read access. Verify effective scopes separately.
- Have the credential manager place a separate token for every service and team in a private regular file beside `readers.json`. Use one printable ASCII token without spaces per file, up to 8 KiB. No links or subdirectories. Choose names unique even when case is ignored. Use at most 100 characters, starting with a letter or digit. Only dots, underscores and hyphens are allowed besides ASCII letters and digits. Avoid trailing dots and reserved Windows names. Keep tokens out of commands, the form, JSON and evidence.

## 2. Approve the exact access file

Inspect the local file and independently record its SHA-256 in a protected approval log. Include every byte, including the final newline if present. Compare with the offline form's value if used. In PowerShell run

```powershell
(Get-FileHash -LiteralPath ./readers.json -Algorithm SHA256).Hash.ToLowerInvariant()
```

Alternatively, use OpenSSL and record the first field.

```sh
openssl dgst -sha256 -r readers.json
```

Use the approved value as `ACCESS_SHA256`. All digest placeholders require 64 lowercase hexadecimal characters. Obtain them separately from the received evidence. A hash computed from an unchecked replacement file cannot establish approval.

```sh
node ../orgkit-portfolio-audit-1.3.0/audit.mjs check-readers targets.json readers.json ACCESS_SHA256
```

For this example, expect `{"readers":{"gitea":1,"matrix":1}}`. This command queries only the account endpoints for **every** team. Gitea returns `id` and `login` at `GET /api/v1/user`. Matrix returns `user_id` at `GET /_matrix/client/v3/account/whoami` and a guest account fails. Both paths retain the configured service prefix. This check reads no repository, ticket or room event.

## 3. Check records under those identities

**One deployment.** Use the receipt digest recorded at capture and the original review digest recorded before deployment.

```sh
node ../orgkit-portfolio-audit-1.3.0/audit.mjs verify-as receipt.json RECEIPT_SHA256 readers.json ACCESS_SHA256 REVIEW_SHA256
```

**Two stages.** Use [the complete staged targets](STAGES.md) including both Billing and Stock in place of the single-team example. Prepare and approve a matching `readers.json`, then use `approved-targets.json` instead of `targets.json` for `check-readers`. Use the independent checkpoint digest `C1_SHA256`, witness key fingerprint `K1_SHA256` and review digest `R1_SHA256` from stage 1. The key fingerprint covers the public key's DER SubjectPublicKeyInfo.

```sh
node ../orgkit-portfolio-audit-1.3.0/audit.mjs verify-stage-as checkpoint-1.json C1_SHA256 checkpoint-1.pub K1_SHA256 checkpoint-1.sig readers.json ACCESS_SHA256 R1_SHA256
```

For revision 2 use its own recorded values first and append the five original checkpoint arguments.

```sh
node ../orgkit-portfolio-audit-1.3.0/audit.mjs verify-stage-as checkpoint-2.json C2_SHA256 checkpoint-2.pub K2_SHA256 checkpoint-2.sig readers.json ACCESS_SHA256 R2_SHA256 checkpoint-1.json C1_SHA256 checkpoint-1.pub K1_SHA256 checkpoint-1.sig
```

Keep the offline witness independent of the publisher and the reader. A reader check cannot replace a witness signature. Any configured [witness policy](KEYS.md) applies to both staged verification commands.

## 4. Interpret results and renew credentials

The record checks verify all required accounts before the first record request and again at the end. A completed ticket requires Gitea. Its author must have a positive numeric ID distinct from readers on that instance. Only a completed notice requires Matrix. A waiting or rejected ticket triggers no request. `readers` counts the accounts checked per service, independently of delivery counts.

A run uses one credential snapshot. Rotate tokens **between** runs and repeat `check-readers`. The same approved access digest still works if the filenames, account identities and file bytes of `readers.json` stay unchanged. A new identity requires independent review and a new approved digest. Stop on failure, preserve the evidence and investigate credentials, permissions and record retention. Never replay a delivery to improve the result.

Matching identities cannot establish read-only permissions, independent administration or continuous control of an account. The older `verify` and `verify-stage` commands retain the unversioned access format and omit account identity checks. They reject `orgkit/portfolio-readers-v1`. Keep the approved reader file, digest and chosen verification command under operator control.
