# Build a reusable ticket and chat blueprint

[Deutsch](bausteine.md) · [Contributor guide](../CONTRIBUTING.md) · [Design review](design.md)

A project team wants to choose its own Git repository. The ticket and chat authors can still ship a reusable review desk. Its only requirement is a Git revision called `head`. The enclosing project connects that input to `repo.head`.

| Publisher | Supplies | Consumes |
| --- | --- | --- |
| `forge` | Three contracts and the Git component | A repository at deployment |
| `issues` | A ticket queue | Git revision |
| `chat` | A team log | Ticket queue |
| `desk` | The two components wired together | A revision from its parent |

## Try the complete example

Install Node.js 24 and Git. Run from the root of the [portable runtime](../START.md) or a checkout with dependencies installed.

```powershell
node qualification/authoring.mjs
```

The [exercise](../qualification/authoring.mjs) creates four local signing identities, copies public JSON through disposable Git repositories and cleans up afterwards. Expect two adapter starters, seven pinned releases, three resources and two approval workflows. It also checks a wrong binding, a revoked contract and a stale publication approval. One process controls all four publishers. No adapter runs or receives permission to run.

To test the same seven releases with [separately signed suites](signed-suites.md), choose one of the following commands. Both run the example Node.js adapters under your account in temporary workspaces. Use a reviewed copy of the runtime. An optional runtime directory goes before the flag.

```powershell
node qualification/authoring.mjs --verify
node qualification/authoring.mjs --operate
```

- `--verify` adds the project, a test blueprint and three adapter releases. The test host runs six cases against a local Git checkout and fresh ticket and chat stores. The recipient checks all three endorsed reports without running the adapters. Look for `evidence.matched` equal to 3 and `evidence.recipientExecuted` equal to `false`.
- `--operate` includes verification, then stages and activates the project on a local Hub. The exercise approves one ticket, restarts the Hub with the notification still waiting and approves that message separately. It checks both local records again after reconciliation. All roles use synthetic identities controlled by the exercise.

## 1. Create a local catalog to keep

For a manual run, start PowerShell 7.4 or later in the same OrgKit root. Use one session for the following blocks. This path needs Node.js 24 and works offline. The new directory under your home folder holds the example keys as well as the public files. Keep it private.

The helper signs manifests in a local registry and creates a detailed listing valid for one day. The `example.invalid` URLs are descriptive. All reads use the local paths in `indexes.json` and `anchors.json`. Only this controlled example derives trust from keys it just generated. With real publishers, confirm each fingerprint and registry location independently. Share only the listing and the public registry, never the private key.

```powershell
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
$cli = (Resolve-Path bin/orgkit.js).Path
$sample = (Resolve-Path examples/projects).Path
$work = Join-Path $HOME ('orgkit-author-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $work
Set-Location $work
$indexes = @{ apiVersion = 'orgkit/indexes-v1'; indexes = @{} }
$anchors = @{ apiVersion = 'orgkit/intake-v1'; publishers = @{} }

function New-SamplePublisher([string]$Namespace, [string[]]$Manifests, [string]$Review) {
  $dir = New-Item -ItemType Directory -Path $Namespace
  $key = Join-Path $dir.FullName 'identity'
  node $cli keygen $key
  $approval = @()
  if ($Review) { $approval = '--review', $Review }
  foreach ($manifest in $Manifests) {
    node $cli publish $manifest "$Namespace/registry" --key "$key.key" @approval
  }
  $sources = @{}
  $sources[$Namespace] = @{ location = 'registry'; publicKey = 'identity.pub' }
  @{ sources = $sources; providers = @{} } |
    ConvertTo-Json -Depth 6 | Set-Content "$Namespace/policy.json"
  @{
    namespace = $Namespace
    owner = "Example $Namespace"
    license = 'MIT'
    source = "https://example.invalid/$Namespace"
    location = "https://example.invalid/registry/$Namespace"
    expires = [datetime]::UtcNow.AddDays(1).ToString('yyyy-MM-ddTHH:mm:ssZ')
  } | ConvertTo-Json | Set-Content "$Namespace/details.json"
  node $cli profile "$Namespace/details.json" --policy "$Namespace/policy.json" --key "$key.key" --detailed |
    Set-Content "$Namespace/listing.json"
  $pin = node $cli fingerprint "$key.pub" | ConvertFrom-Json
  $indexes.indexes[$Namespace] = @{ file = "$Namespace/listing.json" }
  $anchors.publishers[$Namespace] = @{ location = "$Namespace/registry"; fingerprint = $pin.fingerprint }
  $indexes | ConvertTo-Json -Depth 6 | Set-Content indexes.json
  $anchors | ConvertTo-Json -Depth 6 | Set-Content anchors.json
}
```

