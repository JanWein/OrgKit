# Mehrere Testentwürfe auswählen und Nachweise zusammenführen

[English](combine-checks.md) · [Testentwürfe finden](testentwuerfe.md) · [Prüfliste lesen](pruefliste.md)

Dein Git-Team prüft den Commit, ein zweites Team die Ticketliste und ein drittes den Kanal. Wie erkennst du, ob für alle drei Ausgänge ein Test vorgesehen ist und welche Nachweise schon vorliegen?

In OrgKit 1.23 beantwortet `prepare-checks` die erste Frage. Der Wert `covered` zählt die Ausgänge mit einem passenden Testentwurf. Nach den Tests prüft `combine-checks` die eingereichten Listen. Der Wert `matched` zählt die Ausgänge mit gültigem Verhaltensnachweis. Beide Befehle arbeiten mit dem lokalen Katalog und führen keine Adapter aus.

## Das IT-Projekt mit drei Testentwürfen ausprobieren

Starte im [entpackten Laufzeitpaket](../START.md) mit Node.js 24 und Git.

```powershell
node qualification/install-blueprint.mjs --split
```

Die [Git-Übung](../qualification/install-blueprint.mjs) verwendet drei signierte Blueprints in dieser Reihenfolge.

| Testentwurf | Export | Aufgabe |
| --- | --- | --- |
| `checkgit/probe@1.0.0` | `head` | Den erwarteten Commit lesen |
| `checkdesk/probe@1.0.0` | `queue` | Die Ticketliste prüfen |
| `checkteam/probe@1.0.0` | `channel` | Das Teamprotokoll prüfen |

Der [Test für den Teamkanal](../qualification/split-checks.mjs) bindet auch Git und die Ticketliste ein. Er exportiert nur `channel`. Deshalb brauchst du für `head` und `queue` jeweils einen eigenen Nachweis.

Vergleiche `preparedChecks` und `combinedChecks`. Beide zeigen `[1, 3]`. Zuerst wird je ein Ausgang zugewiesen beziehungsweise bestätigt, dann alle drei. Das Anlegen eines Tickets und der Versand einer Nachricht werden getrennt geprüft.

Probiere anschließend die [Übung mit Gitea und Nextcloud](../qualification/plan-checks.mjs) aus. Dort stellt ein einzelner Testentwurf zwei Exporte bereit.

```powershell
node qualification/plan-checks.mjs
```

Beide Übungen starten lokal die mitgelieferten Adapter unter deinem Betriebssystemkonto. Sie simulieren alle Rollen und räumen ihre temporären Arbeitsordner wieder auf.

## Optional in Studio auswählen

