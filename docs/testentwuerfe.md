# Signierte Blueprints als Testentwürfe nutzen

[English](harnesses.md) · [Katalog übernehmen](uebernahme.md) · [Prüfliste erstellen](pruefliste.md) · [Verhalten nachweisen](verhaltensnachweis.md)

Dein Projekt braucht Nachweise für Git, Tickets und Teamkommunikation. Welcher Blueprint stellt die richtigen Ausgänge für die Tests bereit? Mit `find-harnesses` suchst du ab OrgKit 1.22 im lokalen Katalog nach passenden signierten Blueprints. Du kannst einen davon als eigenen Testentwurf speichern. Dein Projektentwurf bleibt unverändert.

## Zwei Übungen zum Einstieg

Starte im [entpackten Laufzeitpaket](../START.md) mit Node.js 24. Für die erste Übung brauchst du zusätzlich Git.

```powershell
node qualification/install-blueprint.mjs
node qualification/plan-checks.mjs
```

| Übung | Gefundener Blueprint unter `harness` | Bestätigte Nachweise im Verlauf |
| --- | --- | --- |
| [Git, Ticketliste und Teamkanal](../qualification/install-blueprint.mjs) | `forge/desk@1.0.0` | `matchedChecks` steigt von 0 über 2 auf 3 |
| [Gitea und Nextcloud](../qualification/plan-checks.mjs) | `operations/tools@1.0.0` | `matched` steigt von 0 über 1 auf 2 |

Die Übungen führen nach der Suche mitgelieferte Adapter unter deinem Betriebssystemkonto aus. Sie verwenden lokale Testdaten und simulieren die Prüfrollen. Die Suche selbst startet keine Adapter und prüft keine Verhaltensnachweise. Daher bleiben `executed` und `verified` bei `find-harnesses` auch nach dem Speichern auf `false`.

## 1. Passende Exporte finden

