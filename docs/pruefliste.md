# Welche Verhaltensnachweise fehlen noch?

[Katalog übernehmen](uebernahme.md) · [Testentwürfe finden](testentwuerfe.md) · [Mehrere Tests kombinieren](mehrere-tests.md) · [Nachweise erstellen](verhaltensnachweis.md) · [Installation prüfen](installation.md)

Wenn du ein IT-Projekt mit `install-blueprint --checks` installieren möchtest, brauchst du für den Git-Leser, die Ticketliste und den Teamkanal jeweils einen passenden Nachweis. Mit `plan-checks` ermittelst du die benötigten Ausgänge und prüfst bereits eingegangene signierte Berichte. Der Befehl arbeitet offline mit einem lokalen Katalog ohne Provider-Freigaben. Er führt keine Adapter aus und erteilt keine Installationsfreigabe.

## Das IT-Projekt ausprobieren

Öffne mit Node.js 24 und Git ein Terminal im [entpackten Laufzeitpaket](../START.md).

```powershell
node qualification/install-blueprint.mjs
```

In der [Übung](../qualification/install-blueprint.mjs) deckt ein Testrechner nach und nach drei Ausgänge ab. Erwarte `matchedChecks` gleich `[0, 2, 3]`. Erst mit allen drei Nachweisen ist die Prüfliste vollständig. Die sechs Testfälle belegen nur das beobachtete Verhalten. Das Öffnen eines Tickets und das Senden der Teamnachricht werden getrennt getestet. Mit `--operate` erprobst du zusätzlich die [Betriebsfreigaben im lokalen Hub](installation.md#mit-freigaben-im-lokalen-hub).

Für das zweite Beispiel mit zwei verschiedenen Lesern desselben Vertrags genügt Node.js 24.

```powershell
node qualification/plan-checks.mjs
```

Die [Übung mit Gitea und Nextcloud](../qualification/plan-checks.mjs) verwendet lokale Testantworten. Du siehst unter `matched` die Folge `[0, 1, 2]`. Die Übung prüft auch, dass OrgKit eine veränderte Signatur zurückweist und die Installation mit nur einem Nachweis ablehnt. Beide Übungen führen die mitgelieferten Adapter unter deinem Betriebssystemkonto aus. Alle Testrollen stehen unter gemeinsamer Kontrolle.

## Eine Prüfliste im eigenen Arbeitsordner erstellen

Folge der [manuellen Übernahme](uebernahme.md) von `operations/tools@1.0.0` bis einschließlich Schritt 3. Bleibe in derselben PowerShell-7-Sitzung. `$cli` verweist auf `bin/orgkit.js`. Die drei Dateien im Ordner `catalog` enthalten deinen Entwurf, die lokale Katalog-Policy und die ausgewählten Adapterversionen.

```powershell
$planArgs = @(
  'plan-checks', 'catalog/draft.json',
  '--policy', 'catalog/policy.json',
  '--releases', 'catalog/bindings.json'
)
$plan = node $cli @planArgs | ConvertFrom-Json
if ($LASTEXITCODE -ne 0) { throw 'Prüfliste konnte nicht erstellt werden' }
$plan | Select-Object resources,expected,matched,complete,executed,untestable
$plan.outputs | Format-Table component,port,exports,instances,status
```

Erwarte `expected` gleich `2`, `matched` gleich `0` und beide Ausgänge im Zustand `pending`.

| Komponente | Ausgang der Komponente | Export des Entwurfs | Einsatzort |
| --- | --- | --- | --- |
| `readers/gitea@1.0.0` | `data` | `gitea` | `imported/gitservice` |
| `readers/nextcloud@1.0.0` | `data` | `nextcloud` | `imported/cloud` |

Beide Leser stellen `inventory/version@1.0.0` bereit. Ein Nachweis für Gitea deckt nur den Gitea-Leser ab. Verwendest du dieselbe Komponentenversion mit demselben Ausgang mehrfach, genügt ein Nachweis für alle unter `instances` genannten Einsatzorte. Eine andere Version oder ein weiterer Ausgang erzeugt eine eigene Zeile.

## Die Vorlage in Studio oder per CLI beziehen

Öffne den [Entwurf in Studio](uebernahme.md#4-entwurf-öffnen). Wähle **Prepare design** und **Review design**. Unter **Behavior checks** siehst du die aus dem Entwurf und seinen Verträgen ermittelten Anforderungen. Mit **Download checks template** erhältst du eine Vorlage. Diese Ansicht wählt keine Adapter oder Prüfschlüssel aus und verifiziert keine Nachweise.

Eigene Clients können bei der [Designprüfung](design.md#use-studio-or-an-api) neben `root` das Feld `"includeChecks": true` senden. Die Antwort enthält dann `checklist`. Das MCP-Werkzeug `orgkit_design` bietet die Option an, wenn der Hub sie unterstützt und die Projektrolle über `catalog` und `plan` verfügt.

Eine Vorlage ist verfügbar, wenn es mindestens einen Ausgang gibt, alle Ausgänge gültige Testfälle haben und `untestable` leer ist. Alternativ zum Download erzeugst du sie im Arbeitsordner mit demselben Entwurf und derselben Adapterzuordnung. Nutze einen neuen Dateinamen. Kombiniere `--template` weder mit `--checks` noch mit `--require-complete`.

```powershell
$template = node $cli @planArgs --template
if ($LASTEXITCODE -ne 0) { throw 'Vorlage konnte nicht erstellt werden' }
New-Item -ItemType File -Path 'checks.vorlage.json' -Value ($template -join "`n") -ErrorAction Stop
```

## Signierte Nachweise hinzufügen

Die Vorlage im Format [orgkit/install-checks-v1](../spec/install-checks.schema.json) enthält leere Felder. Speichere ausgefüllte Einträge in `checks.json`. Prüfe alle Dateiverweise. Relative Pfade beziehen sich auf das Verzeichnis von `checks.json`.

1. Trage unter `harness` den tatsächlich verwendeten Test-Blueprint ein. `port` muss dessen **Export** bezeichnen. Bei [separat signierten Tests](signierte-tests.md) verwendest du die [erzeugte `harness.json`](testentwuerfe.md) für `suiteSource.harness`. Die Vorlage übernimmt den freigegebenen Export aus `suiteSource.port`. Bei eingebetteten Testfällen schlägt sie den einzigen Namen aus `exports` vor, sonst den Komponentenausgang. Prüfe den Vorschlag. Bei Verwendung von `catalog/draft.json` als Test-Blueprint heißen die beiden Exporte `gitea` und `nextcloud`.
2. Gib unter `fixtures` die vollständige beim Test verwendete Datei an. Der Bericht nennt hier für beide Leser den Namen `reported`. Die Werte können verschieden sein. Ohne Testwertedatei entfällt das Feld. Ergänze bei Bedarf unter `releases` die Zuordnung für den Test-Blueprint.
3. Setze `evidence` auf den signierten Nachweis und `publicKey` auf den öffentlichen Prüfschlüssel. Bestätige den Schlüsselfingerabdruck `reviewer` und den Berichtshash `review` unabhängig anhand der [Berichtsprüfung](verhaltensnachweis.md#3-bericht-prüfen-und-gesondert-signieren). Ein beteiligter Herausgeber darf die Prüfung nicht selbst bestätigen.

Für einen Zwischenstand genügt ein vollständiger Eintrag. Lasse die noch offenen Einträge weg. Liegt noch kein Nachweis vor, verwende `node $cli @planArgs` ohne `--checks`.

```powershell
$result = node $cli @planArgs --checks checks.json | ConvertFrom-Json
if ($LASTEXITCODE -ne 0) { throw 'Nachweise prüfen' }
$result.outputs | Format-Table component,port,status,caseCount,readActions,writeActions
$result.complete
```

| Ergebnis | Nächster Schritt |
| --- | --- |
| `pending` | Die Testfälle sind strukturell verwendbar. Falls `suiteSource` vorliegt, vergleiche die Angabe mit `behaviorSuites` für genau diese Vertragsversion in deiner Policy. Fordere einen passenden signierten Bericht an. |
| `verified` | Der eingereichte Nachweis stimmt mit der geprüften Auswahl überein. Prüfe zusätzlich, welche Testfälle und Leseaktionen er tatsächlich abdeckt. |
| `missing-suite` | Der Vertrag enthält keine Testfälle und die Policy wählt keine aus. Du kannst einen [signierten Test-Blueprint übernehmen](uebernahme.md#signierte-tests-auswählen), ohne den Vertrag zu ändern. |
| `invalid-suite` | Prüfe die Testfälle und bei separat ausgewählten Tests auch Blueprint, Export, Pakethash und Signierer. Ungültige eingebettete Fälle muss der Herausgeber in einer neuen Vertragsversion korrigieren. |
| Eintrag in `untestable` | Die Komponente hat keinen prüfbaren Ausgang. Kläre die Schnittstelle, bevor du vollständige Abdeckung verlangst. |

## Vollständigkeit automatisiert verlangen

```powershell
node $cli @planArgs --checks checks.json --require-complete
```

Werte in einer automatisierten Prüfung den Rückgabecode unmittelbar aus.

| Code | Bedeutung |
| --- | --- |
| `0` | Mit `--require-complete` ist der JSON-Bericht vollständig. Ohne diesen Schalter können Nachweise fehlen. |
| `2` | Die Abdeckung bleibt unvollständig. Der JSON-Bericht zeigt die Lücken. |
| `1` | Fehler, etwa eine falsche Signatur oder ein vertauschter Nachweis. Es gibt keinen JSON-Teilbericht auf der Standardausgabe. |

Die Prüfliste umfasst höchstens 256 Zeilen und der Bericht höchstens 2 MiB. Auch bei `complete` gleich `true` bleiben Schreibaktionen, lokale Adapterdateien und Betriebsrechte separat zu prüfen. Verwende für die [Installation mit Nachweisen](installation.md#eigene-nachweise-einbinden) dieselbe geprüfte Liste und kontrolliere anschließend die [Betriebsrechte](aktivierung.md).
