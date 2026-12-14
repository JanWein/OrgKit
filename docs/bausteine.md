# Einen Baustein für Tickets und Teamkommunikation erstellen

[English](authoring.md) · [Leitfaden für Mitwirkende](../CONTRIBUTING.md) · [Entwürfe prüfen](design.md)

Jedes Projektteam möchte sein Git-Repository selbst auswählen. Für die Bearbeitung von Tickets und die Benachrichtigung des Teams können alle denselben Blueprint verwenden. Er braucht nur einen Eingang namens `head` für die Git-Revision. Das übergeordnete Projekt verbindet diesen Eingang mit `repo.head`.

| Herausgeber | Liefert | Benötigt |
| --- | --- | --- |
| `forge` | Drei Verträge und die Git-Komponente | Ein Repository für den späteren Betrieb |
| `issues` | Eine Ticketliste | Git-Revision |
| `chat` | Ein Teamprotokoll | Ticketliste |
| `desk` | Die beiden verbundenen Komponenten | Eine Revision aus dem übergeordneten Projekt |

## Den gesamten Ablauf ausprobieren

Du brauchst Node.js 24 und Git. Starte im Stammverzeichnis des [Laufzeitpakets](../START.md) oder einer Arbeitskopie mit installierten Abhängigkeiten.

```powershell
node qualification/authoring.mjs
```

Die [Übung](../qualification/authoring.mjs) erzeugt vier lokale Schlüsselpaare, kopiert öffentliche JSON-Dateien über temporäre Git-Repositories und räumt anschließend auf. Erwarte zwei Adaptervorlagen, sieben festgelegte Releases, drei Ressourcen und zwei Abläufe mit Freigabe. Die Übung prüft auch die Ablehnung einer falschen Verbindung, eines widerrufenen Vertrags und einer veralteten Freigabe zur Veröffentlichung. Ein Prozess steuert alle vier Herausgeber. Kein Adapter läuft oder erhält Ausführungsrechte.

Für dieselben sieben Releases kannst du [separat signierte Tests](signierte-tests.md) ausprobieren. Wähle dafür einen der folgenden Befehle. Beide führen die Node.js-Beispieladapter unter deinem Benutzerkonto in temporären Verzeichnissen aus. Verwende ein geprüftes Laufzeitpaket. Einen optionalen Pfad zum Laufzeitverzeichnis gibst du vor dem Schalter an.

```powershell
node qualification/authoring.mjs --verify
node qualification/authoring.mjs --operate
```

- `--verify` ergänzt das Projekt, einen Test-Blueprint und drei Adapter-Releases. Der Testrechner führt sechs Fälle mit einem lokalen Git-Repository und leeren Speichern für Tickets und Nachrichten aus. Der Empfänger prüft alle drei signierten Berichte, ohne die Adapter zu starten. Prüfe, ob `evidence.matched` den Wert 3 und `evidence.recipientExecuted` den Wert `false` hat.
- `--operate` installiert und aktiviert das Projekt nach erfolgreicher Prüfung auf einem lokalen Hub. Die Übung gibt ein Ticket frei, startet den Hub mit der wartenden Nachricht neu und gibt die Nachricht separat frei. Nach dem Abgleich prüft sie beide lokalen Einträge erneut. Die Übung steuert alle Rollen mit synthetischen Identitäten.

## 1. Einen lokalen Katalog anlegen

Öffne für den manuellen Ablauf PowerShell ab Version 7.4 im selben OrgKit-Stammverzeichnis. Führe die folgenden Blöcke in einer Sitzung aus. Dafür genügt Node.js 24. Alle Schritte funktionieren offline. Der neue Ordner unter deinem Benutzerverzeichnis enthält neben den öffentlichen Dateien auch die Testschlüssel. Halte ihn privat.

Die Hilfsfunktion signiert die Manifeste in einem lokalen Register und erstellt ein detailliertes Angebot für einen Tag. Die URLs unter `example.invalid` dienen nur der Beschreibung. OrgKit liest die lokalen Pfade aus `indexes.json` und `anchors.json`. Nur für diese Übung übernehmen wir Fingerabdrücke direkt aus den gerade erzeugten Schlüsseln. Bei fremden Herausgebern prüfst du Fingerabdruck und Bezugsort über einen unabhängigen Kanal. Gib nur das Angebot und das öffentliche Register weiter. Der private Schlüssel bleibt bei dir.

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