Keep the contracts under `forge`. Change the component names and providers in local copies of the [ticket](../examples/projects/catalog/tickets.json) and [chat](../examples/projects/catalog/channel-log.json) manifests. Each publisher gets a separate key.

```powershell
$files = foreach ($name in 'revision','queue','channel','git') { "$sample/catalog/$name.json" }
New-SamplePublisher forge $files
foreach ($ref in 'issues/tickets','chat/channel-log') {
  $namespace, $slug = $ref.Split('/')
  $part = Get-Content "$sample/catalog/$slug.json" -Raw | ConvertFrom-Json
  $part.name = $ref
  $part.provider = $ref
  $part | ConvertTo-Json -Depth 30 | Set-Content "$slug.json"
  New-SamplePublisher $namespace "$slug.json"
}
node $cli search indexes.json tickets
```

## 2. Inspect the two interfaces

Use `intake --catalog-only` to collect the components and their contracts before choosing adapters. The last positional argument is a new directory. This first call is a preview.

```powershell
$sources = '--catalog-only','--indexes','indexes.json','--anchors','anchors.json'
$parts = 'intake','issues/tickets@1.0.0','chat/channel-log@1.0.0','parts'
$preview = node $cli @parts @sources | ConvertFrom-Json
$preview | ConvertTo-Json -Depth 12
```

Check `scope` for `authoring`, the destination, each publisher fingerprint and the five entries in `releases`. Under `interfaces`, tickets require `head` and provide `queue`. Chat requires `queue` and provides `channel`. Each port lists its original request, resolved reference, signer and SHA-256. Review `links`, `issues` and `indexErrors` before accepting the digest.

```powershell
if (!$preview.ready -or !$preview.review) { throw 'Incomplete preview' }
node $cli @parts @sources --review $preview.review
node $cli catalog forge/queue --policy parts/policy.json
```

The new `parts/policy.json` points to local signed releases and public keys. Its `providers` object is empty. In the catalog output, find the Capability named `forge/queue`. Inspect its schema, the `recent` read, the `open` write and the `created` event.

## 3. Scaffold adapters if you maintain an integration

```powershell
node $cli starter adapter draft/queue queue --from issues/tickets@1.0.0 --policy parts/policy.json
node $cli starter adapter draft/channel channel --from chat/channel-log@1.0.0 --policy parts/policy.json
node $cli review-adapter queue --policy parts/policy.json
node $cli review-adapter channel --policy parts/policy.json
```

Using a Component as the starting point preserves the required and provided port names. Compare `queue/contracts.json` and `channel/contracts.json` with the reviewed interfaces. Both starters use Node.js. Add `--language python` at generation time for Python. The handlers are placeholders. `review-adapter` checks the files and contracts without testing behavior. See [implementing an adapter](adapter-starter.md). The following blueprint keeps using the published components.

## 4. Prepare the part

The [triage draft](../examples/projects/blueprints/triage.json) already declares `requires.head`. Its tracker reads `$parent.head` and its team log reads `tracker.queue`. Give the draft its own publisher name.

