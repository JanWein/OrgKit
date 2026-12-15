# Portfolio Audit 1.3.0 · Manage witness keys

[Deutsch](SCHLUESSEL.md) · [Two-stage procedure](STAGES.md) · [Confirm reader accounts](READERS.md)

Use Node.js 24 and the 1.3.0 auditor for every staged command. A local policy lets the operator withdraw trust in a witness even when the original Ed25519 signature is still valid. Keep the policy, its approved digest and the command launcher under separate control from the witness, the portfolio publisher and the registry.

## 1. Approve a local policy

Save `witnesses.json` in a protected local `policy` directory beside the private working directory. This valid starting file **blocks every witness**.

```json
{ "version": 1, "allowed": [], "revoked": [] }
```

- Put independently approved witness fingerprints in `allowed` as quoted strings. Use the SHA-256 of the public key's DER SubjectPublicKeyInfo, as described in [step 2](STAGES.md#2-prepare-the-witness-and-reader). The witness key must differ from the publisher's. List a key used for both stages once.
- Use exactly these three fields, unique JSON keys and a regular UTF-8 file of at most 1 MiB. Avoid symbolic links, network paths and URLs. Each array accepts 0–256 fingerprints of 64 lowercase hexadecimal characters. Duplicates within or across arrays invalidate the policy.
- The policy administrator reviews the file and records the digest of its **exact bytes**, including line endings, in a protected approval record. On the trusted copy, run

```sh
openssl dgst -sha256 -r ../policy/witnesses.json
```

Obtain the approved digest separately. Never set the expected value by hashing a file supplied with the evidence.

## 2. Require both settings at every launch

Configure both `ORGKIT_WITNESS_POLICY` and `ORGKIT_WITNESS_POLICY_SHA256` in the protected launcher. Each staged command reads the file again. A missing setting, invalid policy, digest mismatch or unapproved signer stops the command before processing evidence or contacting services. **If both variables are absent, the original signature and digest checks run without the policy.** `verify`, `verify-as` and `check-readers` ignore these settings. Confirming an account does not approve any witness.

| Command | Revision 1 | Revision 2 |
| --- | --- | --- |
| `plan-stage` and `capture-stage` | Validate policy only, no signature yet | Require the first witness |
| `verify-stage` and `verify-stage-as` | Require the first witness | Require both witnesses |

An empty `allowed` list still permits the first plan and capture. An empty `revoked` list still requires explicit approval in `allowed`.

For one POSIX shell verification, use the reader's private directory beside `orgkit-portfolio-audit-1.3.0`. Prepare [readers.json](READERS.md) separately. Enter the policy digest first. On the second prompt, enter the approved access file digest and the five independently recorded [checkpoint, key and review digests](STAGES.md#2-prepare-the-witness-and-reader) on one line in the indicated order, separated by spaces. The settings below apply only within the subshell.

```sh
(
  ORGKIT_WITNESS_POLICY="$PWD/../policy/witnesses.json"
  printf '%s\n' 'Approved policy SHA-256'
  IFS= read -r ORGKIT_WITNESS_POLICY_SHA256 || exit 1
  export ORGKIT_WITNESS_POLICY ORGKIT_WITNESS_POLICY_SHA256
  printf '%s\n' 'ACCESS_SHA256 C2_SHA256 K2_SHA256 R2_SHA256 C1_SHA256 K1_SHA256'
  read -r ACCESS C2 K2 R2 C1 K1 || exit 1
  node ../orgkit-portfolio-audit-1.3.0/audit.mjs verify-stage-as \
    checkpoint-2.json "$C2" checkpoint-2.pub "$K2" checkpoint-2.sig readers.json "$ACCESS" "$R2" \
    checkpoint-1.json "$C1" checkpoint-1.pub "$K1" checkpoint-1.sig
)
```

## 3. Revoke a key and handle affected records

Move its fingerprint from `allowed` to `revoked`. Approve the new file and update the protected digest together. Revoking the first witness blocks verification of either checkpoint and planning or capturing the second stage. The second review binds the original witness fingerprint. A replacement signature alone cannot repair that link. Preserve the originals, suspend reliance on the affected chain and arrange an independent review before establishing new evidence. Revocation leaves existing deployments and deliveries untouched.

There is no automatic policy update, freshness check or rollback protection. Restoring an old policy **and** its matching digest can restore a revoked key. Protect the current approval record, environment and invocation against changes or bypass. The auditor cannot enforce those controls on the host.
