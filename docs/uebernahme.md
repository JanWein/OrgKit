# Einen signierten Blueprint in den eigenen Katalog übernehmen

[English](intake.md) · [Adapter gemeinsam installieren](installation.md) · [Laufzeitpaket starten](../START.md) · [Entwürfe prüfen](design.md)

Du möchtest einzelne Verträge, Komponenten oder Teilvorlagen ohne Adapter übernehmen? [So erstellst du einen lokalen Katalog für eigene Bausteine](bausteine.md).

Mit `intake` übernimmst du in OrgKit 1.28.1 den Blueprint `operations/tools@1.0.0` für Gitea und Nextcloud. Du entscheidest, welchen Herausgebern du vertraust und welche Adapter zu den Komponenten gehören. Am Ende kannst du deinen eigenen Entwurf `consumer/tools@1.0.0` in Studio öffnen. Nach dem Entpacken funktioniert die Übung offline, ohne Zugangsdaten oder externe Dienste.

## Schnelltest

Prüfe und entpacke das [Laufzeitpaket](../START.md). Öffne PowerShell 7 im Ordner `orgkit-runtime-1.28.1`. Du brauchst Node.js 24. npm und ein eigener Build entfallen.

```powershell
node qualification/intake.mjs
```

Die [Übung](../qualification/intake.mjs) prüft drei Herausgeber, sechs Releases und die Ablehnung einer veralteten Freigabe. Sie bindet den Blueprint zusätzlich für Web und Mobile ein. Deshalb zeigt der Bericht vier Ressourcen, `providerGrants` gleich `0` und `executed` gleich `false`. Die Übung räumt ihren temporären Katalog wieder auf.

## 1. Mit einem Herausgeber beginnen

Führe die folgenden Blöcke in derselben PowerShell-Sitzung aus. Sie erstellen einen eigenen Arbeitsordner außerhalb der Laufzeit. Für einen dauerhaften Katalog wähle für `$work` ein neues privates Verzeichnis auf deinem Rechner.

Das [Beispiel](../examples/public-catalog/sample/indexes.json) enthält HTTPS-Adressen. Für die Offline-Übung verwendest du die drei lokalen `listing.json` aus demselben Paket. Die zulässigen Schlüssel und das Ablaufdatum stammen aus der [geprüften Fingerabdruckliste](../examples/public-catalog/fingerprints.json). Zunächst vertraust du nur `operations`.

```powershell
$cli = (Resolve-Path bin/orgkit.js).Path
$sample = (Resolve-Path examples/public-catalog/sample).Path
$pins = Get-Content examples/public-catalog/fingerprints.json -Raw | ConvertFrom-Json
$work = New-Item -ItemType Directory -Path (Join-Path ([IO.Path]::GetTempPath()) ([guid]::NewGuid()))
Set-Location $work
$indexes = @{
  apiVersion = 'orgkit/indexes-v1'
  indexes = @{}
}
foreach ($ns in 'operations','inventory','readers') {
  $indexes.indexes[$ns] = @{ file = Join-Path $sample "$ns/listing.json" }
}
$indexes | ConvertTo-Json -Depth 6 | Set-Content indexes.json
function Get-IntakePublisher($ns) {
  @{
    fingerprint = $pins.fingerprints.$ns
    location = Join-Path $sample $ns
    expires = $pins.expires
  }
}
$anchors = @{
  apiVersion = 'orgkit/intake-v1'
  publishers = @{ operations = Get-IntakePublisher 'operations' }
}
$anchors | ConvertTo-Json -Depth 6 | Set-Content anchors.json
$request = 'intake','operations/tools@1.0.0','catalog','--indexes','indexes.json','--anchors','anchors.json'
$first = node $cli @request | ConvertFrom-Json
$first.issues | Format-Table
$first.ready
$first.publishers | ConvertTo-Json -Depth 6
$pins.fingerprints | Format-List
```

Erwarte `ready` gleich `false` und `publisher-unapproved` für den Versionsvertrag von `inventory` und beide Komponenten von `readers`. `issues` nennt die betroffene Referenz und den anfordernden Blueprint. Es gibt noch keinen Wert für `review` und keinen Ordner `catalog`.

## 2. Schlüssel prüfen und Adapter zuordnen

Vergleiche für jeden Namensraum den Fingerabdruck unter `candidates` mit der lokalen Liste. Prüfe auch den zugehörigen Quellordner. Bei fremden Katalogen bestätige Schlüssel und Bezugsort über einen unabhängigen, vertrauenswürdigen Kanal. Übernimm sie nie ungeprüft aus einem Suchergebnis.

Ergänze die beiden Herausgeber erst nach diesem Abgleich.

```powershell
$anchors.publishers.inventory = Get-IntakePublisher 'inventory'
$anchors.publishers.readers = Get-IntakePublisher 'readers'
$anchors | ConvertTo-Json -Depth 6 | Set-Content anchors.json
$second = node $cli @request | ConvertFrom-Json
$second.issues | Format-Table
```

Jetzt meldet OrgKit zweimal `adapter-required`. Weise jedem Provider genau eine Adapterversion zu. Mit `--as` legst du den Namen und die Version deines lokalen Entwurfs fest. Er bindet den signierten Blueprint unter dem Knoten `imported` ein.

```powershell
@{
  'readers/gitea' = 'readers/gitea-code@1.0.0'
  'readers/nextcloud' = 'readers/nextcloud-code@1.0.0'
} | ConvertTo-Json | Set-Content adapters.json
$request += '--releases','adapters.json','--as','consumer/tools@1.0.0'
node $cli @request | Set-Content preview.json
Get-Content preview.json -Raw
```

