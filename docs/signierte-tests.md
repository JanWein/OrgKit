# Verhaltenstests für fremde Verträge veröffentlichen

[English](signed-suites.md) · [Beispielprojekt erstellen](bausteine.md) · [Verhaltensnachweise](verhaltensnachweis.md)

Ein Herausgeber kann erwartete Werte, Leseaktionen und Ereignisse für bestehende Verträge in einem eigenen signierten Blueprint ergänzen. Die ursprünglichen Komponenten und Verträge bleiben unverändert. Der Betreiber wählt die Tests ausdrücklich mit `intake --suites` aus. Die Signatur zeigt, wer die Testfälle geliefert hat. Eine gesonderte Prüfstelle bestätigt die beobachteten Ergebnisse.

## Lokal ausprobieren

Starte mit Node.js 24 und Git im Stammverzeichnis einer vertrauenswürdigen [Laufzeit](../START.md) oder einer vorbereiteten Arbeitskopie. Wähle einen der Befehle. Alle führen die Beispieladapter unter deinem Benutzerkonto mit synthetischen Daten aus. Nutze eine Wegwerfumgebung. Mit `--operate` und `--compare` startet zusätzlich ein lokaler Hub auf der Loopback-Adresse.

```powershell
node qualification/authoring.mjs --verify
node qualification/authoring.mjs --operate
node qualification/authoring.mjs --compare
```

- `--verify` verwendet neun lokale Herausgeberschlüssel und zwölf signierte Pakete. Auf dem Testrechner laufen sechs Fälle. Der Empfänger prüft drei signierte Berichte ohne Adapterausführung. Erwarte `evidence.matched` gleich 3 und `evidence.recipientExecuted` gleich `false`.
- `--operate` wiederholt die Prüfung und ergänzt Installation, Aktivierung und zwei getrennte Freigaben. Der Hub startet zwischen Ticket und Teamnachricht neu. Erwarte ein Ticket, eine Nachricht und `deployment.duplicatesAfterReconcile` gleich 0.
- `--compare` [vergleicht zwei Ticketimplementierungen](gemeinsame-tests.md) anhand derselben Testfälle. Du brauchst Python 3.12 mit SQLite unter dem Befehlsnamen `python`. Für das gesamte Projekt ergeben sich acht Testfälle und vier signierte Berichte.

Die [Übung](../qualification/project-checks.mjs) simuliert alle Rollen auf einem Rechner und entfernt ihre temporären Dateien. Sie belegt weder eine unabhängige Nutzung noch eine Zertifizierung.

## 1. Den Test-Blueprint anpassen

Arbeite nach Schritt 5 der [Anleitung für Bausteine](bausteine.md) in derselben PowerShell-Sitzung ab Version 7.4 weiter. Du benötigst den privaten Arbeitsordner, die Hilfsfunktion `New-SamplePublisher` und noch gültige Angebote. Die folgenden Befehle verwenden neue Pfade und lokale Register.

Öffne [behavior.json](../examples/projects/blueprints/behavior.json). Die Datei verbindet `forge/git` mit `desk/triage` und prüft dieselben Erwartungen für Billing und Stock.

| Export | Erwartetes erstes Ergebnis | Zusätzliche Prüfungen |
| --- | --- | --- |
| `head` | Projekt und unabhängig ermittelter Git-Commit | `current` liefert dieselbe Revision und `changed` meldet sie |
| `queue` | Keine angelegten Tickets | `recent` liefert eine leere Liste und es gibt keine Ereignisse |
| `channel` | Keine Tickets und Nachrichten | `recent` liefert eine leere Liste und es gibt keine Ereignisse |

Bearbeite für eigene Tests eine Kopie und setze unten `$draft` auf deren Pfad. Wähle Herausgeber, Namen und Version. Die Anschlüsse unter `metadata["orgkit.suites"].ports` müssen zu `provides` und `exports` passen. Jeder Anschluss verwendet `orgkit/behavior-v1` mit 1 bis 16 eindeutigen Fallkennungen. Lege Eingaben und erwartete Ergebnisse fest. Mit `{"$fixture":"commit"}` verweist du auf einen separat ermittelten Testwert. Ein leeres Array `events` verlangt, dass keine Ereignisse auftreten. Lässt du das Feld weg, entfällt diese Prüfung.

```powershell
$suite = 'checks/project@1.0.0'
$draft = Join-Path $sample 'blueprints/behavior.json'
$test = node $cli design $draft --policy project/policy.json --save tests-pinned.json | ConvertFrom-Json
$test.manifest.metadata | ConvertTo-Json -Depth 30
```

