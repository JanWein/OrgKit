# Betriebsrechte vor dem Einsatz prüfen

[English](activation.md) · [Adapter installieren](installation.md) · [OpenAPI-Leser](openapi.md) · [Verhaltensnachweise](verhaltensnachweis.md)

Welche Dienste dürfen die beiden Versionsleser ansprechen? Bekommt ein Adapter unnötig Zugangsdaten? Mit `review-activation` vergleichst du eine vorgeschlagene Betriebs-Policy mit der freigegebenen Installation. Die Prüfung startet keinen Adapter und ruft die vorgeschlagenen Ziele nicht auf.

## Schnelltest in Studio mit Git, Tickets und Teamkommunikation

Starte im [entpackten Laufzeitpaket](../START.md) mit Node.js 24 und Git die folgende Übung. Sie läuft unabhängig von der anschließenden Anleitung für zwei Versionsleser. Die mitgelieferten nativen Adapter laufen mit deinen Benutzerrechten. Das Beispiel verwendet ein temporäres Git-Repository und SQLite.

```powershell
node qualification/install-blueprint.mjs --studio
```

Das Erstellen der Pakete und die Verhaltenstests können einige Minuten dauern. Die Übung prüft und bestätigt die erwarteten Betriebsrechte für die Beispieldaten. Der Hub wartet dann mit einem Vorschlag auf deine Entscheidung.

1. Öffne die angezeigte lokale Adresse. Kopiere das Token für **Operator** aus der genannten privaten Datei. Behalte die Datei für den späteren Vergleich des Git-Commits. Öffne **desk → Workspace operations → Proposals → planner · 3 resources**. Der Vorschlag läuft nach fünf Minuten ab. Starte die Übung bei Bedarf neu.
2. Unter **Activation at planning** siehst du zwei Leseaktionen und zwei Schreibaktionen. Als Operator darfst du hier lesen und einzelne Zustellungen freigeben. Direkte Schreibzugriffe sind gesperrt. Prüfe den Plan und wähle **Approve deployment** für den Einsatz oder **Reject proposal** zum Ablehnen.
3. Vergleiche unter **Deliveries → review · waiting** den Commit mit der privaten Datei. Mit **Approve → Refresh activity → Process due deliveries** lässt du das Ticket anlegen.
4. Wähle **Revisions → Reconcile now**. Prüfe unter **Deliveries → notify · waiting** die Nummer des Tickets und den Commit. Sende die Nachricht mit der gleichen Klickfolge wie in Schritt 3 oder lehne sie separat ab.
5. Öffne **Actions → imported · queue.recent → Invoke action**. Wiederhole die Abfrage über **Back to actions → imported · channel.recent → Invoke action**. Nach beiden Freigaben enthalten die Listen je einen Eintrag zu demselben Commit.

Beende den Test mit der Eingabetaste im Terminal. Der Hub stoppt und verwirft den temporären Arbeitsordner samt Anmeldedatei. Mit `--operate` anstelle von `--studio` kannst du in einem neuen Testlauf automatisch prüfen, dass ein Neustart und eine zwischenzeitlich geänderte Policy keine Nachricht doppelt auslösen.

## 1. Die Installation als Ausgangspunkt prüfen