## 3. Vorschau prüfen und freigeben

Kontrolliere vor der Übernahme den gesamten Bericht.

| Feld                              | Erwartung im Beispiel                                                                                                                                             |
| --------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `root`, `destination`, `draft`    | `operations/tools@1.0.0`, ein neues Ziel `catalog` und `consumer/tools@1.0.0` mit vier festgelegten Abhängigkeiten                                                |
| `publishers`, `releases`          | Drei bestätigte Schlüssel, gültige Angebote ohne Konflikte und sechs signierte Releases mit ihren SHA-256-Werten                                                  |
| `links`, `resources`, `providers` | Beide Komponenten nutzen `inventory/version@1.0.0`. Prüfe für `cloud` und `gitservice` den richtigen Provider, die passende Adapterversion und den Runner `node`. |
| `issues`, `indexErrors`, `ready`  | Beide Listen sind leer und `ready` ist `true`. Prüfe Indexfehler auch bei einer vollständigen Auswahl.                                                            |

Rechne `review` aus der gespeicherten Vorschau nach. OrgKit bildet SHA-256 über das kompakte UTF-8-JSON des Berichts ohne das Feld `review`. Behalte die Feldreihenfolge bei. Der Dateihash von `preview.json` weicht davon ab.

```powershell
@'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
const { review, ...report } = JSON.parse(readFileSync('preview.json', 'utf8'))
const hash = createHash('sha256').update(JSON.stringify(report)).digest('hex')
if (!report.ready || hash !== review) throw Error('Vorschau nicht bestätigt')
console.log(hash)
'@ | node --input-type=module
```

Wenn du die Auswahl akzeptierst, ersetze `GEPRUEFTER_SHA256` durch den geprüften Wert. `@request` übergibt dieselben Argumente einschließlich `--as`. OrgKit prüft die Quellen erneut und berechnet den Bericht neu. Bei `Intake review changed` wiederhole die Vorschau und prüfe die Änderungen vor einer neuen Freigabe.

```powershell
$review = 'GEPRUEFTER_SHA256'
$result = node $cli @request --review $review | ConvertFrom-Json
if ($LASTEXITCODE -ne 0 -or $result.review -ne $review) { throw 'Übernahme fehlgeschlagen' }
$result.output
Get-Content catalog/bindings.json
(Get-Content catalog/policy.json -Raw | ConvertFrom-Json).providers | ConvertTo-Json
$preview = Get-Content preview.json -Raw | ConvertFrom-Json
if ((Get-FileHash catalog/draft.json -Algorithm SHA256).Hash -ne $preview.draft.sha256) {
  throw 'Entwurf weicht von der Vorschau ab'
}
```

Die neue `catalog/policy.json` verweist auf lokale Kopien der signierten Pakete und die öffentlichen Schlüssel. `providers` ist leer. `catalog/bindings.json` hält die beiden Zuordnungen fest. Sie erlauben keine Ausführung und belegen keine funktionale Kompatibilität der Adapter.

Mit der [Prüfliste](pruefliste.md) kannst du jetzt für jeden Ausgang ermitteln, welche Verhaltensnachweise fehlen. Suche danach im selben Katalog nach [passenden Testentwürfen](testentwuerfe.md).

## 4. Entwurf öffnen

```powershell
$design = node $cli design catalog/draft.json --policy catalog/policy.json | ConvertFrom-Json
$design.resources | Format-Table id,package,version
$design.published
$design.review -eq $preview.draft.sha256
```

Erwarte `imported/cloud` und `imported/gitservice`, dann `False` für die Veröffentlichung und `True` für den Hashvergleich. In `catalog/draft.json` stehen die festen Versionen, Paket-Hashes und Signierer für Blueprint, Vertrag und zwei Komponenten. Die Adapter bleiben in der separaten Zuordnungsdatei.

```powershell
node $cli studio catalog/draft.json --policy catalog/policy.json --port 14018
```

Öffne die ausgegebene lokale Adresse. Falls Port 14018 belegt ist, wähle mit `--port` einen freien Port. Wähle **Prepare design** und **Review design** im Modus **Design only**. Beende Studio mit Strg+C. Für einen späteren Betrieb sind eine gesonderte Prüfung und Installation des Adaptercodes, lokale Berechtigungen und ein neuer Ausführungsplan erforderlich.

## Signierte Tests auswählen

Für die beiden Leser oben sind die Testfälle bereits im Vertrag enthalten. Fehlen sie bei einer anderen Capability, kannst du [separat signierte Tests](signierte-tests.md) übernehmen. Im [Projekt für Git, Tickets und Teamkommunikation](bausteine.md) ergänzt du dafür bei Vorschau und Freigabe `--suites checks/project@1.0.0`. Prüfe vorab den Herausgeber des Test-Blueprints und nimm seine Quelle in den freigegebenen Katalog auf.

Gib `--suites` einmal mit 1 bis 8 unterschiedlichen, exakt versionierten Blueprint-Referenzen an. Trenne sie durch Kommas ohne Leerzeichen. Das funktioniert auch mit `--catalog-only`. Die Test-Blueprints müssen sich von den direkt angeforderten Paketen unterscheiden und dürfen nur bereits ausgewählte Komponenten verwenden.

Prüfe in der Vorschau `suiteLinks` und `behaviorSuites`. Pro Vertragsversion siehst du die Referenz des Test-Blueprints, seinen Export, den Pakethash und den Fingerabdruck des Signaturschlüssels. Nach der Freigabe steht die Zuordnung in `policy.json`. Die Übernahme führt keine Tests aus und erteilt keine Ausführungsrechte. Erstelle anschließend die [Prüfliste](pruefliste.md).
