# Bring a published blueprint into Studio

[Deutsch](uebernahme.md) · [Intake configuration](../spec/intake.schema.json) · [Design review](design.md)

To collect individual contracts and components without an adapter selection, use [authoring intake](authoring.md). It can also receive a blueprint that needs a binding from its parent.

Start with the exact reference of a published blueprint. OrgKit 1.18 can find its components, contracts, nested blueprints and selected adapters across several signed catalogs. The preview shows what each package needs and what the recipient still has to approve. The result is a local collection of signed packages and, optionally, a new parent blueprint. No adapter runs during intake.

## Try it in one command

From the [portable runtime](../START.md) with Node.js 24 run

```sh
node qualification/intake.mjs
```

The [trial](../qualification/intake.mjs) starts with one trusted namespace. It identifies the two missing publishers together, checks all six packages against three keys, refuses an old approval after an adapter swap and imports the verified files. A second design uses the published blueprint for Web and Mobile. Expect four resources, zero execution grants and `staleReviewRejected: true`. The trial removes its temporary workspace. Add `--online` to read the public HTTPS listings and releases from the addresses in the reviewed sample. The sample keys have one administrator.

## Make a workspace to keep

Use the portable runtime or a checkout with dependencies installed. Run the following from the OrgKit root. Keep operator files in a separate writable directory. The examples below use a sibling directory called `receiver`. Create it first. Save the following as `../receiver/indexes.json` if using the local sample from an extracted `orgkit-runtime-1.27.0` directory. Adjust only the paths for a differently named installation.

```json
{
  "apiVersion": "orgkit/indexes-v1",
  "indexes": {
    "community": { "file": "../orgkit-runtime-1.27.0/examples/public-catalog/sample/operations/listing.json" },
    "standards": { "file": "../orgkit-runtime-1.27.0/examples/public-catalog/sample/inventory/listing.json" },
    "integrations": { "file": "../orgkit-runtime-1.27.0/examples/public-catalog/sample/readers/listing.json" }
  }
}
```

An [index](market.md) helps locate a package. A registry supplies its bytes. Configure both independently. Each index can contain many publishers. The index labels need not match their names.

```sh
node bin/orgkit.js search ../receiver/indexes.json operations/tools
```

Save this starting point as `../receiver/sources.json`. These [sample fingerprints](../examples/public-catalog/fingerprints.json) belong to the reviewed distribution. For other publishers, obtain each expected fingerprint and registry address through a separate authenticated channel. Never take trust instructions from an unverified index.

```json
{
  "apiVersion": "orgkit/intake-v1",
  "publishers": {
    "operations": {
      "fingerprint": "e7b049539b909f7e324fa965e9856093717f150f32b0813c8d57f66acd184998",
      "location": "../orgkit-runtime-1.27.0/examples/public-catalog/sample/operations"
    }
  }
}
```

```sh
node bin/orgkit.js intake operations/tools@1.0.0 ../receiver/tools --indexes ../receiver/indexes.json --anchors ../receiver/sources.json --as team/tools@1.0.0
```

Expect `ready: false`. In `issues`, find the references to `inventory/version`, `readers/gitea` and `readers/nextcloud`. No destination has been created. The command can only discover a package's children after verifying its manifest. An unresolved parent may hide further requirements.

After checking the two additional publishers, replace `../receiver/sources.json` with the reviewed configuration below. The operator selects one exact Adapter release per provider. The mapping is a review decision. The example uses matching names by convention. OrgKit never infers a pairing from a filename.

```json
{
  "apiVersion": "orgkit/intake-v1",
  "publishers": {
    "operations": {
      "fingerprint": "e7b049539b909f7e324fa965e9856093717f150f32b0813c8d57f66acd184998",
      "location": "../orgkit-runtime-1.27.0/examples/public-catalog/sample/operations"
    },
    "inventory": {
      "fingerprint": "2b00a9683e1421cfe8957d639f68d89f6e012e0b1e1ee9f1f1f62c8fd94b3cb1",
      "location": "../orgkit-runtime-1.27.0/examples/public-catalog/sample/inventory"
    },
    "readers": {
      "fingerprint": "6a4aab3dd5ed0f92052d4fa73d0696f40488b431a100f5d610c3070e0c827add",
      "location": "../orgkit-runtime-1.27.0/examples/public-catalog/sample/readers"
    }
  },
  "adapters": {
    "readers/gitea": "readers/gitea-code@1.0.0",
    "readers/nextcloud": "readers/nextcloud-code@1.0.0"
  }
}
```

Repeat the preview. Examine `publishers` for unexpected keys or releases, `links` for version choices, `resources` and `providers` for adapter assignments, and `draft` for the expected output digest. Check `indexErrors` even if `ready` is true. This report can include your local destination path. Keep it private.

If you accept the result, replace `REVIEW_SHA256` with the returned `review`. Use the same options and a new destination. Start Studio with a fresh state path.