Öffne den eigenen [Entwurf in Studio](uebernahme.md#4-entwurf-öffnen). Wähle **Prepare design → Review design → Behavior checks → Find test blueprints**. Mit **Add** nimmst du einen Treffer auf. Die Auswahl bleibt beim Blättern erhalten.

Wähle **View coverage** und prüfe unter **Test coverage** die Zuordnung. Bei einer Überschneidung erhält der zuerst ausgewählte Blueprint den Ausgang. Mit **Remove** und anschließend **Add** stellst du einen Blueprint ans Ende. Prüfe die Reihenfolge im angezeigten Befehl für `prepare-checks`. Nutze in deinem Terminal die Pfade zum eigenen Projekt, zur lokalen Policy und zur Adapterzuordnung.

## 1. Den Testplan im eigenen Katalog prüfen

Für das manuelle Beispiel folge [Testentwürfe finden](testentwuerfe.md#1-passende-exporte-finden) bis einschließlich Schritt 1. Bleibe in derselben PowerShell-7-Sitzung. Der Katalog enthält jetzt `operations/tools@1.0.0`. Die drei Testentwürfe aus der Git-Übung gehören zu einem eigenen Katalog.

```powershell
$root = 'catalog/draft.json'
$catalogArgs = '--policy','catalog/policy.json','--releases','catalog/bindings.json'
$refs = @('operations/tools@1.0.0')
$prepareArgs = @('prepare-checks', $root) + $refs + $catalogArgs
$prepared = node $cli @prepareArgs | ConvertFrom-Json
if ($LASTEXITCODE -ne 0) { throw 'Testplan konnte nicht erstellt werden' }
$prepared | ConvertTo-Json -Depth 10
```

Erwarte `expected` und `covered` gleich 2 sowie `complete` gleich `true`. Unter `assignments` siehst du die Exporte `gitea` und `nextcloud`. Beide führen zum Ausgang `data` des jeweiligen Lesers. `executed` und `verified` bleiben `false`.

Für einen eigenen Katalog kannst du in `$refs` **1 bis 16 verschiedene, exakt versionierte Blueprints** in der gewünschten Reihenfolge angeben. Jeder muss zu mindestens einem benötigten Ausgang passen. Im temporären Git-Katalog der ersten Übung lautet die Auswahl beispielsweise `@('checkgit/probe@1.0.0', 'checkdesk/probe@1.0.0', 'checkteam/probe@1.0.0')`.

| Feld | Worauf du bei der Auswahl achten solltest |
| --- | --- |
| `assignments` | Welche Kombination aus Komponentenversion und Ausgang prüft welcher Export? |
| `overlaps` | `chosen` erhält den Auftrag. `alternatives` nennt weitere passende Testentwürfe. |
| `unused` | Alle passenden Ausgänge dieses Entwurfs sind bereits vergeben. Er bekommt keinen eigenen Ordner. |
| `gaps`, `untestable` | Bei `reason` gleich `no-match` fehlt ein passender Testentwurf. Komponenten ohne prüfbaren Ausgang stehen unter `untestable`. |
| `plans` | Vergleiche je aktivem Testentwurf die Referenz, den Zielordner, den SHA-256-Wert `harness` und die Adapterzuordnung `bindings`. |

Prüfe auch den Projekthash `blueprint`, die signierten Pakete und ihre Eingabevorgaben. Benötigen aktive Testentwürfe zusätzliche Provider, ergänze `$prepareArgs` vor der Vorschau um `'--test-releases','test-bindings.json'`. Die Datei muss genau die Provider **aller aktiven Testentwürfe zusammen** enthalten. Provider, die auch im Projekt vorkommen, benötigen dieselbe Adapterversion.

## 2. Die geprüften Vorlagen speichern

Übernimm nach deiner Prüfung den Wert `review` aus der Vorschau. Wähle einen neuen Ordner in deinem privaten Arbeitsverzeichnis. Bei einer geänderten Auswahl prüfe zuerst die neue Vorschau.

```powershell
$saved = node $cli @prepareArgs --save tests --review $prepared.review --require-complete | ConvertFrom-Json
if ($LASTEXITCODE -ne 0) { throw 'Testplan wurde nicht gespeichert' }
$saved.output
Get-Content tests/checks-template.json -Raw
```

Die gemeinsame Vorlage enthält je abgedecktem Ausgang einen Eintrag. Der erste Testentwurf liegt unter `tests/test-01/`. Dort findest du `harness.json`, `bindings.json` und eine eigene `checks-template.json`. Weitere aktive Entwürfe erhalten `test-02/` und fortlaufende Ordner. Der Pfad `test-01/harness.json` in der gemeinsamen Vorlage wird relativ zu `tests/` aufgelöst. In der Einzelvorlage genügt `harness.json`.

## 3. Zwei Listen mit geprüften Nachweisen anlegen

Lass die Exporte auf einem freigegebenen Testrechner mit dem jeweiligen Testentwurf und seiner Adapterzuordnung ausführen. Lass die [Berichte gesondert prüfen und signieren](verhaltensnachweis.md#3-bericht-prüfen-und-gesondert-signieren). Der Prüfschlüssel muss sich von den Schlüsseln der beteiligten Herausgeber unterscheiden.

Kontrolliere alle Dateiverweise, bevor du fremde Listen an die CLI übergibst. Bestätige Fingerabdruck `reviewer` und Berichtshash `review` über einen unabhängigen Kanal. Der Hash aus der Speichervorschau gilt nur für die Dateierstellung.

Für das Beispiel legst du neben der gemeinsamen Vorlage zwei Kopien im [Format der Nachweisliste](../spec/install-checks.schema.json) an. Behalte in `tests/gitea.json` nur den Eintrag mit `port` gleich `gitea` und in `tests/nextcloud.json` nur den mit `nextcloud`. Ergänze jeweils `fixtures`, `evidence`, `publicKey`, `reviewer` und `review` nach der [Anleitung zur Nachweisprüfung](pruefliste.md#signierte-nachweise-hinzufügen). Jeder Leser braucht die beim Test verwendete Datei für den Wert `reported`.

## 4. Eingegangene Nachweise zusammenführen

Sobald der erste Nachweis vorliegt, kannst du den Zwischenstand prüfen.

```powershell
node $cli combine-checks $root tests/gitea.json @catalogArgs
```

Erwarte `sources` und `matched` gleich 1 sowie `complete` gleich `false`. Sobald auch der zweite Bericht vorliegt, übergib beide Listen.

```powershell
$combineArgs = @('combine-checks', $root, 'tests/gitea.json', 'tests/nextcloud.json') + $catalogArgs
$combined = node $cli @combineArgs --require-complete | ConvertFrom-Json
if ($LASTEXITCODE -ne 0) { throw 'Vollständige Nachweise fehlen oder die Prüfung ist fehlgeschlagen' }
$combined | ConvertTo-Json -Depth 10
```

`combine-checks` akzeptiert **1 bis 32 Listen** mit zusammen höchstens 256 Einträgen. Die zusammengeführte Datei darf bis zu 1 MiB groß sein. Kontrolliere hier `sources` und `matched` gleich 2 sowie beide Einträge unter `outputs`. Ein doppelter Nachweis für denselben Komponentenausgang ist ein Fehler. Wenn du eine gespeicherte Teilliste weiterverwendest, ergänze sie nur um neue Ausgänge.

Speichere das geprüfte Ergebnis unter einem neuen Dateinamen. Verwende den Freigabewert aus der **Zusammenführung**.

```powershell
$final = node $cli @combineArgs --require-complete --save checks.json --review $combined.review | ConvertFrom-Json
if ($LASTEXITCODE -ne 0) { throw 'Nachweisliste wurde nicht gespeichert' }
$final.output
node $cli plan-checks $root @catalogArgs --checks checks.json --require-complete
```

Die gespeicherte Liste behält die Eingabereihenfolge bei und verweist über **absolute lokale Pfade** auf die Dateien. Bewahre die Originale auf und halte die Liste privat. Geänderte Pfade erfordern eine neue Vorschau, auch wenn der Dateiinhalt gleich bleibt. Auf einem anderen Rechner prüfst du die lokalen Dateiverweise erneut und führst die Listen dort zusammen.

## Rückgabecodes für automatisierte Prüfungen

Für beide Befehle gehören `--save` und `--review` zusammen. Ohne `--require-complete` kannst du auch gültige Zwischenstände speichern.

| Code | Bedeutung |
| --- | --- |
| 0 | Der Befehl war erfolgreich. Prüfe `complete`, wenn du keinen vollständigen Stand verlangt hast. |
| 2 | Mit `--require-complete` ist die Abdeckung unvollständig. Der JSON-Bericht nennt die Lücken. OrgKit speichert keine Ausgabe. |
| 1 | Die Prüfung ist fehlgeschlagen, etwa wegen einer ungültigen Signatur, einer Wiederholung oder einer veralteten Freigabe. |

Bei `prepare-checks` bedeutet vollständig, dass alle Ausgänge einem Test zugeordnet sind. Bei `combine-checks` liegt für jeden benötigten Ausgang ein geprüfter Nachweis vor. Für die [Installation](installation.md#eigene-nachweise-einbinden) und die [Betriebsrechte](aktivierung.md) brauchst du jeweils eine eigene Freigabe.