Führe zuerst die [lokale Installation ohne Verhaltensnachweise](installation.md#lokale-installation-ohne-verhaltensnachweise) für `operations/tools@1.0.0` bis einschließlich Schritt 3 aus. Bleibe in derselben PowerShell-7-Sitzung im privaten Arbeitsordner. Du brauchst Node.js 24 und die Variablen `$cli`, `$installed` und `$approval`. Verwende für `--review` den geprüften Hash der **Installation**. Der Hash der Katalogübernahme gehört zu einem anderen Schritt.

```powershell
function Get-ToolsActivationReview([string]$Candidate, [string]$AcceptedReview) {
  $arguments = @(
    'review-activation', 'catalog/draft.json', 'installation', $Candidate,
    '--policy', 'catalog/policy.json', '--releases', 'catalog/bindings.json',
    '--without-evidence', '--review', $approval
  )
  if ($PSBoundParameters.ContainsKey('AcceptedReview')) {
    $arguments += '--approve', $AcceptedReview
  }
  $report = node $cli @arguments | ConvertFrom-Json
  if ($LASTEXITCODE -ne 0 -or $report.installation -ne $approval) {
    throw 'Die Betriebsrechte konnten nicht geprüft werden'
  }
  $report
}
$start = Get-ToolsActivationReview $installed.output
$start | Select-Object installation,review,ready,withoutEvidence,executed,credentialsChecked
$start.providers | ConvertTo-Json -Depth 10
```

`--policy` verweist auf den ursprünglichen lokalen Katalog ohne Provider-Freigaben. Der erste Vergleich verwendet die unveränderte Installations-Policy selbst als Kandidatin. Beide Ressourcen sollten ohne Ziel und mit leeren `credentials` erscheinen. Erwarte `executed` und `credentialsChecked` gleich `false`.

Die Übung verwendet wie die Installation ausdrücklich `--without-evidence`. Wenn du stattdessen mit signierten Nachweisen installiert hast, verwende wieder dieselbe Option `--checks` mit der zugehörigen Prüfdatei. Bewahre die Installation, den Entwurf und den Katalog am geprüften Ort auf.

## 2. Zwei Ziele vorschlagen

Lege die Kandidaten neben der Installations-Policy ab. Die folgenden Befehle verwenden ausschließlich Beispieladressen und überschreiben keine Dateien. Sie erstellen auch vier absichtlich abweichende Varianten für den Vergleich. Verwende keine dieser Dateien für einen echten Einsatz.

```powershell
@'
import { readFileSync, writeFileSync } from 'node:fs'
const installed = JSON.parse(readFileSync(process.argv[2], 'utf8'))
function save(name, policy) {
  writeFileSync('catalog/' + name + '.json', JSON.stringify(policy, null, 2) + '\n',
    { flag: 'wx', mode: 0o600 })
}
const proposal = structuredClone(installed)
proposal.providers['readers/gitea'].destination = 'https://git.example.invalid/api/v1/version'
proposal.providers['readers/nextcloud'].destination = 'https://cloud.example.invalid/status.php'
save('ziele', proposal)
const shifted = structuredClone(proposal)
shifted.providers['readers/gitea'].destination = 'https://git.example.invalid/anderer-pfad'
save('anderes-ziel', shifted)
const excess = structuredClone(proposal)
excess.providers['readers/gitea'].secretFiles = { TOKEN: 'nicht-vorhanden.txt' }
save('zusaetzlicher-zugriff', excess)
excess.providers['readers/gitea'].secretFiles.TOKEN = 'anderer-verweis.txt'
save('anderer-verweis', excess)
const unused = structuredClone(proposal)
unused.providers['readers/gitea'].actions = ['inventory/version#download']
save('ungenutzte-aktion', unused)
'@ | node --input-type=module - $installed.output
if ($LASTEXITCODE -ne 0) { throw 'Beispieldateien prüfen' }

$proposal = Get-ToolsActivationReview 'catalog/ziele.json'
$proposal.providers.resources | Select-Object id,package,destination,credentials |
  ConvertTo-Json -Depth 6
$proposal.providers | Select-Object provider,enabled,missing,unusedActions |
  ConvertTo-Json -Depth 6
```

| Ressource | Erwartetes Ziel in der Policy | Zweck |
| --- | --- | --- |
| `imported/gitservice` | `https://git.example.invalid/api/v1/version` | Gitea-Version lesen |
| `imported/cloud` | `https://cloud.example.invalid/status.php` | Nextcloud-Version lesen |

Der Bericht zeigt unter `destination.origin` Protokoll und Host sowie gegebenenfalls den Port. Prüfe den Host anhand deiner freigegebenen Dienste und den Pfad anhand der jeweiligen `operation.json` aus der Installation. Die Zielprüfung allein belegt weder die Erreichbarkeit noch die fachliche Eignung des Dienstes.

Die Listen `enabled`, `missing` und `unusedActions` bleiben hier leer. Der [Versionsvertrag](../examples/openapi/version.json) definiert keine aufrufbaren Aktionen. Die Adapter lesen die Versionsdaten beim Anwenden und bei der Zustandsprüfung. Auch ohne Aktionsrechte ist deshalb die Wahl des Ziels wichtig.

## 3. Abweichungen erkennen

```powershell
$shifted = Get-ToolsActivationReview 'catalog/anderes-ziel.json'
$excess = Get-ToolsActivationReview 'catalog/zusaetzlicher-zugriff.json'
$changed = Get-ToolsActivationReview 'catalog/anderer-verweis.json'
$unused = Get-ToolsActivationReview 'catalog/ungenutzte-aktion.json'
foreach ($report in $proposal,$shifted,$excess,$changed,$unused) {
  $resource = $report.providers.resources | Where-Object id -eq 'imported/gitservice'
  [pscustomobject]@{
    Ursprung = $resource.destination.origin
    Zielhash = $resource.destination.digest
    Aliase = $resource.credentials.alias -join ', '
    Ueberzaehlig = $report.providers.unusedActions -join ', '
    Bestaetigbar = $report.ready
    Policyhash = $report.policyDigest
    Pruefwert = $report.review
  } | Format-List
}
if ($proposal.policyDigest -eq $shifted.policyDigest -or $excess.policyDigest -eq $changed.policyDigest -or
    $proposal.review -eq $shifted.review -or $excess.review -eq $changed.review -or $unused.ready) {
  throw 'Erwartete Änderung fehlt'
}
```

Vergleiche `policyDigest` für den Inhalt der Policy. In den Prüfwert `review` fließt auch der Ablageort der Policy ein. Bereits eine Umbenennung der Datei macht eine neue Prüfung erforderlich.

- In `anderes-ziel.json` bleibt der Host gleich. Der geänderte Pfad verändert den Zielhash und den Prüfwert `review`. Verwirf den Vorschlag, weil der Pfad von der geprüften Operation abweicht.
- In `zusaetzlicher-zugriff.json` bleibt der Zielhash gleich. Der zusätzliche Alias `TOKEN` verändert den Prüfwert. Die Datei muss für die Prüfung nicht existieren. Beide mitgelieferten OpenAPI-Beschreibungen kommen ohne Zugangsdaten aus. Verwirf den unnötigen Zugriff.
- In `anderer-verweis.json` bleibt auch der Alias `TOKEN` gleich. Ein anderer Dateiverweis ändert den Prüfwert erneut. Die Ausgabe verrät weder die Dateinamen der Zugangsdaten noch deren Inhalt.
- In `ungenutzte-aktion.json` passt `inventory/version#download` zu keinem Ausgang des Gitea-Lesers. Das Recht steht unter `unusedActions`, `ready` ist `false` und eine Bestätigung ist gesperrt.

Bei eigenen Blueprints nennt `enabled` die erlaubten Aktionen je konkretem Ausgang. Prüfe insbesondere Schreibrechte, die kein Workflow braucht. `missing` zeigt fehlende Aktionsrechte für Workflow-Ziele. `unusedActions` nennt erteilte Rechte, die zu keinem ausgewählten Ausgang des Providers passen. Bei gemeinsam genutzten Providern kontrolliere für jede Ressource die Ziele und die Aliase für Zugangsdaten.

## 4. Die geprüfte Konfiguration für den Hub bestätigen

Lies den vollständigen Bericht für `ziele.json` und vergleiche ihn mit den unabhängig festgelegten Zielen und Rechten. Für diese Übung gelten die beiden Beispieladressen aus Schritt 2. Bestätige nur diesen Vorschlag. Auch beim falschen Zielpfad und beim unnötigen Datei-Alias kann `ready` gleich `true` sein. Die fachliche Prüfung der Ziele und benötigten Zugriffe liegt bei dir.

```powershell
$proposal | ConvertTo-Json -Depth 10
```

Entscheide erst nach der Prüfung, ob du den Vorschlag bestätigst. Ersetze `BETRIEBS_SHA256` durch den geprüften Wert `review` aus diesem Bericht. Die Funktion verwendet weiterhin `--review` für die Installationsfreigabe. Mit `--approve` übergibst du zusätzlich deine Entscheidung über die Betriebsrechte.

```powershell
$accepted = 'BETRIEBS_SHA256'
if (!$proposal.ready -or $accepted -cne $proposal.review) { throw 'Vorschlag oder Prüfwert prüfen' }
$confirmed = Get-ToolsActivationReview 'catalog/ziele.json' -AcceptedReview $accepted
if ($confirmed.review -cne $accepted -or !$confirmed.activation) {
  throw 'Betriebsrechte nicht bestätigt'
}
$confirmed.activation | ConvertTo-Json
```

Erst die erfolgreiche Bestätigung liefert das Objekt `activation`. Der Befehl schreibt keine Konfiguration und startet keinen Dienst. Für ein eigenes Projekt mit realen, freigegebenen Zielen wiederholst du die Prüfung und übernimmst das gesamte Objekt als `activation` in den [Hub-Projekteintrag](activation.md). Die vier Prüfsummen `installation`, `blueprint`, `selections` und `review` gehören zusammen.

Mit dieser Einstellung prüft der Hub bei der Planung den Entwurf, die aufgelösten Paketversionen und die Betriebs-Policy am bestätigten Ort. Wenn sich etwa der Zielpfad ändert, verweigert er die Planung. Prüfe dann den neuen Bericht, aktualisiere nach Freigabe den Projekteintrag und erstelle einen neuen Plan.

Der Prüfwert bindet die vorgeschlagene Konfiguration einschließlich der Verweise auf Zugangsdaten. Ein anderer Inhalt hinter demselben Verweis kann unentdeckt bleiben. Schütze die lokalen Dateien und prüfe die Betriebsumgebung gesondert. Native Adapter laufen mit den Rechten des ausführenden Kontos.