Die Verträge bleiben bei `forge`. Ändere in lokalen Kopien der Manifeste für [Tickets](../examples/projects/catalog/tickets.json) und [Teamkommunikation](../examples/projects/catalog/channel-log.json) den Komponentennamen und den Provider. Jeder Herausgeber erhält einen eigenen Schlüssel.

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

## 2. Die Schnittstellen prüfen

Mit `intake --catalog-only` holst du die beiden Komponenten und ihre Verträge schon vor der Adapterauswahl. Das letzte Positionsargument gibt den neuen Zielordner an. Der erste Aufruf zeigt die Vorschau.

```powershell
$sources = '--catalog-only','--indexes','indexes.json','--anchors','anchors.json'
$parts = 'intake','issues/tickets@1.0.0','chat/channel-log@1.0.0','parts'
$preview = node $cli @parts @sources | ConvertFrom-Json
$preview | ConvertTo-Json -Depth 12
```

Kontrolliere `scope` mit dem Wert `authoring`, das Ziel, die Fingerabdrücke und alle fünf Einträge in `releases`. Unter `interfaces` siehst du die Anschlüsse. Die Ticketkomponente benötigt `head` und liefert `queue`. Das Teamprotokoll benötigt `queue` und liefert `channel`. Pro Anschluss nennt OrgKit die Versionsanforderung, die gewählte Referenz, den Signaturschlüssel und den SHA-256-Wert. Prüfe `links`, `issues` und `indexErrors`, bevor du die Übernahme freigibst.

```powershell
if (!$preview.ready -or !$preview.review) { throw 'Incomplete preview' }
node $cli @parts @sources --review $preview.review
node $cli catalog forge/queue --policy parts/policy.json
```

Die neue Datei `parts/policy.json` verweist auf lokale signierte Releases und öffentliche Schlüssel. Das Objekt `providers` ist leer. Suche in der Ausgabe nach der Capability `forge/queue`. Prüfe das Schema, die Leseaktion `recent`, die Schreibaktion `open` und das Ereignis `created`.

## 3. Bei Bedarf eigene Adapter vorbereiten

```powershell
node $cli starter adapter draft/queue queue --from issues/tickets@1.0.0 --policy parts/policy.json
node $cli starter adapter draft/channel channel --from chat/channel-log@1.0.0 --policy parts/policy.json
node $cli review-adapter queue --policy parts/policy.json
node $cli review-adapter channel --policy parts/policy.json
```

Wenn du von einer Komponente ausgehst, bleiben die Namen der Eingänge und Ausgänge erhalten. Vergleiche `queue/contracts.json` und `channel/contracts.json` mit den geprüften Schnittstellen. Beide Vorlagen verwenden Node.js. Für Python ergänzt du beim Erzeugen `--language python`. Die Funktionen sind Platzhalter. `review-adapter` prüft die Dateien und Verträge, ohne das Verhalten zu testen. Das [Python-Beispiel für Tickets](../examples/adapter-author/README.md) zeigt die nächsten Schritte. Der folgende Blueprint verwendet weiterhin die veröffentlichten Komponenten.

## 4. Den Baustein vorbereiten

Im [Triage-Entwurf](../examples/projects/blueprints/triage.json) ist `requires.head` schon deklariert. Die Ticketkomponente liest `$parent.head`, das Teamprotokoll liest `tracker.queue`. Gib dem Entwurf einen eigenen Herausgebernamen.

```powershell
$desk = Get-Content "$sample/blueprints/triage.json" -Raw | ConvertFrom-Json
$desk.name = 'desk/triage'
$desk.nodes.tracker.use = 'issues/tickets@1.0.0'
$desk.nodes.team.use = 'chat/channel-log@1.0.0'
$desk | ConvertTo-Json -Depth 30 | Set-Content triage.json
$release = node $cli design triage.json --part --policy parts/policy.json --save pinned.json | ConvertFrom-Json
$release | ConvertTo-Json -Depth 30
```

Unter `parentPorts.head` zeigt OrgKit die höchste kompatible Version des Revisionsvertrags im freigegebenen Katalog. Diese Vorschau bleibt im Bericht. Die gespeicherte Datei `pinned.json` behält die Versionsanforderung und legt unter `metadata["orgkit.dependencies"]` vier Abhängigkeiten fest. Das sind die beiden Komponenten und die Verträge für Ticketliste und Teamprotokoll. Erst das übergeordnete Projekt liefert die tatsächliche Verbindung. Wird derselbe Vertrag an anderer Stelle für einen Ausgang verwendet, erhält er dort eine eigene Versionsfestlegung.

**In Studio** öffnest du den bearbeitbaren Entwurf mit der lokalen Policy.