Prüfe vor dem Signieren die Testfälle und sieben festgelegten Abhängigkeiten. Der Test-Blueprint braucht einen vollständigen Aufbau ohne offene Anschlüsse zum Elternprojekt, Workflows, Verschiebungen oder Datenübertragungen. Alle Komponenten einschließlich Hilfskomponenten müssen schon zur angeforderten Auswahl gehören. Jeder deklarierte Testexport muss auf einen tatsächlichen Komponentenausgang dieser Auswahl verweisen.

## 2. Testdefinitionen ohne Adapter übernehmen

```powershell
New-SamplePublisher checks tests-pinned.json $test.review
$only = 'intake','desk/triage@1.0.0','forge/git@1.0.0','test-catalog','--catalog-only'
$lookup = '--indexes','indexes.json','--anchors','anchors.json','--suites',$suite
$preview = node $cli @only @lookup | ConvertFrom-Json
$preview | ConvertTo-Json -Depth 12
```

Prüfe `publishers`, `releases`, `suiteLinks`, `issues` und `indexErrors`. Die drei Einträge in `behaviorSuites` ordnen jeder exakten Vertragsversion den Test-Blueprint, Export, Paketprüfwert und Signaturschlüssel zu. Wiederhole die Anfrage erst nach deiner Prüfung mit dem Freigabewert der Vorschau.

```powershell
if (!$preview.ready -or !$preview.review) { throw 'Incomplete preview' }
node $cli @only @lookup --review $preview.review
node $cli catalog checks/project --policy test-catalog/policy.json
```

Damit erhältst du lokale Pakete, öffentliche Schlüssel und eine Policy mit leerem `providers`-Objekt. Es sind noch keine Tests gelaufen. Bei der regulären Übernahme und mit `--catalog-only` akzeptiert `--suites` ein bis acht unterschiedliche exakte Blueprint-Referenzen in einem Argument, durch Kommas ohne Leerzeichen getrennt. Gib diese Referenzen getrennt von den angeforderten Ausgangspaketen an. Insgesamt sind bis zu 256 Testzuordnungen möglich. Ohne `--suites` werden keine externen Tests ausgewählt. Enthält der Vertrag bereits `orgkit.behavior`, lehnt OrgKit einen Ersatz ab.

Standardmäßig wählst du pro Vertragsversion einen Testexport. Für den Vergleich mehrerer Implementierungen ergänze `--suites` bei Vorschau und Freigabe um `--by-output`. Das geht in beiden Modi. Prüfe in `behaviorSuites` den gemeinsamen Prüfwert `suite` je Vertragsversion und die Zuordnung für jeden ausgewählten Komponentenausgang, etwa `partner/tickets@1.0.0#queue`. Nicht ausgewählte Ausgänge dieses Vertrags behalten den Status `missing-suite`. Verwende für alle Implementierungen identische Testfälle und Testwerte. Lass jeden Ausgang mit einem eigenen signierten Bericht bestätigen.

## 3. Die Tests für eine Bereitstellung übernehmen

Prüfe für das lokale Beispiel zuerst das gespeicherte Projekt und den [Beispieladapter](../examples/projects/provider.mjs). Der folgende Block signiert das Projekt und erzeugt drei lokale Adapterpakete mit denselben Providernamen wie die Übung. Er erteilt keine Ausführungsrechte. Verwende für eigene Releases unabhängig geprüfte Quellen und Adapterzuordnungen.

```powershell
$projectReview = node $cli design engineering.json --policy project/policy.json | ConvertFrom-Json
New-SamplePublisher operator engineering-pinned.json $projectReview.review
$program = Get-Content "$sample/provider.mjs" -Raw
$bindings = @{
  'forge/git' = 'localgit/reader@1.0.0'
  'issues/tickets' = 'localqueue/issues@1.0.0'
  'chat/channel-log' = 'localchat/messages@1.0.0'
}
foreach ($provider in $bindings.Keys) {
  $name, $version = $bindings[$provider].Split('@')
  $namespace = $name.Split('/')[0]
  $slug = $provider.Split('/')[1]
  $code = $program.Replace("'forge/$slug'", "'$provider'")
  $bytes = [Text.Encoding]::UTF8.GetBytes($code)
  $digest = [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($bytes)).ToLowerInvariant()
  @{
    apiVersion = 'orgkit/v1'; kind = 'Adapter'; name = $name; version = $version
    title = $provider; runner = 'node'; sha256 = $digest
    content = [Convert]::ToBase64String($bytes)
  } | ConvertTo-Json | Set-Content "$namespace.json"
  New-SamplePublisher $namespace "$namespace.json"
}
$bindings | ConvertTo-Json | Set-Content bindings.json
$profiles = foreach ($ns in 'localgit','localqueue','localchat') {
  $indexes.indexes.Remove($ns)
  Get-Content "$ns/listing.json" -Raw
}
('[' + ($profiles -join ',') + ']') | Set-Content tools.json
$indexes.indexes.tools = @{ file = 'tools.json' }
$indexes | ConvertTo-Json -Depth 6 | Set-Content indexes.json
```