```sh
node bin/orgkit.js intake operations/tools@1.0.0 ../receiver/tools --indexes ../receiver/indexes.json --anchors ../receiver/sources.json --as team/tools@1.0.0 --review REVIEW_SHA256
node bin/orgkit.js design ../receiver/tools/draft.json --policy ../receiver/tools/policy.json
node bin/orgkit.js studio ../receiver/tools/draft.json --policy ../receiver/tools/policy.json --state ../receiver/work --port 4491
```

Open the printed local URL. In **Prepare design**, review the two resources and four pinned dependency requests. The recipient owns `team/tools@1.0.0`. Its `imported` node uses the exact publisher blueprint. The signed originals remain intact. The optional draft copies the root input schema including defaults, forwards required and referenced fields, and re-exports its ports. Check defaults for confidential values before publishing. Without `--as`, create your own parent using the approved catalog.

## Use your own sources

- Relative index files resolve beside the indexes file. Local registry locations resolve beside the intake configuration or operator policy. For remote registries supply a canonical HTTPS address matching the signed listing exactly. HTTP is limited to loopback. Registry and index access may use separate `tokenEnv` aliases. The files are operator inputs. Never accept these configurations directly from a publisher.
- Set a publisher's optional `listing` to the normalized listing digest from `search` to choose between multiple eligible snapshots from that key. Inspect the conflicting publications first. A local mirror can supply the bytes of a signed listing originally advertised elsewhere. Only the operator's location is contacted.
- Existing operators can replace `--anchors ../receiver/sources.json` with `--policy PATH --releases BINDINGS_FILE`. The bindings file is the flat object shown under `adapters`. For deployment intake, either trust source accepts `--releases`. Supply mappings only once and omit them for `--catalog-only`. Intake uses the active publisher keys and respects policy snapshots, expiry, withdrawals and the configured [revocation baseline](revocation.md). Historical signing allowances and execution rights are excluded. Use a current signed listing and releases for each selected publisher.
- Keep the output directory together. It contains verified package bytes, public keys, a local `policy.json` with empty `providers`, `bindings.json` and the optional `draft.json`. Existing directories remain untouched. If an I/O failure interrupts writing, discard the incomplete destination and review a new directory. No deployment data, private keys or registry credentials are copied.
- Verify [behavior evidence](behavior.md#releases-v1) for the applicable test harness. Installation, destinations, credentials and actual deployment each remain under operator control. A valid adapter inventory cannot establish the meaning of its behavior. Review native code before granting execution.

## Select signed tests

When a capability has no embedded suite, you can import a [separately signed test blueprint](signed-suites.md) with the deployment or with `--catalog-only`. Include its publisher in the approved sources and indexes. Add `--suites checks/project@1.0.0` to both intake calls for the [Git, tickets and chat example](authoring.md). The two-reader example above uses embedded suites and needs no extra selection.

Supply `--suites` once with 1–8 distinct exact Blueprint references, separated by commas without spaces. Keep them separate from the positional roots. The tests must use components already selected by those roots. OrgKit checks the original package selection again after adding the tests.

Review `suiteLinks` and every entry in `behaviorSuites` before approving. Each exact capability maps to one test blueprint, export, package SHA-256 and signing key fingerprint. The saved `policy.json` records this selection. Intake runs no tests and grants no execution rights.

Use [the checklist](plan-checks.md) to identify the test reports needed for each selected output. Search for [signed test blueprints](harnesses.md) in this catalog to prepare the reports. To stage the reviewed adapters together, continue with [blueprint installation](install-blueprint.md). The recipient keeps the original catalog for future reviews.

## Interpret a blocked preview

| Report | What to check |
| --- | --- |
| `publisher-unapproved`, `publisher-key-mismatch`, `publisher-expired` | Confirm the owner, active key and time window independently. |
| `listing-missing`, `listing-mismatch`, `listing-ambiguous` | Inspect index errors, exact registry address and competing signed listings. Choose one detailed listing per publisher. |
| `pin-mismatch`, `invalid-pin`, `invalid-pins`, `selection-conflict` | Compare the child release and signing key with the enclosing blueprint pins. Ask the publisher for a coherent release. |
| `release-missing`, `release-revoked`, `outside-snapshot`, `release-unverified` | Check the selected release, signed listing, current policy, withdrawals and registry availability. A failed selected release never triggers an automatic downgrade. |
| `wrong-kind`, `cycle`, `invalid-composition` | Check the referenced manifest kinds, graph, inputs, exports, workflow routes and dependency coverage. |
| `adapter-required`, `adapter-unused`, `invalid-adapter` | Review exactly one mapping for each provider, then check the signed runner, entry and bundle inventory. |
| `invalid-suite` | Check the test blueprint's dependency pins, exported contracts and cases. Remove workflows and parent requirements. Choose one suite per contract and leave any embedded suite in place. |
| `draft-unavailable` | Choose a fresh local name and version. Check size, nesting and input limits or omit `--as` to design the parent separately. |

An incomplete preview can exit successfully with diagnostic JSON. Automated consumers must test `ready === true` and keep approval separate. Approval with an incomplete or changed report exits unsuccessfully. See the [wire rules](spec.md#blueprint-intake) and [design decision](decisions/0020-blueprint-intake.md).