```powershell
node $cli studio triage.json --policy parts/policy.json --state studio-state --port 4491
```

Öffne die angezeigte Adresse. Prüfe unter **Code** den Eintrag `requires` auf der obersten Ebene. Übernimm Änderungen mit **Update canvas**. Wähle die Ticketkomponente aus und prüfe unter **Connections** den Eintrag **Parent · $parent.head**. Klicke auf **Prepare design** und **Review blueprint part**. Vergleiche **Required parent ports** mit **Pinned dependencies**. Prüfe das gesamte JSON auf vertrauliche Vorgabewerte und direkt eingetragene Daten, bevor du **Download release** bestätigst. Beende Studio mit Strg+C. Die nächsten Befehle verwenden die CLI-Datei `pinned.json`. Prüfe bei Änderungen die geänderte Datei und ihren eigenen Freigabewert vor dem Signieren erneut.

## 5. Git im übergeordneten Projekt verbinden

Signiere nach der Prüfung genau die gespeicherte Datei mit dem vierten lokalen Schlüssel. Die Hilfsfunktion übergibt den Freigabewert des Entwurfs aus `$release.review` an `publish --review`. Sieh dir die Vorschau für den gemeinsamen Katalog in einem neuen Zielordner an.

```powershell
New-SamplePublisher desk pinned.json $release.review
$project = 'intake','desk/triage@1.0.0','forge/git@1.0.0','project'
$next = node $cli @project @sources | ConvertFrom-Json
$next | ConvertTo-Json -Depth 12
```

Prüfe alle vier Signaturen der Herausgeber und sieben Releases. Jetzt liefert `forge/git@1.0.0` die Revision. Binde den signierten Baustein nach der Freigabe in den [Projekt-Blueprint](../examples/projects/blueprints/engineering.json) ein.

```powershell
if (!$next.ready -or !$next.review) { throw 'Incomplete preview' }
node $cli @project @sources --review $next.review
$parent = Get-Content "$sample/blueprints/engineering.json" -Raw | ConvertFrom-Json
$parent.name = 'operator/engineering'
$parent.nodes.desk.use = 'desk/triage@1.0.0'
$parent | ConvertTo-Json -Depth 30 | Set-Content engineering.json
node $cli design engineering.json --policy project/policy.json --save engineering-pinned.json
```

Der Entwurf sollte `repo`, `desk/tracker` und `desk/team` aufführen. Bei einer Änderung in Git fordert `review` eine Freigabe für das Anlegen eines Tickets an. Nach der Ticketerstellung fordert `notify` eine eigene Freigabe für die Teamnachricht an. Prüfe beide Abläufe und die sieben festgelegten Abhängigkeiten im vollständigen Entwurf.

## Grenzen und nächste Schritte

- `intake --catalog-only` akzeptiert 1 bis 32 unterschiedliche, exakte Referenzen auf Capabilities, Komponenten oder Blueprints. Gib `--indexes` und entweder `--anchors` oder `--policy` an. Lass Adapterzuordnungen, `--releases` und `--as` weg. Es entstehen weder ein Entwurf noch eine Datei für Adapterzuordnungen. Verwende ein neues Ziel und prüfe Änderungen erneut.
- Der [Test-Blueprint für das Projekt](../examples/projects/blueprints/behavior.json) enthält unter `metadata["orgkit.suites"]` Fälle für `head`, `queue` und `channel`. Sobald ein Herausgeber seine Abhängigkeiten festgelegt, den Blueprint signiert und im Index angeboten hat, kannst du ihn bei der Vorschau und Freigabe des gesamten Projekts in Schritt 5 mit `--suites checks/project@1.0.0` auswählen. In Schritt 2 fehlt noch Git. Prüfe `behaviorSuites` in der Vorschau. Der manuell erstellte Katalog oben enthält nur die vier ursprünglichen Herausgeber.
- `design --part` benötigt eine Policy, mindestens einen erforderlichen Anschluss zum übergeordneten Blueprint und einen exportierten Ausgang. Der Baustein ist allein nicht ausführbar. Prüfe das Verhalten am vollständigen Projekt mit einer gesondert freigegebenen [Adapterzuordnung und Prüfliste](pruefliste.md).
- Für den Betrieb folgst du der [Übernahme mit Adaptern](uebernahme.md) und der [Installation](installation.md). Prüfe die Implementierungen für die tatsächlichen Providernamen. Der Beispielkatalog enthält keine ausführbaren Releases. Die erzeugten Adaptervorlagen haben eigene Namen und benötigen noch Implementierungen, Tests und Signaturen.