OrgKit liest bis zu acht Indexquellen. Deshalb bündelt der letzte Teil die drei signierten Adapterangebote unverändert in einer JSON-Liste. Alle neun Herausgeber behalten eigene Vertrauensanker.

Nutze die reguläre Übernahme mit denselben Argumenten aus `@lookup`, einschließlich `--suites checks/project@1.0.0`.

```powershell
$full = 'intake','operator/engineering@1.0.0','catalog','--as','recipient/project@1.0.0','--releases','bindings.json'
$selected = node $cli @full @lookup | ConvertFrom-Json
$selected | ConvertTo-Json -Depth 12
```

Kontrolliere die zwölf exakten Releases, drei Adapterzuordnungen und drei Testzuordnungen. Gib die neue Übernahme frei und prüfe anschließend den vorgeschlagenen Test-Blueprint.

```powershell
if (!$selected.ready -or !$selected.review) { throw 'Incomplete preview' }
node $cli @full @lookup --review $selected.review
$deployment = '--policy','catalog/policy.json','--releases','catalog/bindings.json'
$find = 'find-harnesses','catalog/draft.json',$suite
$plan = node $cli @find @deployment | ConvertFrom-Json
$plan | ConvertTo-Json -Depth 12
```

Vergleiche die Exportnamen, sechs Fälle, zulässigen Leseaktionen und den einzigen Testwert `commit`. Speichere nach der Prüfung den umschließenden Blueprint und die Vorlage.

```powershell
node $cli @find @deployment --save tests --review $plan.review
```

Verwende `tests/harness.json` unverändert. Diese Datei bindet den signierten Test-Blueprint als Unterprojekt mit fester Version ein. So enthält der Nachweis auch den Paketprüfwert und den Herausgeber des Tests. Der ursprüngliche Entwurf allein genügt dafür nicht.

## 4. Testrechner und Prüfung trennen

Führe diesen Abschnitt nur auf einem isolierten Testrechner mit geprüften Adapterinstallationen aus. Du brauchst eine eigene `catalog/host.json` mit den freigegebenen Testzuordnungen sowie ein temporäres Git-Repository namens `checkout`. Setze `$cli` auf die vertrauenswürdige CLI dieses Rechners. Übertrage die geprüften Dateien aus `tests` und halte private Signaturschlüssel vom Testrechner fern. Die [Testumgebung der Übung](../qualification/project-evidence.mjs) zeigt die Dateiprüfung, den Repository-Zugriff und die genauen Leserechte. Auch das Anlegen und Löschen von Ressourcen kann echte Systeme verändern. Ein neuer Zustandsordner bietet keine Isolation.

```powershell
$commit = git -C checkout rev-parse --verify 'HEAD^{commit}'
@{ commit = $commit } | ConvertTo-Json | Set-Content tests/fixtures.json
$head = 'tests/harness.json','head','--releases','tests/bindings.json','--input','tests/fixtures.json'
node $cli exercise @head --policy catalog/host.json --state run-head > head-statement.json
```

Wiederhole den Aufruf für `queue` und `channel` mit jeweils neuen Zustandsordnern und Berichtsdateien. Lass bei diesen beiden Ausgängen `--input` weg. Setze auf einem getrennten Prüfrechner `$cli` auf die vertrauenswürdige CLI. Verwende den eigenen Katalog, denselben umschließenden Blueprint, dieselben Adapterzuordnungen, unabhängig geprüfte Testwerte und den empfangenen Bericht.

```powershell
$head = 'tests/harness.json','head','--releases','tests/bindings.json','--input','tests/fixtures.json'
node $cli review-statement head-statement.json @head --policy catalog/policy.json
```

Prüfe `suiteSource`, die Beobachtungen und die Testumgebung. Bei der Katalogprüfung bleibt `executionPinsChecked` auf `false`. Sie kann die tatsächliche Durchführung nicht belegen. Folge für jeden akzeptierten Bericht der [Anleitung zum Signieren und Verifizieren](behavior.md#releases-v1). Der Prüfschlüssel muss sich von allen ausgewählten Herausgeberschlüsseln der Bereitstellung und sämtlicher Testberichte unterscheiden. Bestätige den Fingerabdruck unabhängig. Empfänger können die ausgefüllte [Prüfliste](pruefliste.md) vor der Installation kontrollieren. Die Tests decken die genannten Leseaktionen und ersten Ereignisse ab. Die beiden Schreibvorgänge erfordern eigene Prüfungen im Betrieb.