Folge der [manuellen Übernahme](uebernahme.md) bis einschließlich Schritt 3 und erstelle die [Prüfliste im eigenen Arbeitsordner](pruefliste.md#eine-prüfliste-im-eigenen-arbeitsordner-erstellen). Bleibe in derselben PowerShell-7-Sitzung. `$cli` zeigt auf `bin/orgkit.js`. Die lokale Policy enthält noch keine Provider-Freigaben.

```powershell
$catalogArgs = '--policy','catalog/policy.json','--releases','catalog/bindings.json'
$offset = 0
do {
  $page = node $cli find-harnesses catalog/draft.json @catalogArgs --offset $offset | ConvertFrom-Json
  if ($LASTEXITCODE -ne 0) { throw 'Suche fehlgeschlagen' }
  $page | Format-List scope,blueprint,expected,offset,nextOffset
  foreach ($item in $page.candidates) {
    $item | Format-List ref,sha256,signer,pinned,providers,resources
    $item.tests | Format-Table component,port,export,contract,fixtures,caseCount,readActions
  }
  $offset = $page.nextOffset
} while ($null -ne $offset)
```

Die Suche prüft pro Seite bis zu acht signierte Blueprint-Einträge. Auch unpassende Einträge zählen mit. Bei großen Ergebnissen endet eine Seite früher, damit die Antwort unter zwei MiB bleibt. Gehe selbst bei leerer Trefferliste weiter, bis `nextOffset` den Wert `null` hat. `--offset` akzeptiert ganze Zahlen von 0 bis 1.000.000 und gilt nur für die Suche.

Hier enthält `candidates` einen Treffer. `expected` zählt die zwei benötigten Ausgänge. Vergleiche die Zeilen unter `tests` mit deiner Prüfliste.

| Komponente | Ausgang `port` | Export im Testentwurf | Testwert `fixtures` | Testfälle |
| --- | --- | --- | --- | --- |
| `readers/gitea@1.0.0` | `data` | `gitea` | `reported` | 1 |
| `readers/nextcloud@1.0.0` | `data` | `nextcloud` | `reported` | 1 |

Beide Leser verwenden `inventory/version@1.0.0`. Über den Export wählst du beim Test den richtigen Leser aus. `reported` ist der Name des erwarteten Testwerts. Für jeden Leser kannst du eine eigene Versionsangabe hinterlegen. `readActions` ist hier jeweils leer.

Enthält eine Zeile deiner Prüfliste `suiteSource`, kommt für diesen Ausgang nur der [separat freigegebene Test-Blueprint](signierte-tests.md) mit seinem festgelegten Export infrage. Vergleiche Referenz, Pakethash, Signierer und Export. Ein anderer Blueprint mit demselben Vertrag genügt nicht. Fehlt das Paket im Katalog, wiederhole die [Übernahme mit `--suites`](uebernahme.md#signierte-tests-auswählen) in einem neuen Verzeichnis.

## 2. Die Auswahl prüfen

Wähle die genaue veröffentlichte Version. Die Vorschau schreibt noch keine Dateien.

```powershell
$selection = 'find-harnesses','catalog/draft.json','operations/tools@1.0.0'
$selection += $catalogArgs
$testPlan = node $cli @selection | ConvertFrom-Json
if ($LASTEXITCODE -ne 0) { throw 'Vorschau fehlgeschlagen' }
$testPlan | ConvertTo-Json -Depth 10
$draft = Get-Content catalog/draft.json -Raw | ConvertFrom-Json
$pin = $draft.metadata.'orgkit.dependencies'.selections.'operations/tools@1.0.0'
if ($testPlan.blueprint -ne $plan.blueprint -or
    $testPlan.candidate.sha256 -ne $pin.sha256 -or
    $testPlan.candidate.signer -ne $pin.signer) {
  throw 'Projektentwurf oder ausgewähltes Paket weicht ab'
}
```

Der Vergleich prüft den Projekthash gegen deine Prüfliste `$plan` sowie Pakethash und Signierer gegen die übernommene Version. Kontrolliere auch die beiden Ressourcen, die Tests und die Adapterversionen in `bindings`. Ein passender Ausgang garantiert noch nicht, dass die Testfälle alle nötigen Eingaben liefern. Prüfe deshalb auch die Vorgabewerte des signierten Entwurfs.

`candidate.pinned` zeigt an, ob der signierte Blueprint selbst eine Auswahl seiner Abhängigkeiten enthält. OrgKit bindet ihn unter `imported` in einen neuen Testentwurf mit festgelegten Abhängigkeiten ein. `harness` ist der SHA-256-Wert dieses neuen Entwurfs.

Benötigt ein anderer Testentwurf zusätzliche Provider für Hilfskomponenten, ergänze `$selection` vor der Vorschau um `'--test-releases','test-bindings.json'`. Die Datei muss die **vollständige** Adapterzuordnung für den Testentwurf enthalten. Gemeinsam mit dem Projekt verwendete Provider müssen dieselben Adapterversionen behalten. `--test-releases` setzt eine genaue Blueprint-Auswahl voraus.

## 3. Den geprüften Testentwurf speichern

Wenn du die Vorschau akzeptierst, übernimm ihren Wert `review` und verwende einen neuen Zielordner. `--save` und `--review` gehören zusammen. Ändert sich die Vorschau, prüfe die Änderungen vor einer erneuten Freigabe.

```powershell
$saved = node $cli @selection --save prepared --review $testPlan.review | ConvertFrom-Json
if ($LASTEXITCODE -ne 0) { throw 'Testentwurf konnte nicht gespeichert werden' }
$saved.output
if ((Get-FileHash prepared/harness.json -Algorithm SHA256).Hash -ne $testPlan.harness) {
  throw 'Testentwurf weicht von der Vorschau ab'
}
Get-Content prepared/checks-template.json -Raw
```

Im ausgegebenen Ordner liegen drei Dateien.

| Datei | Verwendung |
| --- | --- |
| `harness.json` | Verwende diesen Testentwurf bei `exercise` und `review-statement`. |
| `bindings.json` | Gib bei beiden Befehlen diese Adapterzuordnung mit `--releases` an. |
| `checks-template.json` | `harness`, `releases` und `port` sind bereits ausgefüllt. `port` nennt hier den Export `gitea` oder `nextcloud`. |

Lass die Tests in einer dafür eingerichteten Umgebung ausführen und die [Berichte gesondert prüfen und signieren](verhaltensnachweis.md#3-bericht-prüfen-und-gesondert-signieren). Fülle `fixtures` aus, sofern vorhanden, und ergänze `evidence`, `publicKey`, `reviewer` und `review`. Das Feld `review` je Eintrag enthält den Hash des geprüften **Testberichts**. Die Freigabe zum Speichern des Testentwurfs ist davon getrennt.

Speichere die [ausgefüllte Liste](pruefliste.md#signierte-nachweise-hinzufügen) als `prepared/checks.json`. Ihre relativen Dateipfade gelten ab `prepared`. Prüfe danach die Abdeckung deines ursprünglichen Projekts.

```powershell
node $cli plan-checks catalog/draft.json @catalogArgs --checks prepared/checks.json --require-complete
```

Erst diese Prüfung vergleicht die Nachweise mit der Projektauswahl. [Installation](installation.md) und [Betriebsfreigabe](aktivierung.md) bleiben eigene Entscheidungen.

## In Studio suchen

Öffne den [Entwurf in Studio](uebernahme.md#4-entwurf-öffnen). Wähle **Prepare design**, **Review design** und unter **Behavior checks** die Schaltfläche **Find test blueprints**. Vergleiche die Exporte und nutze die genaue Referenz für die CLI-Vorschau.

Mit **Add** kannst du [mehrere Testentwürfe auswählen](mehrere-tests.md). Prüfe unter **View coverage**, welche Ausgänge jeweils zugeordnet sind und welche noch fehlen.

Bei der [Designprüfung über HTTP oder MCP](design.md#use-studio-or-an-api) kannst du die Suche anfordern, wenn `canFindHarnesses` verfügbar und wahr ist. Sende neben `root` die Felder `"includeChecks": true` und `"harnessOffset": 0`. Übernimm für weitere Seiten den jeweiligen Wert aus `nextOffset`.