```powershell
$desk = Get-Content "$sample/blueprints/triage.json" -Raw | ConvertFrom-Json
$desk.name = 'desk/triage'
$desk.nodes.tracker.use = 'issues/tickets@1.0.0'
$desk.nodes.team.use = 'chat/channel-log@1.0.0'
$desk | ConvertTo-Json -Depth 30 | Set-Content triage.json
$release = node $cli design triage.json --part --policy parts/policy.json --save pinned.json | ConvertFrom-Json
$release | ConvertTo-Json -Depth 30
```

The report's `parentPorts.head` shows the highest compatible revision contract in the approved catalog. This preview stays in the report. The saved `pinned.json` retains the request and pins four dependencies under `metadata["orgkit.dependencies"]`. They cover two components and the queue and channel contracts. The enclosing project supplies the actual revision binding. A contract used elsewhere as a provided output still gets its own pin.

**In Studio**, open the editable draft with the local policy.

```powershell
node $cli studio triage.json --policy parts/policy.json --state studio-state --port 4491
```

Open the printed URL. In **Code**, inspect the top-level `requires` entry. After editing choose **Update canvas**. Select the tracker and check **Connections** for **Parent · $parent.head**. Choose **Prepare design** and **Review blueprint part**. Compare **Required parent ports** with **Pinned dependencies**. Inspect the full JSON for confidential defaults and inline values before confirming **Download release**. Stop Studio with Ctrl+C. The following commands use the CLI file `pinned.json`. If you change the draft, review the changed file and its own digest before signing.

## 5. Connect Git in the parent

After checking the saved manifest, sign that exact file with the fourth local key. The helper passes the design digest from `$release.review` to `publish --review`. Preview the combined catalog in a fresh destination.

```powershell
New-SamplePublisher desk pinned.json $release.review
$project = 'intake','desk/triage@1.0.0','forge/git@1.0.0','project'
$next = node $cli @project @sources | ConvertFrom-Json
$next | ConvertTo-Json -Depth 12
```

Check all four signers and seven releases. This time `forge/git@1.0.0` supplies the revision. After approving the preview, connect the signed desk in the [engineering blueprint](../examples/projects/blueprints/engineering.json).

```powershell
if (!$next.ready -or !$next.review) { throw 'Incomplete preview' }
node $cli @project @sources --review $next.review
$parent = Get-Content "$sample/blueprints/engineering.json" -Raw | ConvertFrom-Json
$parent.name = 'operator/engineering'
$parent.nodes.desk.use = 'desk/triage@1.0.0'
$parent | ConvertTo-Json -Depth 30 | Set-Content engineering.json
node $cli design engineering.json --policy project/policy.json --save engineering-pinned.json
```

The design should list `repo`, `desk/tracker` and `desk/team`. The `review` workflow requests approval to open a ticket on a Git change. The `notify` workflow requests a separate approval to post a team message after ticket creation. Inspect the two routes and seven dependency pins in the complete design.

## Limits and next steps

- Catalog-only intake accepts 1–32 distinct exact Capability, Component or Blueprint references. Supply `--indexes` and either `--anchors` or `--policy`. Omit adapter mappings, `--releases` and `--as`. There is no generated draft or adapter bindings file. Use a fresh destination and repeat review after any change.
- A test author can use the [project test blueprint](../examples/projects/blueprints/behavior.json) to supply cases for `head`, `queue` and `channel` in `metadata["orgkit.suites"]`. Once that blueprint is pinned, signed and listed, select it separately with `--suites checks/project@1.0.0` for preview and approval of the full desk and Git selection in step 5. The two components alone in step 2 omit Git. Inspect `behaviorSuites` in the preview. The manual catalog above contains only the four original publishers.
- `design --part` needs a policy, at least one required parent port and an exported output. A part cannot be deployed alone. Check behavior on the complete parent with a separately approved [adapter mapping and test plan](plan-checks.md).
- To move from design to operation, follow [intake with adapters](intake.md) and [installation](install-blueprint.md) using reviewed implementations for the actual provider names. The sample catalog contains no executable releases. The generated starter projects use different names and still need implementations, tests and signatures.
